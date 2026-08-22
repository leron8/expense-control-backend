import { Router, Request, Response } from "express";
import { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { requireOrg, requireAdmin } from "../middleware/auth";

const TxCreateSchema = z.object({
  account_id: z.string().uuid().nullable().optional(),
  client_id: z.string().uuid().nullable().optional(),
  supplier_id: z.string().uuid().nullable().optional(),
  category_id: z.string().uuid().nullable().optional(),
  transaction_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD.").optional(),
  direction: z.enum(["in", "out"]),
  kind: z.enum([
    "client_income", "cash_income", "expense", "supplier_payment",
    "fuel_expense", "payroll_payment", "bank_fee", "tax_payment",
    "internal_transfer", "adjustment"
  ]),
  amount: z.coerce.number().positive(),
  currency: z.string().trim().toUpperCase().min(1).max(12).optional().default("MXN"),
  payment_method: z.enum(["cash", "bank_transfer", "card", "cheque", "other"]).optional().default("cash"),
  description: z.string().nullable().optional(),
  notes: z.string().nullable().optional(),
}).strip();

const TxUpdateSchema = TxCreateSchema.partial();

const referenceTables = {
  account_id: "accounts",
  client_id: "clients",
  supplier_id: "suppliers",
  category_id: "categories",
} as const;

class InvalidTransactionReferenceError extends Error {}

async function validateOrganizationReferences(
  db: SupabaseClient,
  organizationId: string,
  payload: Partial<Record<keyof typeof referenceTables, string | null | undefined>>,
): Promise<void> {
  await Promise.all(Object.entries(referenceTables).map(async ([field, table]) => {
    const id = payload[field as keyof typeof referenceTables];
    if (!id) return;

    const { data, error } = await db
      .from(table)
      .select("id")
      .eq("id", id)
      .eq("organization_id", organizationId)
      .is("deleted_at", null)
      .maybeSingle();

    if (error) throw error;
    if (!data) throw new InvalidTransactionReferenceError(`${field} does not belong to this organization.`);
  }));
}

export function createTransactionsRouter() {
  const router = Router();

  // ── List ──────────────────────────────────────────────────────────
  router.get("/", requireOrg(), async (req: Request, res: Response) => {
    try {
      const db = req.supabase!;
      const orgId = req.organizationId!;
      const limit = Math.min(Math.max(Number(req.query.limit ?? 50), 1), 200);
      const direction = req.query.direction as string | undefined;
      const kind = req.query.kind as string | undefined;

      let query = db
        .from("transactions")
        .select(`
          *,
          accounts!account_id(name),
          clients!client_id(name),
          suppliers!supplier_id(name),
          categories!category_id(name)
        `)
        .eq("organization_id", orgId)
        .is("deleted_at", null)
        .order("transaction_date", { ascending: false })
        .order("created_at", { ascending: false })
        .limit(limit);

      if (direction === "in" || direction === "out") {
        query = query.eq("direction", direction);
      }
      if (kind) {
        query = query.eq("kind", kind);
      }

      const { data, error } = await query;
      if (error) throw error;

      const transactions = (data ?? []).map((row: any) => ({
        id: row.id,
        organization_id: row.organization_id,
        account_id: row.account_id,
        account_name: row.accounts?.name ?? null,
        client_id: row.client_id,
        client_name: row.clients?.name ?? null,
        supplier_id: row.supplier_id,
        supplier_name: row.suppliers?.name ?? null,
        category_id: row.category_id,
        category_name: row.categories?.name ?? null,
        transaction_date: row.transaction_date,
        direction: row.direction,
        kind: row.kind,
        amount: Number(row.amount),
        currency: row.currency,
        payment_method: row.payment_method,
        status: row.status,
        description: row.description,
        notes: row.notes,
        created_at: row.created_at,
      }));

      return res.json({ transactions });
    } catch (error) {
      console.error("list transactions error:", error);
      const message = error instanceof Error ? error.message : "Error listing transactions";
      return res.status(500).json({ error: message });
    }
  });

  // ── Get single ────────────────────────────────────────────────────
  router.get("/:id", requireOrg(), async (req: Request, res: Response) => {
    try {
      const db = req.supabase!;
      const { data, error } = await db
        .from("transactions")
        .select(`
          *,
          accounts!account_id(name),
          clients!client_id(name),
          suppliers!supplier_id(name),
          categories!category_id(name)
        `)
        .eq("id", req.params.id)
        .eq("organization_id", req.organizationId!)
        .is("deleted_at", null)
        .single();

      if (error) {
        if (error.code === "PGRST116") {
          return res.status(404).json({ error: "Transaction not found." });
        }
        throw error;
      }

      const row = data as any;
      return res.json({
        transaction: {
          id: row.id,
          organization_id: row.organization_id,
          account_id: row.account_id,
          account_name: row.accounts?.name ?? null,
          client_id: row.client_id,
          client_name: row.clients?.name ?? null,
          supplier_id: row.supplier_id,
          supplier_name: row.suppliers?.name ?? null,
          category_id: row.category_id,
          category_name: row.categories?.name ?? null,
          transaction_date: row.transaction_date,
          direction: row.direction,
          kind: row.kind,
          amount: Number(row.amount),
          currency: row.currency,
          payment_method: row.payment_method,
          status: row.status,
          description: row.description,
          notes: row.notes,
          created_at: row.created_at,
        },
      });
    } catch (error) {
      console.error("get transaction error:", error);
      const message = error instanceof Error ? error.message : "Error getting transaction";
      return res.status(500).json({ error: message });
    }
  });

  // ── Create ────────────────────────────────────────────────────────
  router.post("/", requireOrg(), requireAdmin, async (req: Request, res: Response) => {
    try {
      const db = req.supabase!;
      const parsed = TxCreateSchema.parse(req.body);
      const payload = {
        ...parsed,
        organization_id: req.organizationId!,
        transaction_date: parsed.transaction_date ?? new Date().toISOString().slice(0, 10),
      };

      await validateOrganizationReferences(db, req.organizationId!, payload);

      const { data, error } = await db
        .from("transactions")
        .insert(payload)
        .select("*")
        .single();

      if (error) throw error;
      return res.status(201).json({ transaction: data });
    } catch (error) {
      if (error instanceof z.ZodError) {
        const message = error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
        return res.status(400).json({ error: message });
      }
      if (error instanceof InvalidTransactionReferenceError) {
        return res.status(400).json({ error: error.message });
      }
      console.error("create transaction error:", error);
      const message = error instanceof Error ? error.message : "Error creating transaction";
      return res.status(500).json({ error: message });
    }
  });

  // ── Update ────────────────────────────────────────────────────────
  router.put("/:id", requireOrg(), requireAdmin, async (req: Request, res: Response) => {
    try {
      const db = req.supabase!;
      const parsed = TxUpdateSchema.parse(req.body);
      const cleanPayload = Object.fromEntries(
        Object.entries(parsed).filter(([, v]) => v !== undefined)
      );

      if (Object.keys(cleanPayload).length === 0) {
        return res.status(400).json({ error: "No fields to update." });
      }

      await validateOrganizationReferences(db, req.organizationId!, cleanPayload);

      const { data, error } = await db
        .from("transactions")
        .update(cleanPayload)
        .eq("id", req.params.id)
        .eq("organization_id", req.organizationId!)
        .select("*")
        .single();

      if (error) {
        if (error.code === "PGRST116") {
          return res.status(404).json({ error: "Transaction not found." });
        }
        throw error;
      }

      return res.json({ transaction: data });
    } catch (error) {
      if (error instanceof z.ZodError) {
        const message = error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
        return res.status(400).json({ error: message });
      }
      if (error instanceof InvalidTransactionReferenceError) {
        return res.status(400).json({ error: error.message });
      }
      console.error("update transaction error:", error);
      const message = error instanceof Error ? error.message : "Error updating transaction";
      return res.status(500).json({ error: message });
    }
  });

  // ── Delete (soft) ─────────────────────────────────────────────────
  router.delete("/:id", requireOrg(), requireAdmin, async (req: Request, res: Response) => {
    try {
      const db = req.supabase!;
      const { error } = await db
        .from("transactions")
        .update({ deleted_at: new Date().toISOString() })
        .eq("id", req.params.id)
        .eq("organization_id", req.organizationId!);

      if (error) throw error;
      return res.json({ ok: true });
    } catch (error) {
      console.error("delete transaction error:", error);
      const message = error instanceof Error ? error.message : "Error deleting transaction";
      return res.status(500).json({ error: message });
    }
  });

  return router;
}
