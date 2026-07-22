import OpenAI from "openai";
import type { AIProvider, ParseResult } from "./types";

type OpenAIConfig = {
  apiKey: string;
  model?: string;
  defaultCurrency?: string;
};

const DEFAULT_MODEL = "gpt-4o-mini";

const SYSTEM_PROMPT = `Eres un asistente que extrae movimientos financieros estructurados a partir de lenguaje natural en español.

Reglas:
- Determina "direction" según el significado del texto:
  * "Ingreso", "recibí", "depósito", "pago de cliente" => "in"
  * "Gasto", "pagué", "compra", "gasolina", "nómina" => "out"
- Determina "kind" según el tipo de movimiento:
  * Ingresos de clientes => "client_income"
  * Gastos generales => "expense"
  * Combustible/gasolina => "fuel_expense"
  * Nómina/salarios => "payroll_payment"
  * Transferencias entre cuentas => "internal_transfer"
  * Pago a proveedores => "supplier_payment"
  * Comisiones bancarias => "bank_fee"
  * Pago de impuestos => "tax_payment"
  * Otros => "adjustment"
- Extrae "amount" como número (sin símbolo de moneda).
- Extrae "currency". Si no está presente, usa la moneda por defecto.
- Extrae "description" como una descripción concisa del movimiento en español.
- "payment_method" puede ser: "cash", "bank_transfer", "card", "cheque", "other"

Devuelve SOLO JSON válido con esta forma:
{
  "direction": "in" | "out",
  "kind": string,
  "amount": number,
  "currency": string,
  "description": string,
  "payment_method": string | null
}`;

export class OpenAIProvider implements AIProvider {
  readonly name = "openai";

  private client: OpenAI;
  private model: string;
  private defaultCurrency: string;

  constructor(config: OpenAIConfig) {
    this.client = new OpenAI({ apiKey: config.apiKey });
    this.model = config.model ?? DEFAULT_MODEL;
    this.defaultCurrency = config.defaultCurrency ?? "MXN";
  }

  async parse(text: string): Promise<ParseResult> {
    const start = Date.now();

    try {
      const resp = await this.client.chat.completions.create({
        model: this.model,
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          {
            role: "user",
            content: `Texto: ${text}\n\nMoneda por defecto: ${this.defaultCurrency}`,
          },
        ],
        temperature: 0,
        response_format: { type: "json_object" },
      });

      const content = resp.choices[0]?.message?.content;
      if (!content) {
        return {
          success: false,
          error: "OpenAI returned empty response",
          processingTimeMs: Date.now() - start,
          source: "openai",
        };
      }

      const parsed = JSON.parse(content);

      return {
        success: true,
        data: {
          direction: parsed.direction === "in" ? "in" : "out",
          kind: parsed.kind ?? "adjustment",
          amount: Math.abs(Number(parsed.amount) || 0),
          currency: (parsed.currency ?? this.defaultCurrency).toUpperCase(),
          description: parsed.description ?? text,
          payment_method: parsed.payment_method ?? null,
          confidence: 0.95,
          source: "openai",
        },
        processingTimeMs: Date.now() - start,
        source: "openai",
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : "OpenAI parse error";
      return {
        success: false,
        error: message,
        processingTimeMs: Date.now() - start,
        source: "openai",
      };
    }
  }
}