import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { verifySupabaseAccessToken } from './verifySupabaseAccessToken';

const secret = 'super-secret-jwt-token-with-at-least-32-characters-long';

function sign(payload: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${sig}`;
}

describe('verifySupabaseAccessToken', () => {
  it('acepta JWT HS256 válido con sub', () => {
    const token = sign({
      sub: '10000000-0000-4000-8000-000000000099',
      role: 'authenticated',
      exp: Math.floor(Date.now() / 1000) + 3600,
    });
    const claims = verifySupabaseAccessToken(token, secret);
    expect(claims?.sub).toBe('10000000-0000-4000-8000-000000000099');
  });

  it('rechaza service_role y tokens expirados', () => {
    const sr = sign({ sub: 'x', role: 'service_role', exp: Math.floor(Date.now() / 1000) + 60 });
    expect(verifySupabaseAccessToken(sr, secret)).toBeNull();
    const expired = sign({ sub: 'x', role: 'authenticated', exp: 1 });
    expect(verifySupabaseAccessToken(expired, secret)).toBeNull();
  });
});