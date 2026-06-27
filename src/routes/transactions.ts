import type OpenAI from "openai";
import type { SupabaseClient } from "@supabase/supabase-js";
import express from "express";
import { z } from "zod";
import { parseTransactionText } from "../services/openai";
import {
  createTransaction,
  deleteTransaction,
  insertTransaction,
  listTransactions,
  reportMonth,
  updateTransaction
} from "../services/supabase";
import type { Env } from "../env";

const TransactionTypeSchema = z.enum(["income", "expense", "payroll", "transfer", "adjustment", "refund"]);
const PaymentMethodSchema = z.enum(["cash", "bank_transfer", "card", "cheque", "other"]);

const NullableStringSchema = z.preprocess(
  (value) => (typeof value === "string" ? value.trim() || null : value),
  z.string().nullable().optional()
);

const NullableUuidSchema = z.preprocess(
  (value) => (value === "" ? null : value),
  z.string().uuid().nullable().optional()
);

const OptionalDateSchema = z.preprocess(
  (value) => (value === "" ? undefined : value),
  z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD.").nullable().optional()
);

const TransactionWriteSchema = z
  .object({
    transaction_type: TransactionTypeSchema.optional(),
    type: TransactionTypeSchema.optional(),
    amount: z.coerce.number().positive().optional(),
    currency: z
      .string()
      .trim()
      .min(1)
      .max(12)
      .transform((value) => value.toUpperCase())
      .optional(),
    description: NullableStringSchema,
    client: NullableStringSchema,
    category: NullableStringSchema,
    notes: NullableStringSchema,
    payment_method: z.preprocess((value) => (value === "" ? null : value), PaymentMethodSchema.nullable().optional()),
    receipt_url: NullableStringSchema,
    transaction_date: OptionalDateSchema,
    account_id: NullableUuidSchema,
    project_id: NullableUuidSchema,
    supplier_id: NullableUuidSchema,
    client_id: NullableUuidSchema,
    employee_id: NullableUuidSchema,
    vehicle_id: NullableUuidSchema,
    expense_category_id: NullableUuidSchema,
    cost_center_id: NullableUuidSchema,
    category_id: NullableUuidSchema,
    document_id: NullableUuidSchema
  })
  .strip();

class RequestError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string
  ) {
    super(message);
  }
}

function normalizeTransactionPayload({
  payload,
  defaultTransactionType,
  requireAmount
}: {
  payload: Record<string, unknown>;
  defaultTransactionType?: z.infer<typeof TransactionTypeSchema>;
  requireAmount?: boolean;
}) {
  const parsed = TransactionWriteSchema.parse(payload);
  const { type, transaction_type, ...rest } = parsed;
  const normalized: Record<string, unknown> = Object.fromEntries(
    Object.entries(rest).filter(([, value]) => value !== undefined)
  );

  const resolvedType = transaction_type ?? type ?? defaultTransactionType;
  if (resolvedType) {
    normalized.transaction_type = resolvedType;
  }

  if (requireAmount && normalized.amount === undefined) {
    throw new RequestError(400, "`amount` is required.");
  }

  if (Object.keys(normalized).length === 0) {
    throw new RequestError(400, "No valid transaction fields provided.");
  }

  return normalized;
}

function getDatabaseError(error: unknown): { code?: string; message?: string; details?: string } | undefined {
  if (!error || typeof error !== "object") return undefined;
  const maybeError = error as { code?: unknown; message?: unknown; details?: unknown };
  if (
    typeof maybeError.code !== "string" &&
    typeof maybeError.message !== "string" &&
    typeof maybeError.details !== "string"
  ) {
    return undefined;
  }

  return {
    code: typeof maybeError.code === "string" ? maybeError.code : undefined,
    message: typeof maybeError.message === "string" ? maybeError.message : undefined,
    details: typeof maybeError.details === "string" ? maybeError.details : undefined
  };
}

function getErrorResponse(error: unknown, fallback: string): { status: number; message: string } {
  if (error instanceof RequestError) {
    return { status: error.statusCode, message: error.message };
  }

  if (error instanceof z.ZodError) {
    const message = error.issues.map((issue) => `${issue.path.join(".") || "payload"}: ${issue.message}`).join("; ");
    return { status: 400, message };
  }

  const dbError = getDatabaseError(error);
  if (dbError?.code === "23503") {
    const message = dbError.details?.includes("(company_id)")
      ? "Company not found for company_id. Create it in companies first or use an existing company_id."
      : "Referenced record not found. Check related IDs before saving this transaction.";
    return { status: 400, message };
  }

  if (dbError?.code && ["23502", "23514", "22P02"].includes(dbError.code)) {
    return { status: 400, message: dbError.message ?? fallback };
  }

  if (error instanceof Error) {
    return { status: 500, message: error.message || fallback };
  }

  if (dbError?.message) {
    return { status: 500, message: dbError.message };
  }

  return { status: 500, message: fallback };
}

