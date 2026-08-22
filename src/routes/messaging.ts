import { Router, Request, Response } from "express";
import { SupabaseClient } from "@supabase/supabase-js";
import { MessagingRegistry } from "../messaging/registry";
import { AIRegistry } from "../ai/registry";
import { SessionManager, PendingConfirmation } from "../services/session";
import { OpenAIAudioTranscriber } from "../audio/openai-transcriber";

/**
 * Ruta de webhook para mensajería entrante.
 * Usa el MessagingRegistry para delegar a cualquier proveedor registrado.
 * No requiere autenticación (los webhooks vienen firmados por el proveedor).
 */
export function createMessagingRouter(
  registry: MessagingRegistry,
  db: SupabaseClient,
  ai?: AIRegistry,
  sessionManager?: SessionManager,
  audioTranscriber?: OpenAIAudioTranscriber,
) {
  const router = Router();
  const sessions = sessionManager ?? new SessionManager();

  const sessionUserKey = (from: string, to: string) => `${from}|${to}`;

  // Los handlers se registran con su webhookPath como key.
  // Itera los paths conocidos y registra los handlers encontrados.
  const knownPaths = ["/webhook/whatsapp"];

  for (const path of knownPaths) {
    const handler = registry.getIncomingHandler(path);
    if (!handler) continue;

    console.log(`Messaging: registering webhook at ${path}`);

    router.post(path, async (req: Request, res: Response) => {
      try {
        if (handler.validateRequest && !handler.validateRequest(req.headers, req.body as Record<string, unknown>)) {
          return res.status(403).json({ error: "Invalid webhook signature." });
        }

        const incoming = handler.parseIncoming(req.body as Record<string, unknown>);
        console.log(`Incoming ${incoming.channel} from ${incoming.from}: "${incoming.body.slice(0, 100)}"`);

        const { data: endpoint, error: endpointError } = await db
          .from("messaging_endpoints")
          .select("organization_id")
          .eq("provider", "twilio")
          .eq("channel", incoming.channel)
          .eq("address", incoming.to)
          .eq("is_active", true)
          .maybeSingle();

        if (endpointError) throw endpointError;
        if (!endpoint) {
          const response = handler.buildResponse({
            success: false,
            message: "Este número no está configurado para registrar movimientos.",
          });
          return res.type(response.contentType).status(response.status).send(response.body);
        }

        let replyMessage = "Gracias por tu mensaje. Te responderemos pronto.";

        // Verificar si es una respuesta a una confirmación pendiente (SI/NO)
        const normalizedBody = incoming.body.trim().toUpperCase();
        const isConfirmationResponse = normalizedBody === "SI" || normalizedBody === "NO" || normalizedBody === "SÍ";

        if (isConfirmationResponse && ai) {
          // Buscar sesión pendiente para este usuario
          const pending = sessions.getLatestByUser(sessionUserKey(incoming.from, incoming.to));

          if (pending) {
            if (normalizedBody === "SI" || normalizedBody === "SÍ") {
              // Guardar la transacción
              try {
                const d = pending.session.parsed;
                const { error } = await db
                  .from("transactions")
                  .insert({
                    organization_id: pending.session.organizationId,
                    direction: d.direction,
                    kind: d.kind,
                    amount: d.amount,
                    currency: d.currency,
                    description: d.description,
                    payment_method: d.payment_method,
                    transaction_date: new Date().toISOString().slice(0, 10),
                    status: "posted",
                  });

                if (error) throw error;

                sessions.delete(pending.sessionId);
                replyMessage = `✅ Transacción guardada exitosamente.\n\nTipo: ${d.direction === "in" ? "Ingreso" : "Gasto"}\nMonto: $${d.amount.toFixed(2)} ${d.currency}\nDescripción: ${d.description}`;
              } catch (error) {
                console.error("Error saving transaction:", error);
                replyMessage = "❌ Error al guardar la transacción. Por favor intenta de nuevo.";
              }
            } else {
              // Descartar
              sessions.delete(pending.sessionId);
              replyMessage = "❌ Transacción descartada. Puedes enviar un nuevo mensaje de voz o texto para registrar otra.";
            }
          } else {
            replyMessage = "No encontré una confirmación pendiente. Por favor envía un nuevo mensaje de voz o texto para registrar una transacción.";
          }
        } else if (ai && (audioTranscriber || !incoming.body.startsWith("[Audio]"))) {
          // Procesar mensaje de texto o audio
          let textToParse = incoming.body;

          // Si es un mensaje de audio, transcribirlo
          if (incoming.body.startsWith("[Audio]") && audioTranscriber) {
            const audioUrl = incoming.body.replace("[Audio] ", "").trim();
            if (audioUrl) {
              const transcription = await audioTranscriber.transcribe({
                audioUrl,
                mimeType: "audio/ogg",
              });

              if (transcription.success && transcription.text) {
                textToParse = transcription.text;
                console.log(`Transcribed audio: "${textToParse}"`);
              } else {
                replyMessage = `❌ No pude transcribir el audio: ${transcription.error || "Error desconocido"}`;
                const response = handler.buildResponse({
                  success: true,
                  message: replyMessage,
                });
                res.type(response.contentType).status(response.status).send(response.body);
                return;
              }
            } else {
              replyMessage = "❌ URL de audio no válida.";
              const response = handler.buildResponse({
                success: true,
                message: replyMessage,
              });
              res.type(response.contentType).status(response.status).send(response.body);
              return;
            }
          }

          // Interpretar el texto con AI
          const parseResult = await ai.parse(textToParse);

          if (parseResult.success && parseResult.data) {
            const d = parseResult.data;
            const directionLabel = d.direction === "in" ? "Ingreso" : "Gasto";
            const confidencePct = Math.round(d.confidence * 100);

            // Crear sesión de confirmación
            sessions.create(sessionUserKey(incoming.from, incoming.to), endpoint.organization_id, d);

            replyMessage = [
              `¿Confirmas este registro?`,
              `Tipo: ${directionLabel}`,
              `Monto: $${d.amount.toFixed(2)} ${d.currency}`,
              `Descripción: ${d.description}`,
              `Confianza: ${confidencePct}% (${parseResult.source})`,
              ``,
              `Responde SI para guardar o NO para descartar.`,
            ].join("\n");
          } else {
            const reason = parseResult.error
              ? `No pude interpretar tu mensaje: ${parseResult.error}`
              : "No pude interpretar tu mensaje. Intenta con: 'Gasto 500 en gasolina' o 'Ingreso 1000 de cliente'";
            replyMessage = reason;
          }
        }

        const response = handler.buildResponse({
          success: true,
          message: replyMessage,
        });

        res.type(response.contentType).status(response.status).send(response.body);
      } catch (error) {
        console.error("Messaging webhook error:", error);
        try {
          const errorResponse = handler.buildResponse({
            success: false,
            message: "Ocurrió un error al procesar tu mensaje.",
          });
          res.type(errorResponse.contentType).status(errorResponse.status).send(errorResponse.body);
        } catch {
          res.status(500).json({ error: "Error processing message" });
        }
      }
    });
  }

  // Endpoint para listar proveedores (útil para debug)
  router.get("/providers", (_req: Request, res: Response) => {
    res.json({ providers: registry.listProviders() });
  });

  // Endpoint para health check de mensajería
  router.get("/health", async (_req: Request, res: Response) => {
    const health = await registry.healthCheckAll();
    const allOk = Object.values(health).every((h) => h.ok);
    res.status(allOk ? 200 : 503).json({ ok: allOk, providers: health });
  });

  return router;
}
