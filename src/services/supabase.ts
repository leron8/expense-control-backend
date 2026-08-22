import { createClient, SupabaseClient } from "@supabase/supabase-js";

// ── Client factory ────────────────────────────────────────────────────

let _anonClient: SupabaseClient | null = null;
let _adminClient: SupabaseClient | null = null;

export function getAnonClient(url: string, anonKey: string): SupabaseClient {
  if (!_anonClient) {
    _anonClient = createClient(url, anonKey, {
      auth: {
        autoRefreshToken: true,
        persistSession: false,
      },
    });
  }
  return _anonClient;
}

/**
 * Creates an isolated client for one request so PostgREST receives the
 * caller's JWT and evaluates row-level security against that user.
 */
export function getUserClient(url: string, anonKey: string, accessToken: string): SupabaseClient {
  return createClient(url, anonKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
    global: {
      headers: { Authorization: `Bearer ${accessToken}` },
    },
  });
}

export function getAdminClient(url: string, serviceRoleKey: string): SupabaseClient {
  if (!_adminClient) {
    _adminClient = createClient(url, serviceRoleKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    });
  }
  return _adminClient;
}
