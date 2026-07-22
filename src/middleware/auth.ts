import { Request, Response, NextFunction } from "express";
import { SupabaseClient } from "@supabase/supabase-js";

// Extiende el tipo Request de Express
declare global {
  namespace Express {
    interface Request {
      userId?: string;
      organizationId?: string;
      userRole?: "owner" | "admin" | "viewer";
    }
  }
}

/**
 * Middleware que valida el JWT de Supabase Auth y extrae user_id.
 * Requiere header: Authorization: Bearer <token>
 */
export function requireAuth(supabase: SupabaseClient) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const authHeader = req.headers.authorization;
    if (!authHeader?.startsWith("Bearer ")) {
      return res.status(401).json({ error: "Missing or invalid Authorization header. Use: Bearer <token>" });
    }

    const token = authHeader.slice(7);
    const { data, error } = await supabase.auth.getUser(token);

    if (error || !data.user) {
      return res.status(401).json({ error: "Invalid or expired token." });
    }

    req.userId = data.user.id;
    next();
  };
}

/**
 * Middleware que extrae organization_id del header x-org-id
 * y verifica que el usuario sea miembro de esa organización.
 * Debe usarse DESPUÉS de requireAuth.
 */
export function requireOrg(supabase: SupabaseClient) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const orgId = req.headers["x-org-id"] as string | undefined;
    if (!orgId) {
      return res.status(400).json({ error: "Missing x-org-id header." });
    }

    if (!req.userId) {
      return res.status(401).json({ error: "Authentication required." });
    }

    // Verificar membresía
    const { data, error } = await supabase
      .from("organization_members")
      .select("role")
      .eq("organization_id", orgId)
      .eq("user_id", req.userId)
      .maybeSingle();

    if (error) {
      console.error("Error verifying org membership:", error);
      return res.status(500).json({ error: "Error verifying organization access." });
    }

    if (!data) {
      return res.status(403).json({ error: "You are not a member of this organization." });
    }

    req.organizationId = orgId;
    req.userRole = data.role as "owner" | "admin" | "viewer";
    next();
  };
}

/**
 * Middleware que verifica que el rol del usuario sea admin u owner.
 * Debe usarse DESPUÉS de requireOrg.
 */
export function requireAdmin(_req: Request, res: Response, next: NextFunction) {
  if (_req.userRole !== "admin" && _req.userRole !== "owner") {
    return res.status(403).json({ error: "Admin or owner role required." });
  }
  next();
}