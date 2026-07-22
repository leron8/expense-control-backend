// ── Audio Provider Abstraction ─────────────────────────────────────────
// Caja Fácil - Capa de abstracción para transcripción de audio.
// Soporta múltiples proveedores (Whisper, Google STT, etc.)

export type TranscribeParams = {
  /** URL pública del archivo de audio */
  audioUrl: string;
  /** Tipo MIME del audio (ej. "audio/ogg", "audio/mpeg") */
  mimeType: string;
  /** Metadatos adicionales */
  metadata?: Record<string, unknown>;
};

export type TranscribeResult = {
  success: boolean;
  /** Texto transcrito */
  text?: string;
  /** Duración del audio en segundos (si está disponible) */
  durationSec?: number;
  error?: string;
  /** Tiempo de procesamiento en ms */
  processingTimeMs: number;
  /** Proveedor que procesó */
  source: string;
};

/**
 * Interfaz que deben implementar todos los proveedores de transcripción.
 * La aplicación depende de esta interfaz, NO de implementaciones concretas.
 */
export interface AudioTranscriber {
  readonly name: string;
  transcribe(params: TranscribeParams): Promise<TranscribeResult>;
}

// ── Audio downloader ───────────────────────────────────────────────────
export type DownloadAudioParams = {
  /** URL del archivo de audio */
  url: string;
  /** Usuario para autenticación básica (ej. Twilio Account SID) */
  username?: string;
  /** Contraseña para autenticación básica (ej. Twilio Auth Token) */
  password?: string;
};

export interface AudioDownloader {
  /**
   * Descarga un archivo de audio y retorna su contenido como Buffer
   * junto con el tipo MIME.
   */
  download(params: DownloadAudioParams): Promise<{ buffer: Buffer; mimeType: string }>;
}