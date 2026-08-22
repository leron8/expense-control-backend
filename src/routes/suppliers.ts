import { Router, Request, Response } from "express";
import { z } from "zod";
import { requireOrg, requireAdmin } from "../middleware/auth";

const SupplierSchema = z.object({
  name: z.string().min(1).max(200),
  phone: z.string().nullable().optional(),
  email: z.string().email().nullable().optional().or(z.literal("")),
  notes: z.string().nullable().optional(),
});

export function createSuppliersRouter() {
  const router = Router();

  router.get("/", requireOrg(), async (req: Request, res: Response) => {
    try {
      const db = req.supabase!;
      const { data, error } = await db
        .from("suppliers")
        .select("*")
        .eq("organization_id", req.organizationId!)
        .eq("is_active", true)
        .is("deleted_at", null)
        .order("name");

      if (error) throw error;
      return res.json({ suppliers: data ?? [] });
    } catch (error) {
      console.error("list suppliers error:", error);
      return res.status(500).json({ error: "Error listing suppliers" });
    }
  });

  router.post("/", requireOrg(), requireAdmin, async (req: Request, res: Response) => {
    try {
      const db = req.supabase!;
      const parsed = SupplierSchema.parse(req.body);
      const { data, error } = await db
        .from("suppliers")
        .insert({ ...parsed, organization_id: req.organizationId! })
        .select("*")
        .single();

      if (error) throw error;
      return res.status(201).json({ supplier: data });
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ error: error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") });
      }
      console.error("create supplier error:", error);
      return res.status(500).json({ error: "Error creating supplier" });
    }
  });

  router.put("/:id", requireOrg(), requireAdmin, async (req: Request, res: Response) => {
    try {
      const db = req.supabase!;
      const parsed = SupplierSchema.partial().parse(req.body);
      if (Object.keys(parsed).length === 0) {
        return res.status(400).json({ error: "No fields to update." });
      }
      const { data, error } = await db
        .from("suppliers")
        .update(parsed)
        .eq("id", req.params.id)
        .eq("organization_id", req.organizationId!)
        .select("*")
        .single();

      if (error) throw error;
      return res.json({ supplier: data });
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ error: error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") });
      }
      console.error("update supplier error:", error);
      return res.status(500).json({ error: "Error updating supplier" });
    }
  });

  router.delete("/:id", requireOrg(), requireAdmin, async (req: Request, res: Response) => {
    try {
      const db = req.supabase!;
      const { error } = await db
        .from("suppliers")
        .update({ deleted_at: new Date().toISOString(), is_active: false })
        .eq("id", req.params.id)
        .eq("organization_id", req.organizationId!);

      if (error) throw error;
      return res.json({ ok: true });
    } catch (error) {
      console.error("delete supplier error:", error);
      return res.status(500).json({ error: "Error deleting supplier" });
    }
  });

  return router;
}
