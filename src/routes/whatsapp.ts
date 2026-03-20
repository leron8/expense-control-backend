import type OpenAI from "openai";
import type { SupabaseClient } from "@supabase/supabase-js";
import express from "express";
import { downloadAudioToTempFile } from "../services/audio";
import { transcribeAudio, parseTransactionText } from "../services/openai";
import { insertTransaction } from "../services/supabase";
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

    // For a demo: we store everything under DEFAULT_COMPANY_ID.
    const companyId = env.DEFAULT_COMPANY_ID;

    // Reply quickly, while we process asynchronously.
    res.type("text/xml").status(200).send("<Response></Response>");

    try {
      let transcriptText: string | null = null;

      if (numMedia > 0 && mediaUrl) {
        const tmpPath = await downloadAudioToTempFile({
          mediaUrl,
          accountSid: env.TWILIO_ACCOUNT_SID,
          authToken: env.TWILIO_AUTH_TOKEN
        });

        transcriptText = await transcribeAudio({
          client: openaiClient,
          filePath: tmpPath,
          model: env.OPENAI_WHISPER_MODEL
        });

        // Best-effort cleanup.
        // (If this fails, the demo still works; temp files are rare for short tests.)
        void (async () => {
          try {
            // eslint-disable-next-line @typescript-eslint/no-var-requires
            const fs = await import("node:fs/promises");
            await fs.unlink(tmpPath);
          } catch {
            // ignore
          }
        })();
      } else if (typeof body.Body === "string" && body.Body.trim().length > 0) {
        // Fallback: allow sending a text transaction without audio.
        transcriptText = body.Body.trim();
      }

      if (!transcriptText) return;

      const parsed = await parseTransactionText({
        client: openaiClient,
        model: env.OPENAI_PARSING_MODEL,
        text: transcriptText,
        defaultCurrency: env.DEFAULT_CURRENCY
      });

      await insertTransaction({ db, companyId, parsed });
    } catch (err) {
      console.error("WhatsApp webhook processing error:", err);
    }
  });

  return router;
}

