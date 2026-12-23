/**
 * JWT real contra API Next + stack aislado (:3001).
 * Ejecutar: npm run test:integration:lab-gate-jwt (vitest.isolated.config.ts).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { Client } from 'pg';
import { createClient } from '@supabase/supabase-js';
import { assertIsolatedSupabaseMutationAllowed } from '@/shared/testing/isolatedSupabaseGuard';

const BASE = process.env.LAB_GATE_E2E_BASE_URL?.trim() || '';
const DB_URL =
  process.env.ISOLATED_DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54332/postgres';

async function seedProfileAndRole(userId: string, role: 'admin' | 'supervisor') {
  const pg = new Client({ connectionString: DB_URL });
  await pg.connect();
  try {
    await pg.query(
      `INSERT INTO public.profiles (id, full_name, is_active) VALUES ($1, $2, true)
       ON CONFLICT (id) DO NOTHING`,
      [userId, `JWT ${role}`],
    );
    await pg.query(
      `INSERT INTO public.user_roles (user_id, role) VALUES ($1, $2::public.app_role)
       ON CONFLICT DO NOTHING`,
      [userId, role],
    );
  } finally {
    await pg.end();
  }
}

describe('lab-gate-policy JWT aislado', () => {
  const { url, serviceRoleKey } = assertIsolatedSupabaseMutationAllowed('lab_gate_policy jwt');
  const anon =
    process.env.ISOLATED_SUPABASE_ANON_KEY?.trim() ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() ||
    '';
  const admin = createClient(url, serviceRoleKey, { auth: { persistSession: false } });
  const email = `lab-gate-jwt-${Date.now()}@isolated.test`;
  const password = 'LabGate-JWT-2026!';
  let accessToken: string;
  let viewerToken: string;
  let supervisorToken: string;

  beforeAll(async () => {
    expect(BASE).toMatch(/^http:\/\/(127\.0\.0\.1|localhost):/);

    const { data: adminUser, error: e1 } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
    });
    if (e1 || !adminUser.user) throw e1 ?? new Error('admin user');
    await seedProfileAndRole(adminUser.user.id, 'admin');

    const authClient = createClient(url, anon, { auth: { persistSession: false } });
    const { data: session, error: signErr } = await authClient.auth.signInWithPassword({
      email,
      password,
    });
    if (signErr || !session.session) throw signErr ?? new Error('signIn');
    accessToken = session.session.access_token;

    const viewerEmail = `lab-gate-viewer-${Date.now()}@isolated.test`;
    await admin.auth.admin.createUser({
      email: viewerEmail,
      password,
      email_confirm: true,
    });
    const vAuth = createClient(url, anon, { auth: { persistSession: false } });
    const { data: vSession } = await vAuth.auth.signInWithPassword({
      email: viewerEmail,
      password,
    });
    viewerToken = vSession.session?.access_token ?? '';

    const supEmail = `lab-gate-sup-${Date.now()}@isolated.test`;
    const { data: supUser } = await admin.auth.admin.createUser({
      email: supEmail,
      password,
      email_confirm: true,
    });
    if (supUser?.user) {
      await seedProfileAndRole(supUser.user.id, 'supervisor');
      const sAuth = createClient(url, anon, { auth: { persistSession: false } });
      const { data: sSession } = await sAuth.auth.signInWithPassword({ email: supEmail, password });
      supervisorToken = sSession.session?.access_token ?? '';
    }
  });

  it('GET sin auth → 401', async () => {
    const res = await fetch(`${BASE}/api/v1/admin/lab-gate-policy`);
    expect(res.status).toBe(401);
  });

  it('GET sin rol → 403', async () => {
    const res = await fetch(`${BASE}/api/v1/admin/lab-gate-policy`, {
      headers: { Authorization: `Bearer ${viewerToken}` },
    });
    expect(res.status).toBe(403);
  });

  it('GET admin → 200 y transactional false', async () => {
    const res = await fetch(`${BASE}/api/v1/admin/lab-gate-policy`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { policy: { transactional_gate_authorized: boolean } };
    expect(body.policy.transactional_gate_authorized).toBe(false);
  });

  it('GET supervisor consulta → 200; PUT → 403', async () => {
    const getRes = await fetch(`${BASE}/api/v1/admin/lab-gate-policy`, {
      headers: { Authorization: `Bearer ${supervisorToken}` },
    });
    expect(getRes.status).toBe(200);
    const putRes = await fetch(`${BASE}/api/v1/admin/lab-gate-policy`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${supervisorToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(putRes.status).toBe(403);
  });

  it('GET audit supervisor → 200; viewer → 403', async () => {
    const supRes = await fetch(`${BASE}/api/v1/admin/lab-gate-policy/audit`, {
      headers: { Authorization: `Bearer ${supervisorToken}` },
    });
    expect(supRes.status).toBe(200);
    const viewRes = await fetch(`${BASE}/api/v1/admin/lab-gate-policy/audit`, {
      headers: { Authorization: `Bearer ${viewerToken}` },
    });
    expect(viewRes.status).toBe(403);
  });

  it('PUT manipula transactional_gate_authorized → sigue false', async () => {
    const getRes = await fetch(`${BASE}/api/v1/admin/lab-gate-policy`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const { policy } = (await getRes.json()) as { policy: Record<string, unknown> };
    const res = await fetch(`${BASE}/api/v1/admin/lab-gate-policy`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        expected_version: policy.version as number,
        general_obligation_enabled: policy.general_obligation_enabled,
        enforcement_mode: policy.enforcement_mode,
        effective_from: policy.effective_from,
        transactional_gate_authorized: true,
        change_reason: 'jwt manipulation test',
        technologies: (policy.technologies as { technology_id: string; enabled: boolean }[]).map(
          (t) => ({ technology_id: t.technology_id, enabled: t.enabled }),
        ),
        operations: (policy.operations as { operation_code: string; block_when_mandatory: boolean }[]).map(
          (o) => ({ operation_code: o.operation_code, block_when_mandatory: o.block_when_mandatory }),
        ),
      }),
    });
    expect(res.status).toBe(200);
    const after = await fetch(`${BASE}/api/v1/admin/lab-gate-policy`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const body = (await after.json()) as { policy: { transactional_gate_authorized: boolean } };
    expect(body.policy.transactional_gate_authorized).toBe(false);
  });

  it('PUT con expected_version obsoleta → 400 VERSION_CONFLICT', async () => {
    const getRes = await fetch(`${BASE}/api/v1/admin/lab-gate-policy`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const { policy } = (await getRes.json()) as { policy: Record<string, unknown> };
    const staleVersion = Math.max(1, Number(policy.version) - 1);
    const res = await fetch(`${BASE}/api/v1/admin/lab-gate-policy`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        expected_version: staleVersion,
        general_obligation_enabled: false,
        enforcement_mode: 'informational',
        effective_from: policy.effective_from,
        change_reason: 'jwt version conflict test',
        technologies: (policy.technologies as { technology_id: string; enabled: boolean }[]).map(
          (t) => ({ technology_id: t.technology_id, enabled: true }),
        ),
        operations: (policy.operations as { operation_code: string; block_when_mandatory: boolean }[]).map(
          (o) => ({ operation_code: o.operation_code, block_when_mandatory: false }),
        ),
      }),
    });
    expect(res.status).toBe(400);
    const err = (await res.json()) as { error?: string };
    expect(err.error).toBe('VERSION_CONFLICT');
  });
});