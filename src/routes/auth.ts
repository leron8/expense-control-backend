import { Router, Request, Response } from "express";
import { SupabaseClient } from "@supabase/supabase-js";
import { getUserClient } from "../services/supabase";

export function createAuthRouter(
  supabase: SupabaseClient,
  appUrl: string,
  supabaseUrl: string,
  anonKey: string,
  serviceRoleKey?: string,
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

      const orgSlug = slug || name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

      // Crear organización usando service_role key si está disponible
      let adminDb = supabase;
      if (serviceRoleKey) {
        const { createClient } = await import("@supabase/supabase-js");
        const supabaseUrl = process.env.SUPABASE_URL;
        if (supabaseUrl) {
          adminDb = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false } });
        }
      }

      const { data: org, error: orgError } = await adminDb
        .from("organizations")
        .insert({ name: name.trim(), slug: orgSlug })
        .select("*")
        .single();

      if (orgError) {
        if (orgError.code === "23505") {
          return res.status(409).json({ error: "An organization with this slug already exists. Try a different name." });
        }
        throw orgError;
      }

      // Agregar usuario como owner
      const { error: memberError } = await adminDb
        .from("organization_members")
        .insert({
          organization_id: org.id,
          user_id: user.id,
          role: "owner",
          accepted_at: new Date().toISOString(),
        });

      if (memberError) throw memberError;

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
      const { data: memberships, error: memError } = await userDb
        .from("organization_members")
        .select("role, organizations!inner(id, name, slug, currency)")
        .eq("user_id", user.id);

      if (memError) throw memError;

      const organizations = (memberships ?? []).map((m: any) => ({
        id: m.organizations.id,
        name: m.organizations.name,
        slug: m.organizations.slug,
        currency: m.organizations.currency,
        role: m.role,
      }));

      return res.json({ user: { id: user.id, email: user.email }, organizations });
    } catch (error) {
      console.error("me error:", error);
      const message = error instanceof Error ? error.message : "Error fetching user";
      return res.status(500).json({ error: message });
    }
  });

  return router;
}
