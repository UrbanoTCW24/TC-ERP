import { getSupabaseBrowserClient } from '@/lib/supabase/client';
import {
  isAuthRecoveryHalted,
  redirectToLoginAfterAuthFailure,
} from '@/lib/auth/sessionRecovery';
import { coordinatedRefreshAccessToken } from '@/lib/auth/refreshCoordinator';
import { clearErpSessionId } from '@/lib/session/erpSessionStorage';

function isWriteMethod(method: string | undefined): boolean {
  const m = (method || 'GET').toUpperCase();
  return m === 'POST' || m === 'PUT' || m === 'PATCH' || m === 'DELETE';
}

async function attachAuthHeaders(headers: Headers): Promise<void> {
  if (isAuthRecoveryHalted()) return;
  try {
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;

    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
    }
  } catch {
    // Sin sesión disponible; se hace el fetch con cookies si existen.
  }
}

/**
 * `fetch` para endpoints internos `/api/*` que adjunta el token de sesión.
 *
 * 1) Envía cookies (`credentials: 'same-origin'`) — vía principal de `requireApiUser`.
 * 2) Adjunta `Authorization: Bearer <access_token>` si hay sesión.
 * 3) Ante 401 en métodos seguros, un único refresh coordinado y un reintento.
 * 4) No reintenta escrituras (POST/PUT/PATCH/DELETE) tras 401.
 */
export async function apiFetch(input: string, init: RequestInit = {}): Promise<Response> {
  if (isAuthRecoveryHalted()) {
    redirectToLoginAfterAuthFailure();
    return new Response(JSON.stringify({ error: 'No autenticado' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const headers = new Headers(init.headers);
  await attachAuthHeaders(headers);

  const res = await fetch(input, {
    ...init,
    headers,
    credentials: init.credentials ?? 'same-origin',
  });

  if (res.status !== 401) return res;
  if (isAuthRecoveryHalted()) return res;
  if (isWriteMethod(init.method)) return res;

  try {
    const token = await coordinatedRefreshAccessToken('http_401');
    if (!token) return res;

    const retryHeaders = new Headers(init.headers);
    retryHeaders.set('Authorization', `Bearer ${token}`);
    return fetch(input, {
      ...init,
      headers: retryHeaders,
      credentials: init.credentials ?? 'same-origin',
    });
  } catch {
    return res;
  }
}

function extractApiErrorText(errorBody: unknown): string {
  if (typeof errorBody === 'string') return errorBody;
  if (!errorBody || typeof errorBody !== 'object') return '';
  const o = errorBody as Record<string, unknown>;
  const parts: string[] = [];
  for (const key of ['error', 'message', 'description'] as const) {
    const v = o[key];
    if (typeof v === 'string') parts.push(v);
    else if (v != null) parts.push(JSON.stringify(v));
  }
  return parts.join(' ');
}

/** True si la API respondió sesión Auth inválida (no errores de negocio 401). */
export function isApiAuthFailure(status: number, errorBody: unknown): boolean {
  if (status !== 401) {
    return /not authenticated|session[_ ]?expired/i.test(extractApiErrorText(errorBody));
  }
  const text = extractApiErrorText(errorBody);
  // Kick de presencia ≠ sesión Auth muerta (el shell re-registra).
  if (/SESSION_GONE|SESSION_IDLE/i.test(text)) return false;
  // Solo bounce a login ante denegación explícita de Auth.
  return /no autenticado|not authenticated|session[_ ]?expired|jwt|unauthori[sz]ed/i.test(
    text || 'no autenticado'
  );
}

/** Texto de toast/error que indica sesión caducada. */
export function isAuthFailureText(...parts: Array<string | undefined | null>): boolean {
  return /no autenticado|not authenticated|session[_ ]?expired/i.test(
    parts.filter(Boolean).join(' ')
  );
}

/** Redirige al login sin spamear toasts (sesión caducada). */
export function redirectToLogin(): void {
  if (typeof window === 'undefined') return;
  clearErpSessionId();
  window.location.assign('/');
}

/** Cuelga la promesa tras redirigir (evita throw → Console Error de Next). */
export async function haltForLoginRedirect(): Promise<never> {
  redirectToLogin();
  await new Promise<never>(() => undefined);
  throw new Error('SESSION_EXPIRED');
}

/**
 * Parsea JSON de `/api/*`. Ante 401 / "No autenticado" redirige al login
 * sin `throw` ni `console.error` (el overlay de Next los copia al clipboard).
 */
export async function readApiJson<T>(res: Response): Promise<T> {
  const payload: unknown = await res.json().catch(() => ({}));
  if (isApiAuthFailure(res.status, payload)) {
    await haltForLoginRedirect();
  }
  if (!res.ok) {
    const obj = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : null;
    let msg =
      obj && 'error' in obj && obj.error != null
        ? String(obj.error)
        : `HTTP ${res.status}`;
    const issues = obj && Array.isArray(obj.issues) ? obj.issues : [];
    const firstIssue = issues[0] as { message?: string } | undefined;
    if (
      firstIssue?.message &&
      (/validaci[oó]n de datos fallida/i.test(msg) || msg === `HTTP ${res.status}`)
    ) {
      msg = String(firstIssue.message);
    }
    throw new Error(msg || `HTTP ${res.status}`);
  }
  return payload as T;
}

export function isAuthErrorMessage(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return /no autenticado|session_expired|not authenticated/i.test(error.message);
}