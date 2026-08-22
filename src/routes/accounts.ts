import { Router, Request, Response } from "express";
import { z } from "zod";
import { requireOrg, requireAdmin } from "../middleware/auth";

const AccountSchema = z.object({
  name: z.string().min(1).max(200),
  account_type: z.enum(["bank", "cash", "credit_card", "other"]),
  currency: z.string().trim().toUpperCase().min(1).max(12).default("MXN"),
  opening_balance: z.coerce.number().default(0),
});

export function createAccountsRouter() {
  const router = Router();

  router.get("/", requireOrg(), async (req: Request, res: Response) => {
    try {
      const db = req.supabase!;
      const { data, error } = await db
        .from("accounts")
        .select("*")
        .eq("organization_id", req.organizationId!)
        .eq("is_active", true)
        .is("deleted_at", null)
        .order("name");

      if (error) throw error;
      return res.json({ accounts: data ?? [] });
    } catch (error) {
      console.error("list accounts error:", error);
      return res.status(500).json({ error: "Error listing accounts" });
    }
  });

  router.post("/", requireOrg(), requireAdmin, async (req: Request, res: Response) => {
    try {
      const db = req.supabase!;
      const parsed = AccountSchema.parse(req.body);
      const { data, error } = await db
        .from("accounts")
        .insert({ ...parsed, organization_id: req.organizationId! })
        .select("*")
        .single();

      if (error) throw error;
      return res.status(201).json({ account: data });
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ error: error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") });
      }
      console.error("create account error:", error);
      return res.status(500).json({ error: "Error creating account" });
    }
  });

  router.put("/:id", requireOrg(), requireAdmin, async (req: Request, res: Response) => {
    try {
      const db = req.supabase!;
      const parsed = AccountSchema.partial().parse(req.body);
      if (Object.keys(parsed).length === 0) {
        return res.status(400).json({ error: "No fields to update." });
      }
      const { data, error } = await db
        .from("accounts")
        .update(parsed)
        .eq("id", req.params.id)
        .eq("organization_id", req.organizationId!)
        .select("*")
        .single();

      if (error) throw error;
      return res.json({ account: data });
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ error: error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") });
      }
      console.error("update account error:", error);
      return res.status(500).json({ error: "Error updating account" });
    }
  });

  router.delete("/:id", requireOrg(), requireAdmin, async (req: Request, res: Response) => {
    try {
      const db = req.supabase!;
      const { error } = await db
        .from("accounts")
        .update({ deleted_at: new Date().toISOString(), is_active: false })
        .eq("id", req.params.id)
        .eq("organization_id", req.organizationId!);

      if (error) throw error;
      return res.json({ ok: true });
    } catch (error) {
      console.error("delete account error:", error);
      return res.status(500).json({ error: "Error deleting account" });
    }
  });

  return router;
}
