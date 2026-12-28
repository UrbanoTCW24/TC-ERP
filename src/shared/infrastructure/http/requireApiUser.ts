import { NextResponse } from 'next/server';
import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';
import { appConfig } from '@/lib/app-config';
import { getSupabaseUserServerClient } from '@/lib/supabase/server-user';
import {
  resolveSupabaseJwtSecret,
  verifySupabaseAccessToken,
} from '@/shared/infrastructure/http/verifySupabaseAccessToken';

/**
 * Verificación de autenticación para rutas /api/*.
 *
 * Orden de resolución:
 *  1) `Authorization: Bearer <token>` — verificación local HS256 si hay secreto JWT;
 *     si no, `auth.getUser(token)` contra GoTrue.
 *  2) Sesión en cookies (`@supabase/ssr`) — respeta RLS en lecturas.
 *
 * No hay bypass de desarrollo: en cualquier entorno se exige sesión/token real.
 *
 * Uso en un handler:
 * ```ts
 * const auth = await requireApiUser(req);
 * if (auth instanceof NextResponse) return auth; // 401
 * const user = auth.user;
 * const supabase = auth.supabase; // cliente con RLS (cookies o Bearer)
 * ```
 */
export type ApiAuthResult = {
  user: User;
  token: string;
  /** Cliente Supabase con la identidad del usuario (respeta RLS). */
  supabase: SupabaseClient | null;
};

function getAuthVerificationClient() {
  return createClient(appConfig.supabase.url, appConfig.supabase.anonKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

/** Cliente PostgREST con JWT del usuario (RLS) para handlers que usan Bearer sin cookies. */
function getBearerUserSupabaseClient(accessToken: string): SupabaseClient {
  return createClient(appConfig.supabase.url, appConfig.supabase.anonKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
  });
}

function userFromSub(sub: string): User {
  return {
    id: sub,
    aud: 'authenticated',
    role: 'authenticated',
    email: '',
    created_at: '',
    app_metadata: {},
    user_metadata: {},
  } as User;
}

const bearerUserCache = new Map<string, { user: User; until: number }>();
const BEARER_USER_CACHE_MAX = 256;

function cacheBearerUser(token: string, user: User, payloadB64: string): void {
  try {
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      exp?: number;
    };
    const until =
      typeof payload.exp === 'number' ? payload.exp * 1000 - 30_000 : Date.now() + 60_000;
    if (bearerUserCache.size >= BEARER_USER_CACHE_MAX) {
      const firstKey = bearerUserCache.keys().next().value as string | undefined;
      if (firstKey) bearerUserCache.delete(firstKey);
    }
    bearerUserCache.set(token, { user, until });
  } catch {
    bearerUserCache.set(token, { user, until: Date.now() + 60_000 });
  }
}

function extractBearerToken(req: Request): string | null {
  const header = req.headers.get('authorization') ?? req.headers.get('Authorization');
  if (!header) return null;
  const [scheme, value] = header.split(' ');
  if (!scheme || scheme.toLowerCase() !== 'bearer' || !value) return null;
  return value.trim() || null;
}

export async function requireApiUser(req: Request): Promise<ApiAuthResult | NextResponse> {
  if (!appConfig.supabase.configured) {
    return NextResponse.json({ error: 'Autenticación no configurada' }, { status: 500 });
  }

  const bearerToken = extractBearerToken(req);

  // Bearer primero: evita `cookies()` cuando el cliente API ya envía JWT.
  if (bearerToken) {
    const cached = bearerUserCache.get(bearerToken);
    if (cached && cached.until > Date.now()) {
      return {
        user: cached.user,
        token: bearerToken,
        supabase: getBearerUserSupabaseClient(bearerToken),
      };
    }
    const parts = bearerToken.split('.');
    if (parts.length === 3) {
      try {
        const header = JSON.parse(Buffer.from(parts[0]!, 'base64url').toString('utf8')) as {
          alg?: string;
        };
        const jwtSecret = resolveSupabaseJwtSecret();
        if (header.alg === 'HS256' && jwtSecret) {
          const claims = verifySupabaseAccessToken(bearerToken, jwtSecret);
          if (claims) {
            const user = userFromSub(claims.sub);
            cacheBearerUser(bearerToken, user, parts[1]!);
            return {
              user,
              token: bearerToken,
              supabase: getBearerUserSupabaseClient(bearerToken),
            };
          }
        }
      } catch {
        // GoTrue
      }
    }
    const supabase = getAuthVerificationClient();
    const { data, error } = await supabase.auth.getUser(bearerToken);
    if (!error && data?.user) {
      const parts = bearerToken.split('.');
      if (parts.length === 3) cacheBearerUser(bearerToken, data.user, parts[1]!);
      return {
        user: data.user,
        token: bearerToken,
        supabase: getBearerUserSupabaseClient(bearerToken),
      };
    }
  }

  // Sesión en cookies (vía principal, respeta RLS).
  const userClient = await getSupabaseUserServerClient();
  if (userClient) {
    const { data, error } = await userClient.auth.getUser();
    if (!error && data?.user) {
      return { user: data.user, token: '', supabase: userClient };
    }
  }

  return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
}
