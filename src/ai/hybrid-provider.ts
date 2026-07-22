import type { AIProvider, ParseResult, AIMetricsCollector } from "./types";

/**
 * HybridProvider: estrategia híbrida que primero intenta con reglas,
 * y si la confianza es baja, delega a OpenAI.
 *
 * Esto minimiza costos de API y latencia para mensajes comunes,
 * mientras mantiene la precisión de AI para casos complejos.
 */
export class HybridProvider implements AIProvider {
  readonly name = "hybrid";

  private ruleEngine: AIProvider;
  private openaiProvider: AIProvider | null;
  private metrics: AIMetricsCollector;
  private confidenceThreshold: number;

  constructor(params: {
    ruleEngine: AIProvider;
    openaiProvider: AIProvider | null;
    metrics: AIMetricsCollector;
    /** Si la confianza de reglas es menor a este umbral, usa OpenAI (default: 0.6) */
    confidenceThreshold?: number;
  }) {
    this.ruleEngine = params.ruleEngine;
    this.openaiProvider = params.openaiProvider;
    this.metrics = params.metrics;
    this.confidenceThreshold = params.confidenceThreshold ?? 0.6;
  }

  async parse(text: string): Promise<ParseResult> {
    // 1) Intentar con reglas primero (rápido, sin costo)
    const ruleResult = await this.ruleEngine.parse(text);

    // Registrar métrica de reglas
    this.metrics.record({
      provider: "rule-engine",
      operation: "parse",
      success: ruleResult.success,
      processingTimeMs: ruleResult.processingTimeMs,
      confidence: ruleResult.data?.confidence ?? 0,
      timestamp: new Date().toISOString(),
      error: ruleResult.error,
    });

    // Si las reglas tuvieron éxito con alta confianza, usar ese resultado
    if (ruleResult.success && ruleResult.data && ruleResult.data.confidence >= this.confidenceThreshold) {
      return ruleResult;
    }

    // 2) Si OpenAI no está disponible, devolver el resultado de reglas aunque sea bajo
    if (!this.openaiProvider) {
      return ruleResult;
    }

    // 3) Fallback a OpenAI
    const openaiResult = await this.openaiProvider.parse(text);

    // Registrar métrica de OpenAI
    this.metrics.record({
      provider: "openai",
      operation: "parse",
      success: openaiResult.success,
      processingTimeMs: openaiResult.processingTimeMs,
      confidence: openaiResult.data?.confidence ?? 0,
      timestamp: new Date().toISOString(),
      error: openaiResult.error,
    });

    // Si OpenAI tuvo éxito, usarlo. Si no, devolver el resultado de reglas.
    if (openaiResult.success && openaiResult.data) {
      return {
        ...openaiResult,
        data: {
          ...openaiResult.data,
          source: "hybrid",
        },
        source: "hybrid",
      };
    }

    return ruleResult;
  }
}