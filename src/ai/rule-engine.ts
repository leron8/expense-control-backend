import type { AIProvider, ParseResult, ParsedTransaction } from "./types";

/**
 * RuleEngineProvider: interpreta mensajes usando reglas y expresiones regulares.
 * No requiere APIs externas, es rápido y funciona sin conexión.
 *
 * Ejemplos de frases que reconoce:
 * - "Gasolina 500" → expense, fuel_expense, $500
 * - "Pagué 1500 a proveedor" → supplier_payment
 * - "Cliente pagó 10000" → client_income
 * - "Nómina 8000" → payroll_payment
 * - "Ingreso 2000" → client_income
 * - "Gasto 300 en papelería" → expense
 * - "Comisión 50" → bank_fee
 * - "IVA 400" → tax_payment
 * - "Transferí 1000 a Banorte" → internal_transfer
 */

// ── Patrones de dirección ────────────────────────────────────────────
const INCOME_PATTERNS = [
  /\bingres[oó]\b/i,
  /\brecib[ií]\b/i,
  /\bdepósito\b/i,
  /\bcliente\s*pag[óo]\b/i,
  /\bpag[oó]\s*de\s*cliente\b/i,
  /\banticipo\s*de\s*cliente\b/i,
  /\bcobr[ée]\b/i,
  /\bventa\b/i,
];

const EXPENSE_PATTERNS = [
  /\bgast[oó]\b/i,
  /\bpagu[ée]\b/i,
  /\bcompre?\b/i,
  /\bcompra\b/i,
  /\bpag[oó]\s*a\s+/i,
  /\bgasolina\b/i,
  /\bn[oó]mina\b/i,
  /\bcomisi[oó]n\b/i,
  /\bimpuesto\b/i,
  /\btransfer[íi]\b/i,
  /\biva\b/i,
  /\bproveedor\b/i,
  /\brenta\b/i,
  /\bluz\b/i,
  /\btelefono\b/i,
  /\bagua\b/i,
  /\binternet\b/i,
];

// ── Patrones de tipo de movimiento ───────────────────────────────────
const KIND_PATTERNS: Array<{ regex: RegExp; kind: string; direction: "in" | "out" }> = [
  { regex: /\bgasolina\b|\bcombustible\b|\bdiesel\b|\bmagna\b|\bpremium\b/i, kind: "fuel_expense", direction: "out" },
  { regex: /\bn[oó]mina\b|\bsalario\b|\bsueldo\b/i, kind: "payroll_payment", direction: "out" },
  { regex: /\bcomisi[oó]n\b|\bcomisión\b/i, kind: "bank_fee", direction: "out" },
  { regex: /\bimpuesto\b|\biva\b|\bisr\b|\bi.v.a.\b/i, kind: "tax_payment", direction: "out" },
  { regex: /\btransfer[íi]\b|\btransferencia\b/i, kind: "internal_transfer", direction: "out" },
  { regex: /\bproveedor\b|\bpago\s*a\s+proveedor\b/i, kind: "supplier_payment", direction: "out" },
  { regex: /\bcliente\s*pag[óo]\b|\banticipo\s*de\s*cliente\b|\bpag[oó]\s*de\s*cliente\b|\bingres[oó]\s*de\s*cliente\b/i, kind: "client_income", direction: "in" },
  { regex: /\blingres[oó]\s*en\s*efectivo\b|\befectivo\b/i, kind: "cash_income", direction: "in" },
  { regex: /\brenta\b|\barrendamiento\b/i, kind: "expense", direction: "out" },
  { regex: /\bservicio\b|\bluz\b|\btelefono\b|\bagua\b|\binternet\b/i, kind: "expense", direction: "out" },
  { regex: /\bmaterial\b|\bherramienta\b|\binsumo\b/i, kind: "expense", direction: "out" },
];

// ── Patrones de monto ────────────────────────────────────────────────
const AMOUNT_PATTERNS = [
  /(\d[\d,]*\.?\d{0,2})\s*(?:pesos|MXN|mxn|MN|mn)?\s*(?:de\s+)?(?:la\s+)?/,
  /(?:de\s+)?(\d[\d,]*\.?\d{0,2})\s*(?:pesos|MXN|mxn)?/,
  /(\d[\d,]*\.?\d{0,2})$/,
];

