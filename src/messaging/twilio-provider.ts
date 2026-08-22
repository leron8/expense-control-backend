import type {
  MessagingProvider,
  IncomingMessageHandler,
  SendMessageParams,
  SendMessageResult,
  IncomingMessage,
  MessageChannel,
} from "./types";
import { createHmac, timingSafeEqual } from "node:crypto";

// ── TwilioProvider ─────────────────────────────────────────────────────
// Implementación concreta del proveedor Twilio.
// La aplicación nunca importa directamente el SDK de Twilio fuera de aquí.

export type TwilioConfig = {
  accountSid: string;
  authToken: string;
  /** Número de WhatsApp remitente (ej. "whatsapp:+14155238886") */
  whatsappFrom: string;
  /** Número SMS remitente (ej. "+1234567890") */
  smsFrom?: string;
};

/**
 * Proveedor de mensajería para Twilio.
 * Soporta WhatsApp y SMS.
 */
export class TwilioProvider implements MessagingProvider {
  readonly name = "twilio";
  readonly supportedChannels: MessageChannel[] = ["whatsapp", "sms"];

  private config: TwilioConfig;

  constructor(config: TwilioConfig) {
    this.config = config;
  }

  async send(params: SendMessageParams): Promise<SendMessageResult> {
    const axios = (await import("axios")).default;

    let from: string;
    if (params.channel === "whatsapp") {
      from = this.config.whatsappFrom;
    } else if (params.channel === "sms") {
      from = this.config.smsFrom ?? this.config.whatsappFrom;
    } else {
      throw new Error(`Channel "${params.channel}" not supported by TwilioProvider`);
    }

    const body = new URLSearchParams({
      From: from,
      To: params.channel === "whatsapp" ? `whatsapp:${params.to}` : params.to,
      Body: params.body,
    });
    const response = await axios.post<{ sid: string; status: string }>(
      `https://api.twilio.com/2010-04-01/Accounts/${this.config.accountSid}/Messages.json`,
      body,
      { auth: { username: this.config.accountSid, password: this.config.authToken } },
    );
    const message = response.data;

    return {
      providerMessageId: message.sid,
      status: message.status === "failed" ? "failed" : message.status === "queued" ? "queued" : "sent",
      channel: params.channel,
    };
  }

  async healthCheck(): Promise<{ ok: boolean; message?: string }> {
    try {
      const axios = (await import("axios")).default;
      await axios.get(
        `https://api.twilio.com/2010-04-01/Accounts/${this.config.accountSid}/Messages.json?PageSize=1`,
        { auth: { username: this.config.accountSid, password: this.config.authToken } },
      );
      return { ok: true, message: "Twilio credentials are valid" };
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Unknown error";
      return { ok: false, message: msg };
    }
  }
}

// ── TwilioIncomingHandler ──────────────────────────────────────────────
// Parsea los webhooks entrantes de Twilio y genera respuestas TwiML.

const AMP = "\u0026";
const LT = "\u003C";
const GT = "\u003E";
const QUOT = "\u0022";
const APOS = "\u0027";

function xmlEscape(s: string): string {
  return s
    .replace(/\u0026/g, AMP + "amp;")
    .replace(/\u003C/g, LT + "lt;")
    .replace(/\u003E/g, GT + "gt;")
    .replace(/\u0022/g, QUOT + "quot;")
    .replace(/\u0027/g, APOS + "apos;");
}

export class TwilioIncomingHandler implements IncomingMessageHandler {
  readonly webhookPath = "/webhook/whatsapp";

  constructor(private readonly authToken: string, private readonly webhookUrl: string) {}

  validateRequest(headers: Record<string, string | string[] | undefined>, body: Record<string, unknown>): boolean {
    const signature = headers["x-twilio-signature"];
    if (typeof signature !== "string") return false;

    const payload = Object.entries(body)
      .sort(([left], [right]) => left.localeCompare(right))
      .reduce((value, [key, item]) => `${value}${key}${String(item ?? "")}`, this.webhookUrl);
    const expected = createHmac("sha1", this.authToken).update(payload).digest("base64");
    const expectedBuffer = Buffer.from(expected);
    const signatureBuffer = Buffer.from(signature);
    return expectedBuffer.length === signatureBuffer.length && timingSafeEqual(expectedBuffer, signatureBuffer);
  }

  parseIncoming(req: Record<string, unknown>): IncomingMessage {
    const body = req as Record<string, string | undefined>;

    const numMedia = Number(body.NumMedia ?? 0);
    const mediaUrl = body.MediaUrl0;
    const fromNumber = (body.From ?? "").replace(/^whatsapp:/, "");
    const toNumber = (body.To ?? "").replace(/^whatsapp:/, "");
    const textBody = body.Body ?? "";
    const messageSid = body.MessageSid ?? "";

    return {
      providerMessageId: messageSid,
      from: fromNumber,
      to: toNumber,
      body: numMedia > 0 && mediaUrl ? `[Audio] ${mediaUrl}` : textBody,
      channel: "whatsapp",
      receivedAt: new Date().toISOString(),
      rawPayload: req,
    };
  }

  buildResponse(params: { success: boolean; message?: string }): { status: number; body: string; contentType: string } {
    const msg = params.message ?? (params.success ? "Recibido ✅" : "Error al procesar ❌");
    return {
      status: 200,
      body: '<?xml version="1.0" encoding="UTF-8"?><Response><Message>' + xmlEscape(msg) + "</Message></Response>",
      contentType: "text/xml",
    };
  }
}
