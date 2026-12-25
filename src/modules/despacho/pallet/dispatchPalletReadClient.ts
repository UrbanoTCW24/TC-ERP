import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { appConfig } from '@/lib/app-config';
import type { ApiAuthResult } from '@/shared/infrastructure/http/requireApiUser';
import { getSupabaseServerClient } from '@/lib/supabase/server';
import { useRlsReads } from '@/shared/feature-flags/rlsReads';

export const DISPATCH_PALLET_RLS_IDENTITY_REQUIRED = 'DISPATCH_PALLET_RLS_IDENTITY_REQUIRED';

/**
 * Lecturas Tarimas: JWT del usuario (cookies o Bearer). Sin service_role si hay Bearer válido.
 */
export function resolveDispatchPalletReadClient(auth: ApiAuthResult): {
  client: SupabaseClient;
  mode: 'rls_cookie' | 'rls_bearer' | 'service_role';
} {
  if (auth.supabase) {
    return { client: auth.supabase, mode: 'rls_cookie' };
  }
  if (auth.token && appConfig.supabase.configured) {
    const client = createClient(appConfig.supabase.url, appConfig.supabase.anonKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: { headers: { Authorization: `Bearer ${auth.token}` } },
    });
    return { client, mode: 'rls_bearer' };
  }
  if (useRlsReads()) {
    throw new Error(DISPATCH_PALLET_RLS_IDENTITY_REQUIRED);
  }
  return { client: getSupabaseServerClient(), mode: 'service_role' };
}

export function dispatchPalletReadSupabase(auth: ApiAuthResult): SupabaseClient {
  return resolveDispatchPalletReadClient(auth).client;
}