function sendError(res: express.Response, error: unknown, fallback: string) {
  const { status, message } = getErrorResponse(error, fallback);
  return res.status(status).json({ error: message });
}

function getRequestedRole(req: express.Request): "admin" | "viewer" {
  const roleHeader = typeof req.header("x-user-role") === "string" ? req.header("x-user-role") : undefined;
  const roleQuery = typeof req.query.role === "string" ? req.query.role : undefined;
  const rawRole = roleHeader ?? roleQuery ?? "admin";
  return rawRole === "viewer" ? "viewer" : "admin";
}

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
    try {
      const { text } = req.body as { text?: string };
      if (!text || !text.trim()) {
        return res.status(400).json({ error: "Missing `text`." });
      }

      const parsed = await parseTransactionText({
        client: openaiClient,
        model: env.OPENAI_PARSING_MODEL,
        text,
        defaultCurrency: env.DEFAULT_CURRENCY
      });

      const companyId = req.companyId ?? env.DEFAULT_COMPANY_ID;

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
    } catch (error) {
      console.error("parse-transaction error:", error);
      return sendError(res, error, "Unable to parse transaction.");
    }
  });

  router.get("/transactions", async (req, res) => {
    try {
      const companyId = req.companyId ?? env.DEFAULT_COMPANY_ID;
      const limit = Number(req.query.limit ?? 50);
      const transactionType = typeof req.query.type === "string" ? req.query.type : undefined;
      const rows = await listTransactions({
        db,
        companyId,
        limit: Math.min(Math.max(limit, 1), 200)
      });

      const filteredRows = transactionType
        ? rows.filter((row) => row.type === transactionType)
        : rows;

      return res.json({ transactions: filteredRows });
    } catch (error) {
      console.error("list-transactions error:", error);
      return sendError(res, error, "Unable to list transactions.");
    }
  });

  router.post("/transactions", async (req, res) => {
    try {
      const companyId = req.companyId ?? env.DEFAULT_COMPANY_ID;
      const role = getRequestedRole(req);
      if (role !== "admin") {
        return res.status(403).json({ error: "Admin role required for write operations." });
      }

      const normalizedPayload = normalizeTransactionPayload({
        payload: req.body as Record<string, unknown>,
        defaultTransactionType: "expense",
        requireAmount: true
      });

      const created = await createTransaction({ db, companyId, payload: normalizedPayload });
      return res.json({ transaction: created });
    } catch (error) {
      console.error("create-transaction error:", error);
      return sendError(res, error, "Unable to create transaction.");
    }
  });

  router.put("/transactions/:id", async (req, res) => {
    try {
      const companyId = req.companyId ?? env.DEFAULT_COMPANY_ID;
      const role = getRequestedRole(req);
      if (role !== "admin") {
        return res.status(403).json({ error: "Admin role required for write operations." });
      }

      const payload = normalizeTransactionPayload({
        payload: req.body as Record<string, unknown>
      });
      const updated = await updateTransaction({
        db,
        companyId,
        transactionId: req.params.id,
        payload
      });

      return res.json({ transaction: updated });
    } catch (error) {
      console.error("update-transaction error:", error);
      return sendError(res, error, "Unable to update transaction.");
    }
  });

  router.delete("/transactions/:id", async (req, res) => {
    try {
      const companyId = req.companyId ?? env.DEFAULT_COMPANY_ID;
      const role = getRequestedRole(req);
      if (role !== "admin") {
        return res.status(403).json({ error: "Admin role required for write operations." });
      }

      await deleteTransaction({ db, companyId, transactionId: req.params.id });
      return res.json({ ok: true });
    } catch (error) {
      console.error("delete-transaction error:", error);
      return sendError(res, error, "Unable to delete transaction.");
    }
  });

  router.get("/report/month", async (req, res) => {
    try {
      const companyId = req.companyId ?? env.DEFAULT_COMPANY_ID;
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
    } catch (error) {
      console.error("report-month error:", error);
      return sendError(res, error, "Unable to calculate report.");
    }
  });

  return router;
}
