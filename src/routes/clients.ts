import { Router, Request, Response } from "express";
import { z } from "zod";
import { requireOrg, requireAdmin } from "../middleware/auth";

const ClientSchema = z.object({
  name: z.string().min(1).max(200),
  phone: z.string().nullable().optional(),
  email: z.string().email().nullable().optional().or(z.literal("")),
  notes: z.string().nullable().optional(),
});

export function createClientsRouter() {
  const router = Router();

  router.get("/", requireOrg(), async (req: Request, res: Response) => {
    try {
      const db = req.supabase!;
      const { data, error } = await db
        .from("clients")
        .select("*")
        .eq("organization_id", req.organizationId!)
        .eq("is_active", true)
        .is("deleted_at", null)
        .order("name");

      if (error) throw error;
      return res.json({ clients: data ?? [] });
    } catch (error) {
      console.error("list clients error:", error);
      return res.status(500).json({ error: "Error listing clients" });
    }
  });

  router.post("/", requireOrg(), requireAdmin, async (req: Request, res: Response) => {
    try {
      const db = req.supabase!;
      const parsed = ClientSchema.parse(req.body);
      const { data, error } = await db
        .from("clients")
        .insert({ ...parsed, organization_id: req.organizationId! })
        .select("*")
        .single();

      if (error) throw error;
      return res.status(201).json({ client: data });
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ error: error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") });
      }
      console.error("create client error:", error);
      return res.status(500).json({ error: "Error creating client" });
    }
  });

  router.put("/:id", requireOrg(), requireAdmin, async (req: Request, res: Response) => {
    try {
      const db = req.supabase!;
      const parsed = ClientSchema.partial().parse(req.body);
      if (Object.keys(parsed).length === 0) {
        return res.status(400).json({ error: "No fields to update." });
      }
      const { data, error } = await db
        .from("clients")
        .update(parsed)
        .eq("id", req.params.id)
        .eq("organization_id", req.organizationId!)
        .select("*")
        .single();

      if (error) throw error;
      return res.json({ client: data });
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ error: error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") });
      }
      console.error("update client error:", error);
      return res.status(500).json({ error: "Error updating client" });
    }
  });

  router.delete("/:id", requireOrg(), requireAdmin, async (req: Request, res: Response) => {
    try {
      const db = req.supabase!;
      const { error } = await db
        .from("clients")
        .update({ deleted_at: new Date().toISOString(), is_active: false })
        .eq("id", req.params.id)
        .eq("organization_id", req.organizationId!);

      if (error) throw error;
      return res.json({ ok: true });
    } catch (error) {
      console.error("delete client error:", error);
      return res.status(500).json({ error: "Error deleting client" });
    }
  });

  return router;
}
