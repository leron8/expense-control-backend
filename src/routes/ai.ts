import { Router, Request, Response } from "express";
import { z } from "zod";
import { AIRegistry } from "../ai/registry";
import { requireOrg } from "../middleware/auth";

const ParseSchema = z.object({
  text: z.string().min(1, "Text is required.").max(1000),
});

export function createAIRouter(ai: AIRegistry) {
  const router = Router();

  // ── Parse text ─────────────────────────────────────────────────────
  router.post("/parse", requireOrg(), async (req: Request, res: Response) => {
    try {
      const { text } = ParseSchema.parse(req.body);
      const result = await ai.parse(text);
      return res.json(result);
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ error: error.issues[0]?.message ?? "Invalid input" });
      }
      console.error("AI parse error:", error);
      return res.status(500).json({ error: "Error processing text" });
    }
  });

  // ── List providers ────────────────────────────────────────────────
  router.get("/providers", (_req: Request, res: Response) => {
    res.json({ providers: ai.listProviders() });
  });

  // ── Get metrics ───────────────────────────────────────────────────
  router.get("/metrics", (_req: Request, res: Response) => {
    res.json(ai.getStats());
  });

  // ── Get recent metrics ────────────────────────────────────────────
  router.get("/metrics/recent", (_req: Request, res: Response) => {
    const metrics = ai.getMetrics() as any;
    const recent = typeof metrics.getRecent === "function" ? metrics.getRecent(20) : [];
    res.json({ recent });
  });

  return router;
}
