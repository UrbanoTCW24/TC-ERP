import crypto from 'node:crypto';

export type VerifiedSupabaseAccessToken = {
  sub: string;
  role?: string;
};

export function resolveSupabaseJwtSecret(): string | null {
  for (const key of ['SUPABASE_JWT_SECRET', 'ISOLATED_SUPABASE_JWT_SECRET', 'JWT_SECRET'] as const) {
    const value = process.env[key]?.trim();
    if (value) return value;
  }
  return null;
}

/**
 * Verificación local HS256 del access token de Supabase (sin round-trip a GoTrue).
 * Devuelve null si la firma, exp o forma no son válidos.
 */
export function verifySupabaseAccessToken(
  token: string,
  secret: string
): VerifiedSupabaseAccessToken | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = parts;
  const signingInput = `${headerB64}.${payloadB64}`;
  const expectedSig = crypto.createHmac('sha256', secret).update(signingInput).digest();
  let actualSig: Buffer;
  try {
    actualSig = Buffer.from(sigB64, 'base64url');
  } catch {
    return null;
  }
  if (expectedSig.length !== actualSig.length || !crypto.timingSafeEqual(expectedSig, actualSig)) {
    return null;
  }

  let payload: { sub?: string; exp?: number; role?: string };
  try {
    payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      sub?: string;
      exp?: number;
      role?: string;
    };
  } catch {
    return null;
  }

  if (!payload.sub || typeof payload.sub !== 'string') return null;
  if (payload.role === 'service_role' || payload.role === 'anon') return null;
  if (typeof payload.exp === 'number' && payload.exp * 1000 < Date.now()) return null;

  return { sub: payload.sub, role: payload.role };
}