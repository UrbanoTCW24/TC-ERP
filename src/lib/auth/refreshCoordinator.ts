import { getSupabaseBrowserClient } from '@/lib/supabase/client';
import {
  broadcastAuthTabMessage,
  isPeerRefreshInFlight,
  subscribeAuthTabMessages,
} from '@/lib/auth/authTabSync';
import {
  isAuthRecoveryHalted,
  isDefinitiveRefreshAuthError,
  markAuthRecoveryHalted,
  recoverFromDefinitiveAuthFailure,
  redirectToLoginAfterAuthFailure,
} from '@/lib/auth/sessionRecovery';

let refreshInFlight: Promise<string | null> | null = null;
let peerRefreshStartedAt: number | null = null;
let tabSyncInstalled = false;

function ensureTabSync(): void {
  if (tabSyncInstalled || typeof window === 'undefined') return;
  tabSyncInstalled = true;
  subscribeAuthTabMessages((msg) => {
    if (msg.type === 'RECOVERY_HALT') {
      markAuthRecoveryHalted();
      redirectToLoginAfterAuthFailure();
      return;
    }
    if (msg.type === 'REFRESH_IN_FLIGHT') {
      peerRefreshStartedAt = msg.at;
      return;
    }
    if (msg.type === 'REFRESH_SETTLED') {
      peerRefreshStartedAt = null;
    }
  });
}

/**
 * Un único refresh manual coordinado (pestañas + apiFetch).
 * Respeta auto-refresh del SDK: no llamar en caliente si hay access token vigente.
 */
export async function coordinatedRefreshAccessToken(
  reason: 'missing_bearer' | 'http_401',
): Promise<string | null> {
  ensureTabSync();
  if (isAuthRecoveryHalted()) return null;
  if (refreshInFlight) return refreshInFlight;

  if (isPeerRefreshInFlight(peerRefreshStartedAt)) {
    await new Promise((r) => setTimeout(r, 350));
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return null;
    const { data } = await supabase.auth.getSession();
    return data.session?.access_token ?? null;
  }

  refreshInFlight = (async () => {
    const startedAt = Date.now();
    broadcastAuthTabMessage({ type: 'REFRESH_IN_FLIGHT', at: startedAt });
    try {
      const supabase = getSupabaseBrowserClient();
      if (!supabase) return null;

      const { data: sessionData } = await supabase.auth.getSession();
      const existing = sessionData.session?.access_token;
      if (existing && reason === 'missing_bearer') {
        return existing;
      }

      const { data, error } = await supabase.auth.refreshSession();
      if (error) {
        if (isDefinitiveRefreshAuthError(error.message)) {
          await recoverFromDefinitiveAuthFailure(supabase);
          broadcastAuthTabMessage({ type: 'RECOVERY_HALT', at: Date.now() });
          redirectToLoginAfterAuthFailure();
        } else {
          console.warn('[auth] refreshSession:', error.message);
        }
        broadcastAuthTabMessage({ type: 'REFRESH_SETTLED', at: Date.now(), ok: false });
        return null;
      }
      broadcastAuthTabMessage({ type: 'REFRESH_SETTLED', at: Date.now(), ok: true });
      return data.session?.access_token ?? null;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (isDefinitiveRefreshAuthError(message)) {
        const supabase = getSupabaseBrowserClient();
        if (supabase) await recoverFromDefinitiveAuthFailure(supabase);
        broadcastAuthTabMessage({ type: 'RECOVERY_HALT', at: Date.now() });
        redirectToLoginAfterAuthFailure();
      } else {
        console.warn('[auth] refreshSession failed', err);
      }
      broadcastAuthTabMessage({ type: 'REFRESH_SETTLED', at: Date.now(), ok: false });
      return null;
    } finally {
      refreshInFlight = null;
      peerRefreshStartedAt = null;
    }
  })();

  return refreshInFlight;
}