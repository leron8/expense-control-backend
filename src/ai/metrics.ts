import type { AIMetric, AIMetricsCollector, AIMetricsSummary } from "./types";

/**
 * Colector de métricas en memoria para el AI Provider.
 * Almacena las últimas N métricas y calcula estadísticas.
 */
export class InMemoryMetricsCollector implements AIMetricsCollector {
  private metrics: AIMetric[] = [];
  private maxSize: number;

  constructor(maxSize: number = 1000) {
    this.maxSize = maxSize;
  }

  record(metric: AIMetric): void {
    this.metrics.push(metric);
    if (this.metrics.length > this.maxSize) {
      this.metrics.shift();
    }
  }

  getStats(): AIMetricsSummary {
    const total = this.metrics.length;
    const successCount = this.metrics.filter((m) => m.success).length;
    const errorCount = total - successCount;
    const totalTime = this.metrics.reduce((sum, m) => sum + m.processingTimeMs, 0);

    // Agrupar por proveedor
    const byProvider: Record<string, {
      requests: number;
      errors: number;
      avgConfidence: number;
      avgTimeMs: number;
    }> = {};

    for (const m of this.metrics) {
      if (!byProvider[m.provider]) {
        byProvider[m.provider] = { requests: 0, errors: 0, avgConfidence: 0, avgTimeMs: 0 };
      }
      const p = byProvider[m.provider];
      p.requests++;
      if (!m.success) p.errors++;
      p.avgConfidence += m.confidence;
      p.avgTimeMs += m.processingTimeMs;
    }

    // Calcular promedios
    for (const key of Object.keys(byProvider)) {
      const p = byProvider[key];
      p.avgConfidence = p.requests > 0 ? Math.round((p.avgConfidence / p.requests) * 100) / 100 : 0;
      p.avgTimeMs = p.requests > 0 ? Math.round(p.avgTimeMs / p.requests) : 0;
    }

    return {
      totalRequests: total,
      successCount,
      errorCount,
      avgProcessingTimeMs: total > 0 ? Math.round(totalTime / total) : 0,
      byProvider,
    };
  }

  /** Obtiene las últimas N métricas (para debugging) */
  getRecent(count: number = 10): AIMetric[] {
    return this.metrics.slice(-count);
  }

  /** Limpia todas las métricas */
  clear(): void {
    this.metrics = [];
  }
}