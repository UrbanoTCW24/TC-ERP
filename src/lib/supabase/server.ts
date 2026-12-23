import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { appConfig } from "@/lib/app-config";

/**
 * Cliente service-role (singleton).
 * Scope RLS por request: `withResolvedReadClient` + DI en `container.ts`
 * leen ALS desde `server-request-scope.ts` (no importar ese módulo aquí —
 * este archivo aún entra en algunos Client Components legacy).
 */
let serviceRoleSingleton: SupabaseClient | null = null;

function createServiceRoleClient(): SupabaseClient {
  if (!appConfig.supabase.configured) {
    throw new Error("Supabase is not configured.");
  }
  const isolatedUrl = process.env.ISOLATED_SUPABASE_URL?.trim() ?? "";
  const explicitUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ?? "";
  const profile = process.env.NEXT_PUBLIC_TC_ERP_RUNTIME_PROFILE?.trim();
  const useIsolatedStack =
    profile === "isolated-qa" ||
    profile === "isolated-cac-qa" ||
    (isolatedUrl.startsWith("http://127.0.0.1:") &&
      explicitUrl.includes(".supabase.co") &&
      !explicitUrl.includes("127.0.0.1"));
  const serviceKey = useIsolatedStack
    ? process.env.ISOLATED_SUPABASE_SERVICE_ROLE_KEY?.trim() ||
      process.env.SUPABASE_SERVICE_ROLE_KEY ||
      appConfig.supabase.anonKey
    : process.env.SUPABASE_SERVICE_ROLE_KEY || appConfig.supabase.anonKey;
  return createClient(appConfig.supabase.url, serviceKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}

export function getSupabaseServerClient(): SupabaseClient {
  if (!serviceRoleSingleton) {
    serviceRoleSingleton = createServiceRoleClient();
  }
  return serviceRoleSingleton;
}
