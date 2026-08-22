// ── Messaging Provider Abstraction ─────────────────────────────────────
// Caja Fácil - Capa de abstracción para envío de mensajes.
// Soporta WhatsApp y SMS. Fácil de extender para email, push, etc.

export type MessageChannel = "whatsapp" | "sms";

export type SendMessageParams = {
  /** Número destino en formato E.164 (ej. +521234567890) */
  to: string;
  /** Contenido del mensaje */
  body: string;
  /** Canal de entrega */
  channel: MessageChannel;
  /** Metadatos opcionales específicos del proveedor */
  metadata?: Record<string, unknown>;
};

export type SendMessageResult = {
  /** ID único del mensaje en el proveedor */
  providerMessageId: string;
  /** Estado de la entrega */
  status: "sent" | "queued" | "failed";
  /** Canal usado */
  channel: MessageChannel;
};

/**
 * Interfaz que deben implementar todos los proveedores de mensajería.
 * La aplicación depende de esta interfaz, NO de implementaciones concretas.
 */
export interface MessagingProvider {
  /** Nombre del proveedor (ej. "twilio", "gupshup", "wati") */
  readonly name: string;

  /** Canales que soporta este proveedor */
  readonly supportedChannels: MessageChannel[];

  /**
   * Envía un mensaje a través del proveedor.
   * Lanza error si el canal no está soportado.
   */
  send(params: SendMessageParams): Promise<SendMessageResult>;

  /**
   * Verifica que el proveedor esté correctamente configurado.
   * Útil para health checks.
   */
  healthCheck(): Promise<{ ok: boolean; message?: string }>;
}

// ── Webhook types (para recibir mensajes entrantes) ────────────────────

export type IncomingMessage = {
  /** ID del mensaje en el proveedor */
  providerMessageId: string;
  /** Número del remitente */
  from: string;
  /** Número destino (tu número) */
  to: string;
  /** Contenido del mensaje */
  body: string;
  /** Canal */
  channel: MessageChannel;
  /** Timestamp ISO */
  receivedAt: string;
  /** Payload crudo del webhook (para depuración) */
  rawPayload: Record<string, unknown>;
};

/**
 * Handler para mensajes entrantes.
 * Cada proveedor registra su propio webhook handler.
 */
export interface IncomingMessageHandler {
  /** Ruta del webhook (ej. "/webhook/whatsapp") */
  readonly webhookPath: string;

  /**
   * Parsea el payload del webhook del proveedor y devuelve
   * un mensaje normalizado.
   */
  parseIncoming(req: Record<string, unknown>): IncomingMessage;

  /** Reject unauthenticated provider webhooks before parsing their payload. */
  validateRequest?(headers: Record<string, string | string[] | undefined>, body: Record<string, unknown>): boolean;

  /**
   * Genera la respuesta que el proveedor espera (ej. TwiML para Twilio).
   * Retorna { status, body, contentType }.
   */
  buildResponse(params: {
    success: boolean;
    message?: string;
  }): { status: number; body: string; contentType: string };
}
