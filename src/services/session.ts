import type { ParsedTransaction } from "../ai/types";

/**
 * Sesión de confirmación pendiente para un usuario.
 * Almacena el estado mientras esperamos la respuesta SI/NO.
 */
export type PendingConfirmation = {
  userId: string;
  organizationId: string;
  parsed: ParsedTransaction;
  createdAt: number;
  expiresAt: number;
};

/**
 * Gestor de sesiones para confirmaciones pendientes.
 * Usa memoria (Map) con expiración automática.
 * Para producción, considerar Redis o base de datos.
 */
export class SessionManager {
  private sessions = new Map<string, PendingConfirmation>();
  private readonly ttlMs: number;

  constructor(ttlMs = 5 * 60 * 1000) {
    // Por defecto: 5 minutos
    this.ttlMs = ttlMs;
  }

  /**
   * Crea una nueva sesión de confirmación.
   * @returns El ID de sesión generado
   */
  create(userId: string, organizationId: string, parsed: ParsedTransaction): string {
    const sessionId = `${userId}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;
    const now = Date.now();

    this.sessions.set(sessionId, {
      userId,
      organizationId,
      parsed,
      createdAt: now,
      expiresAt: now + this.ttlMs,
    });

    return sessionId;
  }

  /**
   * Obtiene una sesión por ID.
   * Retorna null si no existe o expiró.
   */
  get(sessionId: string): PendingConfirmation | null {
    const session = this.sessions.get(sessionId);
    if (!session) return null;

    // Verificar expiración
    if (Date.now() > session.expiresAt) {
      this.sessions.delete(sessionId);
      return null;
    }

    return session;
  }

  /**
   * Obtiene la sesión activa más reciente de un usuario.
   * Retorna null si no hay ninguna.
   */
  getLatestByUser(userId: string): { sessionId: string; session: PendingConfirmation } | null {
    let latest: { sessionId: string; session: PendingConfirmation } | null = null;

    for (const [sessionId, session] of this.sessions.entries()) {
      if (session.userId !== userId) continue;
      if (Date.now() > session.expiresAt) {
        this.sessions.delete(sessionId);
        continue;
      }

      if (!latest || session.createdAt > latest.session.createdAt) {
        latest = { sessionId, session };
      }
    }

    return latest;
  }

  /**
   * Elimina una sesión.
   */
  delete(sessionId: string): boolean {
    return this.sessions.delete(sessionId);
  }

  /**
   * Limpia sesiones expiradas.
   * Llamar periódicamente para evitar fugas de memoria.
   */
  cleanup(): number {
    const now = Date.now();
    let cleaned = 0;

    for (const [sessionId, session] of this.sessions.entries()) {
      if (now > session.expiresAt) {
        this.sessions.delete(sessionId);
        cleaned++;
      }
    }

    return cleaned;
  }

  /**
   * Retorna el número de sesiones activas.
   */
  get activeCount(): number {
    const now = Date.now();
    let count = 0;

    for (const session of this.sessions.values()) {
      if (now <= session.expiresAt) {
        count++;
      }
    }

    return count;
  }
}
