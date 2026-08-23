import OpenAI from "openai";
import type { AudioTranscriber, TranscribeParams, TranscribeResult } from "./types";

/**
 * Transcriber de audio usando OpenAI Whisper API.
 * Acepta URLs públicas de audio (como las de Twilio MediaUrl).
 */
export class OpenAIAudioTranscriber implements AudioTranscriber {
  readonly name = "openai-whisper";

  private client: OpenAI;
  private model: string;

  constructor(config: { apiKey: string; model?: string }) {
    this.client = new OpenAI({ apiKey: config.apiKey });
    this.model = config.model ?? "whisper-1";
  }

  async transcribe(params: TranscribeParams): Promise<TranscribeResult> {
    const start = Date.now();

    try {
      // Descargar el audio desde la URL
      const audioBuffer = await this.downloadAudio(params.audioUrl);

      // Crear un archivo temporal para enviar a Whisper
      const fs = await import("node:fs");
      const path = await import("node:path");
      const os = await import("node:os");

      const tempFile = path.join(os.tmpdir(), `audio-${Date.now()}-${Math.random().toString(36).slice(2)}.ogg`);

      try {
        fs.writeFileSync(tempFile, audioBuffer);

        // Transcribir con Whisper
        const transcription = await this.client.audio.transcriptions.create({
          file: fs.createReadStream(tempFile),
          model: this.model,
          language: "es", // Español por defecto
        });

        return {
          success: true,
          text: transcription.text,
          processingTimeMs: Date.now() - start,
          source: this.name,
        };
      } finally {
        // Limpiar archivo temporal
        try {
          fs.unlinkSync(tempFile);
        } catch {
          // Ignorar errores de limpieza
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Error transcribing audio";
      return {
        success: false,
        error: message,
        processingTimeMs: Date.now() - start,
        source: this.name,
      };
    }
  }

  private async downloadAudio(url: string): Promise<Buffer> {
    const axios = (await import("axios")).default;
    const response = await axios.get(url, {
      responseType: "arraybuffer",
      timeout: 30000,
    });
    return Buffer.from(response.data);
  }
}
