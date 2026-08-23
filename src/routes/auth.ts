import { Router, Request, Response } from "express";
import { SupabaseClient } from "@supabase/supabase-js";
import { getUserClient } from "../services/supabase";

const PASSWORD_MIN_LENGTH = 8;

function buildOrganizationSlug(name: string, userId: string): string {
  const normalized = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  return normalized || `workspace-${userId.replace(/-/g, "").slice(0, 12)}`;
}

function isValidEmail(value: unknown): value is string {
  return typeof value === "string" && value.includes("@");
}

function getPasswordValidationError(password: unknown): string | null {
  if (typeof password !== "string" || password.trim().length === 0) {
    return "Password is required.";
  }

  if (password.length < PASSWORD_MIN_LENGTH) {
    return `Password must be at least ${PASSWORD_MIN_LENGTH} characters long.`;
  }

  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    return "Password must include at least one letter and one number.";
  }

  return null;
}

function getAuthErrorCode(error: unknown): string | null {
  if (typeof error === "object" && error && "code" in error && typeof error.code === "string") {
    return error.code;
  }
  return null;
}

function getAuthErrorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

function isInvalidCredentialsError(error: unknown): boolean {
  return getAuthErrorCode(error) === "invalid_credentials"
    || (error instanceof Error && error.message === "Invalid login credentials");
}

function isEmailNotConfirmedError(error: unknown): boolean {
  return getAuthErrorCode(error) === "email_not_confirmed"
    || (error instanceof Error && error.message === "Email not confirmed");
}

function isUserAlreadyRegisteredError(error: unknown): boolean {
  return getAuthErrorCode(error) === "user_already_exists"
    || (error instanceof Error && error.message === "User already registered");
}

export function createAuthRouter(
  supabase: SupabaseClient,
  adminSupabase: SupabaseClient | null,
  appUrl: string,
  supabaseUrl: string,
  anonKey: string,
) {
  const router = Router();

  // ── Password Login ───────────────────────────────────────────────
  router.post("/login", async (req: Request, res: Response) => {
    try {
      const { email, password } = req.body as { email?: string; password?: string };
      if (!isValidEmail(email)) {
        return res.status(400).json({ error: "A valid email is required.", code: "invalid_email" });
      }

      if (typeof password !== "string" || password.length === 0) {
        return res.status(400).json({ error: "Password is required.", code: "invalid_password" });
      }

      const { data, error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) throw error;

      if (!data.user || !data.session?.access_token) {
        return res.status(500).json({ error: "Authentication succeeded without a session.", code: "session_missing" });
      }

      return res.json({
        user: { id: data.user.id, email: data.user.email ?? email },
        accessToken: data.session.access_token,
        requiresEmailConfirmation: false,
        message: "Signed in successfully.",
      });
    } catch (error) {
      if (isEmailNotConfirmedError(error)) {
        return res.status(403).json({
          error: "Email not confirmed.",
          code: "email_not_confirmed",
        });
      }

      if (isInvalidCredentialsError(error)) {
        return res.status(401).json({
          error: "Invalid email or password.",
          code: "invalid_credentials",
        });
      }

      console.error("password login error:", error);
      return res.status(500).json({
        error: getAuthErrorMessage(error, "Authentication failed."),
        code: "auth_failed",
      });
    }
  });

  // ── Password Registration ────────────────────────────────────────
  router.post("/register", async (req: Request, res: Response) => {
    try {
      const { email, password } = req.body as { email?: string; password?: string };
      if (!isValidEmail(email)) {
        return res.status(400).json({ error: "A valid email is required.", code: "invalid_email" });
      }

      if (typeof password !== "string") {
        return res.status(400).json({ error: "Password is required.", code: "invalid_password" });
      }

      const passwordError = getPasswordValidationError(password);
      if (passwordError) {
        return res.status(400).json({ error: passwordError, code: "invalid_password" });
      }

      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          emailRedirectTo: `${appUrl}/auth/callback`,
        },
      });

      if (error) throw error;

      return res.status(201).json({
        user: { id: data.user?.id ?? null, email: data.user?.email ?? email },
        accessToken: data.session?.access_token ?? null,
        requiresEmailConfirmation: !data.session?.access_token,
        message: data.session?.access_token
          ? "Account created successfully."
          : "Check your email to confirm your account.",
      });
    } catch (error) {
      if (isUserAlreadyRegisteredError(error)) {
        return res.status(409).json({
          error: "An account with this email already exists.",
          code: "user_already_exists",
        });
      }

      console.error("password registration error:", error);
      return res.status(500).json({
        error: getAuthErrorMessage(error, "Registration failed."),
        code: "registration_failed",
      });
    }
  });

  // ── Password Recovery ────────────────────────────────────────────
  router.post("/forgot-password", async (req: Request, res: Response) => {
    try {
      const { email } = req.body as { email?: string };
      if (!isValidEmail(email)) {
        return res.status(400).json({ error: "A valid email is required.", code: "invalid_email" });
      }

      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: `${appUrl}/auth/reset-password`,
      });

      if (error) throw error;

      return res.json({
        ok: true,
        message: "If an account exists for this email, we sent password reset instructions.",
      });
    } catch (error) {
      console.error("password recovery error:", error);
      return res.status(500).json({
        error: getAuthErrorMessage(error, "Error sending password reset instructions."),
        code: "password_reset_failed",
      });
    }
  });

  // ── Password Update (recovery or signed-in session) ──────────────
  router.post("/update-password", async (req: Request, res: Response) => {
    try {
      const authHeader = req.headers.authorization;
      if (!authHeader?.startsWith("Bearer ")) {
        return res.status(401).json({ error: "Missing Authorization header.", code: "missing_auth_header" });
      }

      const passwordError = getPasswordValidationError((req.body as { password?: string }).password);
      if (passwordError) {
        return res.status(400).json({ error: passwordError, code: "invalid_password" });
      }

      const token = authHeader.slice(7);
      const { data: { user }, error: userError } = await supabase.auth.getUser(token);

      if (userError || !user) {
        return res.status(401).json({ error: "Invalid or expired token.", code: "invalid_token" });
      }

      if (!adminSupabase) {
        return res.status(500).json({
          error: "Password updates require SUPABASE_SERVICE_ROLE_KEY on the backend.",
          code: "password_update_unavailable",
        });
      }

      const { error: updateError } = await adminSupabase.auth.admin.updateUserById(user.id, {
        password: (req.body as { password: string }).password,
      });

      if (updateError) throw updateError;

      return res.json({ ok: true, message: "Password updated successfully." });
    } catch (error) {
      console.error("password update error:", error);
      return res.status(500).json({
        error: getAuthErrorMessage(error, "Error updating password."),
        code: "password_update_failed",
      });
    }
  });

  // ── Magic Link Login ──────────────────────────────────────────────
  // Legacy route kept in place for an easy rollback to Magic Links.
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
