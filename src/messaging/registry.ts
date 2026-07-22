import type { MessagingProvider, IncomingMessageHandler } from "./types";

/**
 * Registry de proveedores de mensajería.
 * Centraliza la creación y acceso a proveedores.
 * La aplicación nunca depende directamente de implementaciones concretas.
 */
export class MessagingRegistry {
  private providers = new Map<string, MessagingProvider>();
  private incomingHandlers = new Map<string, IncomingMessageHandler>();

  /**
   * Registra un proveedor de mensajería.
   */
  registerProvider(provider: MessagingProvider): void {
    if (this.providers.has(provider.name)) {
      throw new Error(`Provider "${provider.name}" is already registered.`);
    }
    this.providers.set(provider.name, provider);
  }

  /**
   * Registra un handler de mensajes entrantes.
   */
  registerIncomingHandler(handler: IncomingMessageHandler): void {
    if (this.incomingHandlers.has(handler.webhookPath)) {
      throw new Error(`Handler for path "${handler.webhookPath}" is already registered.`);
    }
    this.incomingHandlers.set(handler.webhookPath, handler);
  }

  /**
   * Obtiene un proveedor por nombre.
   */
  getProvider(name: string): MessagingProvider {
    const provider = this.providers.get(name);
    if (!provider) {
      throw new Error(`Messaging provider "${name}" not found. Available: ${Array.from(this.providers.keys()).join(", ")}`);
    }
    return provider;
  }

  /**
   * Obtiene el handler para una ruta de webhook.
   */
  getIncomingHandler(path: string): IncomingMessageHandler | undefined {
    return this.incomingHandlers.get(path);
  }

  /**
   * Lista todos los proveedores registrados.
   */
  listProviders(): Array<{ name: string; channels: string[] }> {
    return Array.from(this.providers.values()).map((p) => ({
      name: p.name,
      channels: [...p.supportedChannels],
    }));
  }

  /**
   * Envía un mensaje usando el proveedor especificado.
   * Conveniencia: si no se especifica proveedor, usa el primero registrado.
   */
  async send(params: { to: string; body: string; channel: "whatsapp" | "sms"; providerName?: string }) {
    const providerName = params.providerName ?? this.providers.keys().next().value;
    if (!providerName) {
      throw new Error("No messaging providers registered.");
    }
    const provider = this.getProvider(providerName);
    return provider.send({
      to: params.to,
      body: params.body,
      channel: params.channel,
    });
  }

  /**
   * Ejecuta health check en todos los proveedores registrados.
   */
  async healthCheckAll(): Promise<Record<string, { ok: boolean; message?: string }>> {
    const results: Record<string, { ok: boolean; message?: string }> = {};
    for (const [name, provider] of this.providers) {
      results[name] = await provider.healthCheck();
    }
    return results;
  }
}

// ── Singleton ──────────────────────────────────────────────────────────
// Instancia global del registry. Se puede usar directamente o inyectar.
let _instance: MessagingRegistry | null = null;

export function getMessagingRegistry(): MessagingRegistry {
  if (!_instance) {
    _instance = new MessagingRegistry();
  }
  return _instance;
}