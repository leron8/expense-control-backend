import type OpenAI from "openai";
import type { SupabaseClient } from "@supabase/supabase-js";
import express from "express";
import { parseTransactionText } from "../services/openai";
import { insertTransaction, listTransactions, reportMonth } from "../services/supabase";
import type { Env } from "../env";

export function createTransactionsRouter({
  env,
  openaiClient,
  db
}: {
  env: Env;
  openaiClient: OpenAI;
  db: SupabaseClient;
}) {
  const router = express.Router();

  router.post("/parse-transaction", async (req, res) => {
    const { text, company_id } = req.body as { text?: string; company_id?: string };
    if (!text || !text.trim()) {
      return res.status(400).json({ error: "Missing `text`." });
    }

    const parsed = await parseTransactionText({
      client: openaiClient,
      model: env.OPENAI_PARSING_MODEL,
      text,
      defaultCurrency: env.DEFAULT_CURRENCY
    });

    const companyId = company_id ?? env.DEFAULT_COMPANY_ID;

    const inserted = await insertTransaction({
      db,
      companyId,
      parsed
    });

    return res.json({
      transcript: text,
      parsed,
      inserted
    });
  });

  router.get("/transactions", async (req, res) => {
    const companyId = (req.query.company_id as string | undefined) ?? env.DEFAULT_COMPANY_ID;
    const limit = Number(req.query.limit ?? 50);
    const rows = await listTransactions({ db, companyId, limit: Math.min(Math.max(limit, 1), 200) });
    return res.json({ transactions: rows });
  });

  router.get("/report/month", async (req, res) => {
    const companyId = (req.query.company_id as string | undefined) ?? env.DEFAULT_COMPANY_ID;
    const month = (req.query.month as string | undefined) ?? new Date().toISOString().slice(0, 7); // YYYY-MM

    const [yearStr, monthStr] = month.split("-");
    const year = Number(yearStr);
    const monthIndex = Number(monthStr) - 1;
    if (!Number.isFinite(year) || !Number.isFinite(monthIndex) || monthIndex < 0 || monthIndex > 11) {
      return res.status(400).json({ error: "Invalid `month`. Use YYYY-MM." });
    }

    const start = new Date(Date.UTC(year, monthIndex, 1, 0, 0, 0));
    const end = new Date(Date.UTC(year, monthIndex + 1, 1, 0, 0, 0));

    const totals = await reportMonth({
      db,
      companyId,
      startInclusive: start.toISOString(),
      endExclusive: end.toISOString()
    });

    return res.json({ month, company_id: companyId, ...totals });
  });

  return router;
}

