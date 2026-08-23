import { Router, Request, Response } from "express";
import { SupabaseClient } from "@supabase/supabase-js";
import { getUserClient } from "../services/supabase";

function buildOrganizationSlug(name: string, userId: string): string {
  const normalized = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  return normalized || `workspace-${userId.replace(/-/g, "").slice(0, 12)}`;
}

export function createAuthRouter(
  supabase: SupabaseClient,
  appUrl: string,
  supabaseUrl: string,
  anonKey: string,
) {
  const router = Router();

  // ── Magic Link Login ──────────────────────────────────────────────
  router.post("/magic-link", async (req: Request, res: Response) => {
    try {
      const { email } = req.body as { email?: string };
      if (!email || typeof email !== "string" || !email.includes("@")) {
        return res.status(400).json({ error: "A valid email is required." });
      }

      const { error } = await supabase.auth.signInWithOtp({
        email,
        options: {
          shouldCreateUser: true,
          emailRedirectTo: `${appUrl}/auth/callback`,
        },
      });

      if (error) throw error;
      return res.json({ ok: true, message: "Magic link sent to your email." });
    } catch (error) {
      console.error("magic link error:", error);
      const message = error instanceof Error ? error.message : "Error sending magic link";
      return res.status(500).json({ error: message });
    }
  });

  // ── Onboarding: crear organización + agregar miembro ──────────────
  // Requiere token de autenticación
  router.post("/onboarding", async (req: Request, res: Response) => {
    try {
      const authHeader = req.headers.authorization;
      if (!authHeader?.startsWith("Bearer ")) {
        return res.status(401).json({ error: "Missing Authorization header." });
      }

      const token = authHeader.slice(7);
      const { data: { user }, error: userError } = await supabase.auth.getUser(token);

      if (userError || !user) {
        return res.status(401).json({ error: "Invalid or expired token." });
      }

      const { name, slug } = req.body as { name?: string; slug?: string };
      if (!name || typeof name !== "string" || name.trim().length === 0) {
        return res.status(400).json({ error: "Organization name is required." });
      }

      const trimmedName = name.trim();
      const userDb = getUserClient(supabaseUrl, anonKey, token);
      const orgSlug = slug?.trim() || buildOrganizationSlug(trimmedName, user.id);

      const { data: orgId, error: orgError } = await userDb
        .rpc("create_organization_for_current_user", {
          org_name: trimmedName,
          org_slug: orgSlug,
        });

      if (orgError) {
        if (orgError.code === "23505") {
          return res.status(409).json({ error: "An organization with this slug already exists. Try a different name." });
        }
        throw orgError;
      }

      const { data: org, error: selectError } = await userDb
        .from("organizations")
        .select("*")
        .eq("id", orgId)
        .maybeSingle();

      if (selectError) throw selectError;

      if (!org) {
        return res.status(500).json({ error: "Organization created but could not be loaded." });
      }

      return res.status(201).json({ organization: org });
    } catch (error) {
      console.error("onboarding error:", error);
      const message = error instanceof Error ? error.message : "Error creating organization";
      return res.status(500).json({ error: message });
    }
  });

  // ── Get current user's organizations ──────────────────────────────
  router.get("/me", async (req: Request, res: Response) => {
    try {
      const authHeader = req.headers.authorization;
      if (!authHeader?.startsWith("Bearer ")) {
        return res.status(401).json({ error: "Missing Authorization header." });
      }

      const token = authHeader.slice(7);
      const { data: { user }, error: userError } = await supabase.auth.getUser(token);

      if (userError || !user) {
        return res.status(401).json({ error: "Invalid or expired token." });
      }

      const userDb = getUserClient(supabaseUrl, anonKey, token);
      const { error: ensureError } = await userDb.rpc("ensure_personal_organization_for_current_user");

      if (ensureError) throw ensureError;

      const { data: memberships, error: memError } = await userDb
        .from("organization_members")
        .select("role, organizations!inner(id, name, slug, currency, created_at)")
        .eq("user_id", user.id);

      if (memError) throw memError;

      const organizations = (memberships ?? [])
        .map((membership: any) => ({
          id: membership.organizations.id,
          name: membership.organizations.name,
          slug: membership.organizations.slug,
          currency: membership.organizations.currency,
          role: membership.role,
          createdAt: membership.organizations.created_at,
        }))
        .sort((left, right) => new Date(left.createdAt).getTime() - new Date(right.createdAt).getTime())
        .map(({ createdAt, ...organization }) => organization);

      if (organizations.length === 0) {
        return res.status(500).json({ error: "Could not load an active organization for this user." });
      }

      return res.json({ user: { id: user.id, email: user.email }, organizations });
    } catch (error) {
      console.error("me error:", error);
      const message = error instanceof Error ? error.message : "Error fetching user";
      return res.status(500).json({ error: message });
    }
  });

  return router;
}
