import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { appConfig } from "@/lib/app-config";
import { getSupabaseSsrCookieOptions } from "@/lib/supabase/ssrCookieOptions";

let browserClient: SupabaseClient | null = null;
let browserClientKey: string | null = null;

/**
 * Cliente Supabase de navegador (anon key) con sesión persistida en cookies
 * vía `@supabase/ssr`. Esto permite que el servidor (middleware, route handlers,
 * Server Components) lea la misma sesión desde las cookies de la request, en vez
 * de depender de un Bearer token leído de localStorage.
 */
export function getSupabaseBrowserClient() {
  if (!appConfig.supabase.configured) {
    return null;
  }

  const key = `${appConfig.supabase.url}:${appConfig.runtimeProfile}`;
  if (!browserClient || browserClientKey !== key) {
    browserClient = createBrowserClient(appConfig.supabase.url, appConfig.supabase.anonKey, {
      cookieOptions: getSupabaseSsrCookieOptions(),
      isSingleton: true,
    });
    browserClientKey = key;
  }

  return browserClient;
}
