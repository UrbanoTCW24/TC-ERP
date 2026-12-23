import type { CookieOptionsWithName } from '@supabase/ssr';
import { appConfig } from '@/lib/app-config';
import { resolveSupabaseAuthCookieBaseName } from '@/lib/supabase/authCookieNamespace';

export function getSupabaseSsrCookieOptions(): CookieOptionsWithName {
  const name = resolveSupabaseAuthCookieBaseName(appConfig.supabase.url);
  return {
    name,
    sameSite: 'lax',
    path: '/',
  };
}

export function isSupabaseAuthCookieName(cookieName: string, baseName?: string): boolean {
  const base = baseName ?? resolveSupabaseAuthCookieBaseName(appConfig.supabase.url);
  return cookieName === base || cookieName.startsWith(`${base}.`);
}