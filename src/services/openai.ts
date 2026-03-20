import OpenAI from "openai";
import fs from "node:fs";

export function createOpenAIClient(apiKey: string) {
  return new OpenAI({ apiKey });
}

export async function transcribeAudio({
  client,
  filePath,
  model
}: {
  client: OpenAI;
  filePath: string;
  model: string;
}): Promise<string> {
  const fileStream = fs.createReadStream(filePath);
  const result = await client.audio.transcriptions.create({
    // `openai` accepts a ReadStream as "file" for multipart upload.
    file: fileStream,
    model
  });
  return result.text;
}

export type ParsedTransaction = {
  type: "income" | "expense";
  amount: number;
  currency: string;
  description: string;
  client: string | null;
  category: string | null;
};

export async function parseTransactionText({
  client,
  model,
  text,
  defaultCurrency
}: {
  client: OpenAI;
  model: string;
  text: string;
  defaultCurrency: string;
}): Promise<ParsedTransaction> {
  const prompt = `
You are an assistant that extracts structured financial transactions from Spanish natural language.

Rules:
- Determine "type" from the meaning of the text:
  * "Ingreso" => income
  * "Gasto" => expense
- Extract "amount" as a number (no currency symbol), assuming the amount in the text refers to the magnitude.
- Extract "currency". If not explicitly present, use "${defaultCurrency}".
- Extract "client" if the text mentions who paid or who the income is from (e.g. "cliente Juan").
  Otherwise set "client" to null.
- Extract "category" as a short category (e.g. "nómina", "diseño", "comida", "transporte", "otros").
  If you cannot determine one, set it to null.
- "description" should be a concise description of the whole transaction in Spanish.

Return ONLY valid JSON that matches this shape:
{
  "type": "income" | "expense",
  "amount": number,
  "currency": string,
  "client": string | null,
  "category": string | null,
  "description": string
}

Text:
${text}
`.trim();

  const resp = await client.chat.completions.create({
    model,
    messages: [
      { role: "system", content: "Return strictly valid JSON." },
      { role: "user", content: prompt }
    ],
    temperature: 0,
    response_format: { type: "json_object" }
  });

  const content = resp.choices[0]?.message?.content ?? "{}";
  const parsed = JSON.parse(content) as ParsedTransaction;

  // Minimal normalization/safety for the demo.
  parsed.amount = Math.abs(Number(parsed.amount));
  parsed.currency = parsed.currency || defaultCurrency;
  parsed.type = parsed.type === "income" ? "income" : "expense";
  parsed.description = parsed.description || text;

  return parsed;
}

