import type OpenAI from "openai";
import type { SupabaseClient } from "@supabase/supabase-js";
import express from "express";
import { downloadAudioToTempFile } from "../services/audio";
import { transcribeAudio, parseTransactionText } from "../services/openai";
import {
  getLatestPendingConfirmation,
  insertTransaction,
  insertTransactionConfirmation,
  updateConfirmationStatus
} from "../services/supabase";
import type { Env } from "../env";

export function createWhatsappRouter({
  env,
  openaiClient,
  db
}: {
  env: Env;
  openaiClient: OpenAI;
  db: SupabaseClient;
}) {
  const router = express.Router();

  router.post("/webhook/whatsapp", async (req, res) => {
    // Twilio hits this as `application/x-www-form-urlencoded`.
    const body = req.body as any;

    // Twilio fields (common):
    // - NumMedia, MediaUrl0, From, To, Body, etc.
    const numMedia = Number(body.NumMedia ?? 0);
    const mediaUrl = body.MediaUrl0 as string | undefined;
    const fromWhatsapp = (body.From as string | undefined) ?? "";
    const bodyText = (body.Body as string | undefined) ?? "";

    // For a demo: we store everything under DEFAULT_COMPANY_ID.
    const companyId = env.DEFAULT_COMPANY_ID;

    const escapeXml = (s: string) =>
      s
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&apos;");

    const twimlMessage = (message: string) =>
      `<?xml version="1.0" encoding="UTF-8"?><Response><Message>${escapeXml(
        message
      )}</Message></Response>`;

    try {
      if (!fromWhatsapp) {
        res.type("text/xml").status(200).send(
          "<Response><Message>No pude identificar el remitente.</Message></Response>"
        );
        return;
      }

      const yesNoFromUser = (raw: string) => {
        const norm = raw
          .trim()
          .toUpperCase()
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "");

        if (norm === "SI" || norm === "S") return "yes";
        if (norm === "NO" || norm === "N") return "no";
        return null;
      };

      // 1) If user replied "SI/NO", resolve the latest pending confirmation.
      if (numMedia === 0 && bodyText.trim().length > 0) {
        const decision = yesNoFromUser(bodyText);
        if (decision) {
          const pending = await getLatestPendingConfirmation({
            db,
            companyId,
            fromWhatsapp
          });

          if (!pending) {
            res.type("text/xml").status(200).send(
              twimlMessage("No hay una confirmación pendiente para tu último mensaje.")
            );
            return;
          }

          if (decision === "yes") {
            // Insert the transaction from the stored parsed json.
            const parsed = pending.parsed as any;
            await insertTransaction({ db, companyId, parsed });
            await updateConfirmationStatus({
              db,
              confirmationId: pending.id,
              status: "confirmed"
            });
            res.type("text/xml").status(200).send(
              twimlMessage("Listo, guardé el registro correctamente ✅")
            );
            return;
          }

          await updateConfirmationStatus({
            db,
            confirmationId: pending.id,
            status: "rejected"
          });
          res.type("text/xml").status(200).send(
            twimlMessage("Entendido, no se guardó el registro ❌")
          );
          return;
        }
      }

      // 2) Otherwise, interpret this message as a new transaction request:
      //    - If there's audio: download + Whisper -> transcript
      //    - If it's text: use Body as transcript
      let transcriptText: string;

      if (numMedia > 0 && mediaUrl) {
        const tmpPath = await downloadAudioToTempFile({
          mediaUrl,
          accountSid: env.TWILIO_ACCOUNT_SID,
          authToken: env.TWILIO_AUTH_TOKEN
        });

        try {
          transcriptText = await transcribeAudio({
            client: openaiClient,
            filePath: tmpPath,
            model: env.OPENAI_WHISPER_MODEL
          });
        } finally {
          // Best-effort cleanup.
          void (async () => {
            try {
              const fs = await import("node:fs/promises");
              await fs.unlink(tmpPath);
            } catch {
              // ignore
            }
          })();
        }
      } else {
        transcriptText = bodyText.trim();
      }

      if (!transcriptText) {
        res.type("text/xml").status(200).send(
          twimlMessage("No recibí un mensaje de texto ni un audio válido.")
        );
        return;
      }

      const parsed = await parseTransactionText({
        client: openaiClient,
        model: env.OPENAI_PARSING_MODEL,
        text: transcriptText,
        defaultCurrency: env.DEFAULT_CURRENCY
      });

      // Store as pending confirmation before inserting into transactions.
      await insertTransactionConfirmation({
        db,
        companyId,
        fromWhatsapp,
        parsed,
        transcript: transcriptText
      });

      const typeLabel = parsed.type === "income" ? "Ingreso" : "Gasto";
      const clientLabel = parsed.client ? `Cliente: ${parsed.client}` : "Cliente: (no especificado)";
      const categoryLabel = parsed.category ? `Categoría: ${parsed.category}` : "Categoría: (no especificada)";

      const summary = [
        `¿Confirmas este registro?`,
        `Tipo: ${typeLabel}`,
        `Monto: ${parsed.amount} ${parsed.currency}`,
        clientLabel,
        categoryLabel,
        `Descripción: ${parsed.description}`,
        ``,
        `Responde SI para guardar o NO para descartar.`
      ].join("\n");

      res.type("text/xml").status(200).send(twimlMessage(summary));
    } catch (err) {
      console.error("WhatsApp webhook processing error:", err);
      res.type("text/xml").status(200).send(
        twimlMessage("Ocurrió un error al procesar tu mensaje. Intenta de nuevo.")
      );
    }
  });

  return router;
}

