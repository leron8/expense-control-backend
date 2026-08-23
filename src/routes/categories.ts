import { Router, Request, Response } from "express";
import { z } from "zod";
import { requireOrg, requireAdmin } from "../middleware/auth";

const CategorySchema = z.object({
  name: z.string().trim().min(1).max(200),
  direction: z.enum(["in", "out"]).default("out"),
});

type PersistError = {
  code?: string;
};

function getCategoryPersistErrorMessage(error: unknown) {
  const candidate = error as PersistError;
  if (candidate?.code === "23505") {
    return "Ya existe una categoría con ese nombre para este tipo de movimiento.";
  }

  return "Error al guardar la categoría.";
}

export function createCategoriesRouter() {
  const router = Router();

  router.get("/", requireOrg(), async (req: Request, res: Response) => {
    try {
      const db = req.supabase!;
      const direction = req.query.direction as string | undefined;
      let query = db
        .from("categories")
        .select("*")
        .eq("organization_id", req.organizationId!)
        .eq("is_active", true)
        .is("deleted_at", null)
        .order("name");

      if (direction === "in" || direction === "out") {
        query = query.eq("direction", direction);
      }

      const { data, error } = await query;
      if (error) throw error;
      return res.json({ categories: data ?? [] });
    } catch (error) {
      console.error("list categories error:", error);
      return res.status(500).json({ error: "Error listing categories" });
    }
  });

  router.post("/", requireOrg(), requireAdmin, async (req: Request, res: Response) => {
    try {
      const db = req.supabase!;
      const parsed = CategorySchema.parse(req.body);
      const { data, error } = await db
        .from("categories")
        .insert({ ...parsed, organization_id: req.organizationId! })
        .select("*")
        .single();

      if (error) throw error;
      return res.status(201).json({ category: data });
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ error: error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") });
      }
      console.error("create category error:", error);
      const status = (error as PersistError)?.code === "23505" ? 409 : 500;
      return res.status(status).json({ error: getCategoryPersistErrorMessage(error) });
    }
  });

  router.put("/:id", requireOrg(), requireAdmin, async (req: Request, res: Response) => {
    try {
      const db = req.supabase!;
      const parsed = CategorySchema.partial().parse(req.body);
      if (Object.keys(parsed).length === 0) {
        return res.status(400).json({ error: "No fields to update." });
      }
      const { data, error } = await db
        .from("categories")
        .update(parsed)
        .eq("id", req.params.id)
        .eq("organization_id", req.organizationId!)
        .is("deleted_at", null)
        .select("*")
        .single();

      if (error) throw error;
      return res.json({ category: data });
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ error: error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") });
      }
      console.error("update category error:", error);
      const status = (error as PersistError)?.code === "23505" ? 409 : 500;
      return res.status(status).json({ error: getCategoryPersistErrorMessage(error) });
    }
  });

  router.delete("/:id", requireOrg(), requireAdmin, async (req: Request, res: Response) => {
    try {
      const db = req.supabase!;
      const { error } = await db
        .from("categories")
        .delete()
        .eq("id", req.params.id)
        .eq("organization_id", req.organizationId!)
        .is("deleted_at", null);

      if (error) throw error;
      return res.json({ ok: true });
    } catch (error) {
      console.error("delete category error:", error);
      return res.status(500).json({ error: "Error deleting category" });
    }
  });

  return router;
}
