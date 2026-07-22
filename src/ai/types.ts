// ── AI Provider Abstraction ────────────────────────────────────────────
// Caja Fácil - Capa de abstracción para interpretación de lenguaje natural.
// Soporta múltiples proveedores (reglas, OpenAI, Claude, etc.)

export type ParsedTransaction = {
  /** "in" = ingreso, "out" = gasto */
  direction: "in" | "out";
  /** Tipo de movimiento */
  kind: string;
  /** Monto numérico */
  amount: number;
  /** Moneda (MXN por defecto) */
  currency: string;
  /** Descripción del movimiento */
  description: string;
  /** Método de pago inferido */
  payment_method: string | null;
  /** Nivel de confianza del parseo (0-1) */
  confidence: number;
  /** Qué método/proveedor produjo este resultado */
  source: "rule" | "openai" | "hybrid";
};

export type ParseResult = {
  success: boolean;
  data?: ParsedTransaction;
  error?: string;
  /** Tiempo de procesamiento en ms */
  processingTimeMs: number;
  /** Proveedor que procesó */
  source: string;
};

/**
 * Interfaz que deben implementar todos los proveedores de AI.
 * La aplicación depende de esta interfaz, NO de implementaciones concretas.
 */
export interface AIProvider {
  /** Nombre del proveedor (ej. "rule-engine", "openai", "hybrid") */
  readonly name: string;

  /**
   * Interpreta un texto en lenguaje natural y extrae una transacción estructurada.
   */
  parse(text: string): Promise<ParseResult>;
}

// ── Métricas ───────────────────────────────────────────────────────────

export type AIMetric = {
  provider: string;
  operation: "parse";
  success: boolean;
  processingTimeMs: number;
  confidence: number;
  timestamp: string;
  error?: string;
};

export interface AIMetricsCollector {
  /** Registra una métrica de uso */
  record(metric: AIMetric): void;
  /** Obtiene estadísticas resumidas */
  getStats(): AIMetricsSummary;
}

export type AIMetricsSummary = {
  totalRequests: number;
  successCount: number;
  errorCount: number;
  avgProcessingTimeMs: number;
  byProvider: Record<string, {
    requests: number;
    errors: number;
    avgConfidence: number;
    avgTimeMs: number;
  }>;
};