// ── Patrones de método de pago ───────────────────────────────────────
const PAYMENT_METHOD_PATTERNS: Array<{ regex: RegExp; method: string }> = [
  { regex: /\befectivo\b|\bcontado\b/i, method: "cash" },
  { regex: /\btransferencia\b|\btranfer\b/i, method: "bank_transfer" },
  { regex: /\btarjeta\b|\btdc\b|\btc\b|\bdébito\b|\bcrédito\b/i, method: "card" },
  { regex: /\bcheque\b/i, method: "cheque" },
];

// ── Umbral de confianza para considerar el parseo exitoso ────────────
const CONFIDENCE_THRESHOLD = 0.6;

export class RuleEngineProvider implements AIProvider {
  readonly name = "rule-engine";

  async parse(text: string): Promise<ParseResult> {
    const start = Date.now();
    const cleanText = text.trim().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

    try {
      const result = this.parseInternal(cleanText, text);

      return {
        success: result.confidence >= CONFIDENCE_THRESHOLD,
        data: result,
        processingTimeMs: Date.now() - start,
        source: "rule",
      };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : "Rule engine error",
        processingTimeMs: Date.now() - start,
        source: "rule",
      };
    }
  }

  private parseInternal(normalized: string, original: string): ParsedTransaction {
    // 1) Determinar dirección
    let direction: "in" | "out" = "out";
    let directionScore = 0;

    for (const p of INCOME_PATTERNS) {
      if (p.test(normalized)) {
        direction = "in";
        directionScore += 0.3;
      }
    }
    for (const p of EXPENSE_PATTERNS) {
      if (p.test(normalized)) {
        directionScore -= 0.2;
      }
    }

    // Si no hay claridad, asumir "out" con baja confianza
    const directionConfidence = Math.abs(directionScore) + 0.3;
    const hasDirectionSignal = directionScore !== 0;

    // 2) Determinar tipo de movimiento
    let kind = direction === "in" ? "client_income" : "expense";
    let kindConfidence = 0;

    for (const kp of KIND_PATTERNS) {
      if (kp.regex.test(normalized)) {
        kind = kp.kind;
        direction = kp.direction;
        kindConfidence = 0.6;
        break;
      }
    }

    // 3) Extraer monto
    let amount = 0;
    let amountConfidence = 0;

    for (const ap of AMOUNT_PATTERNS) {
      const match = ap.exec(original);
      if (match && match[1]) {
        const parsed = parseFloat(match[1].replace(/,/g, ""));
        if (!isNaN(parsed) && parsed > 0) {
          amount = parsed;
          amountConfidence = 0.8;
          break;
        }
      }
    }

    // Si no encuentra monto con regex, buscar números sueltos
    if (amount === 0) {
      const numbers = original.match(/\d[\d,]*\.?\d{0,2}/g);
      if (numbers) {
        for (const n of numbers) {
          const parsed = parseFloat(n.replace(/,/g, ""));
          if (parsed > 0 && parsed < 999999999) {
            amount = parsed;
            amountConfidence = 0.5;
            break;
          }
        }
      }
    }

    // 4) Método de pago
    let paymentMethod: string | null = null;
    for (const pm of PAYMENT_METHOD_PATTERNS) {
      if (pm.regex.test(normalized)) {
        paymentMethod = pm.method;
        break;
      }
    }

    // 5) Descripción: limpiar el monto y palabras clave del texto
    let description = original
      .replace(/\d[\d,]*\.?\d{0,2}/g, "")
      .replace(/\b(pagu[eé]|compre?|recib[ií]|transfer[ií]|gast[oó])\b/gi, "")
      .replace(/\b(MXN|mxn|pesos|MN)\b/g, "")
      .trim()
      .replace(/\s+/g, " ");

    if (!description) {
      description = kind.replace(/_/g, " ");
    }

    // 6) Confianza general
    const confidence = hasDirectionSignal
      ? Math.min((directionConfidence + kindConfidence + amountConfidence) / 3, 1)
      : (kindConfidence + amountConfidence) / 2;

    return {
      direction,
      kind,
      amount,
      currency: "MXN",
      description,
      payment_method: paymentMethod,
      confidence: Math.round(confidence * 100) / 100,
      source: "rule",
    };
  }
}

