import type { SupabaseClient } from '@supabase/supabase-js';
import { broadcastAuthTabMessage } from '@/lib/auth/authTabSync';
import { clearErpSessionId } from '@/lib/session/erpSessionStorage';

/** Evita tormentas de refreshSession tras fallo definitivo de Auth. */
export const AUTH_RECOVERY_HALT_KEY = 'tcerp_auth_recovery_halted';

/** Evita múltiples `location.assign` en paralelo (pestañas / apiFetch). */
const LOGIN_REDIRECT_GUARD_KEY = 'tcerp_auth_login_redirect_at';

const LOGIN_REDIRECT_DEBOUNCE_MS = 2_000;

/** Alineado con middleware `definitive` (SSR cookies). */
export function isDefinitiveRefreshAuthError(message: string | undefined | null): boolean {
  const msg = (message || '').toLowerCase();
  return (
    msg.includes('session not found') ||
    msg.includes('session missing') ||
    msg.includes('refresh_token_not_found') ||
    msg.includes('refresh token not found') ||
    msg.includes('invalid_refresh_token') ||
    msg.includes('invalid refresh token') ||
    msg.includes('jwt failed verification') ||
    msg.includes('user from sub claim in jwt does not exist')
  );
}

function sessionStorageSafe(): Storage | undefined {
  try {
    return globalThis.sessionStorage;
  } catch {
    return undefined;
  }
}

export function isAuthRecoveryHalted(): boolean {
  return sessionStorageSafe()?.getItem(AUTH_RECOVERY_HALT_KEY) === '1';
}

export function markAuthRecoveryHalted(): void {
  try {
    sessionStorageSafe()?.setItem(AUTH_RECOVERY_HALT_KEY, '1');
  } catch {
    /* ignore */
  }
}

export function clearAuthRecoveryHalt(): void {
  try {
    sessionStorageSafe()?.removeItem(AUTH_RECOVERY_HALT_KEY);
  } catch {
    /* ignore */
  }
}

/**
 * Limpia solo la sesión local del navegador (scope local).
 * No revoca refresh tokens en otros dispositivos.
 */
export async function recoverFromDefinitiveAuthFailure(
  supabase: SupabaseClient,
): Promise<void> {
  markAuthRecoveryHalted();
  try {
    clearErpSessionId();
    globalThis.localStorage?.removeItem('tcerp_dev_session');
  } catch {
    /* ignore */
  }
  try {
    await supabase.auth.signOut({ scope: 'local' });
  } catch {
    /* cookies ya borradas por middleware u otro tab */
  }
  broadcastAuthTabMessage({ type: 'RECOVERY_HALT', at: Date.now() });
}

export function redirectToLoginAfterAuthFailure(): void {
  if (typeof globalThis.location?.assign !== 'function') return;
  const now = Date.now();
  try {
    const storage = sessionStorageSafe();
    const last = Number(storage?.getItem(LOGIN_REDIRECT_GUARD_KEY) || '0');
    if (last && now - last < LOGIN_REDIRECT_DEBOUNCE_MS) return;
    storage?.setItem(LOGIN_REDIRECT_GUARD_KEY, String(now));
    clearErpSessionId();
  } catch {
    /* ignore */
  }
  globalThis.location.assign('/');
}