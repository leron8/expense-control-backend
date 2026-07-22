import axios from "axios";
import type { AudioDownloader, DownloadAudioParams } from "./types";

/**
 * Downloader de audio vía HTTP.
 * Usa axios con autenticación básica opcional (útil para Twilio).
 */
export class HttpAudioDownloader implements AudioDownloader {
  async download(params: DownloadAudioParams): Promise<{ buffer: Buffer; mimeType: string }> {
    const auth = params.username && params.password
      ? { username: params.username, password: params.password }
      : undefined;

    const res = await axios.get<ArrayBuffer>(params.url, {
      responseType: "arraybuffer",
      auth,
      timeout: 30000,
    });

    const contentType = res.headers["content-type"]?.toString() ?? "audio/ogg";

    return {
      buffer: Buffer.from(res.data),
      mimeType: contentType,
    };
  }
}