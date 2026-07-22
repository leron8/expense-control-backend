import type { AIProvider, AIMetricsCollector, AIMetricsSummary } from "./types";
import { InMemoryMetricsCollector } from "./metrics";

/**
 * Registry de proveedores de AI.
 * Centraliza la creación y acceso a proveedores de interpretación de lenguaje.
 */
export class AIRegistry {
  private providers = new Map<string, AIProvider>();
  private metrics: AIMetricsCollector;
  private defaultProvider: string | null = null;

  constructor(metrics?: AIMetricsCollector) {
    this.metrics = metrics ?? new InMemoryMetricsCollector();
  }

  /** Registra un proveedor de AI */
  registerProvider(provider: AIProvider, setAsDefault?: boolean): void {
    if (this.providers.has(provider.name)) {
      throw new Error(`AI provider "${provider.name}" is already registered.`);
    }
    this.providers.set(provider.name, provider);
    if (setAsDefault || !this.defaultProvider) {
      this.defaultProvider = provider.name;
    }
  }

  /** Obtiene un proveedor por nombre */
  getProvider(name: string): AIProvider {
    const provider = this.providers.get(name);
    if (!provider) {
      throw new Error(`AI provider "${name}" not found. Available: ${Array.from(this.providers.keys()).join(", ")}`);
    }
    return provider;
  }

  /** Obtiene el proveedor por defecto */
  getDefaultProvider(): AIProvider {
    if (!this.defaultProvider) {
      throw new Error("No AI providers registered.");
    }
    return this.getProvider(this.defaultProvider);
  }

  /** Lista proveedores registrados */
  listProviders(): string[] {
    return Array.from(this.providers.keys());
  }

  /** Obtiene el colector de métricas */
  getMetrics(): AIMetricsCollector {
    return this.metrics;
  }

  /** Obtiene estadísticas de uso */
  getStats(): AIMetricsSummary {
    return this.metrics.getStats();
  }

  /**
   * Interpreta un texto usando el proveedor por defecto.
   * Método de conveniencia para el caso de uso más común.
   */
  async parse(text: string) {
    const provider = this.getDefaultProvider();
    return provider.parse(text);
  }
}

// ── Singleton ──────────────────────────────────────────────────────────
let _instance: AIRegistry | null = null;

export function getAIRegistry(): AIRegistry {
  if (!_instance) {
    _instance = new AIRegistry();
  }
  return _instance;
}