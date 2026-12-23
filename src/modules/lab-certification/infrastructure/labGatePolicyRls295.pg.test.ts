/**
 * RLS 295 — PostgREST no excede RBAC de lectura.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from 'pg';
import { createClient } from '@supabase/supabase-js';
import { assertIsolatedSupabaseMutationAllowed } from '@/shared/testing/isolatedSupabaseGuard';

describe('lab_gate RLS 295', () => {
  const { url, serviceRoleKey } = assertIsolatedSupabaseMutationAllowed('lab_gate RLS295');
  const admin = createClient(url, serviceRoleKey, { auth: { persistSession: false } });
  let pg: Client;

  beforeAll(async () => {
    pg = new Client({
      connectionString: process.env.ISOLATED_DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54332/postgres',
    });
    await pg.connect();
  });

  afterAll(async () => {
    await pg?.end().catch(() => undefined);
  });
  const anonKey =
    process.env.ISOLATED_SUPABASE_ANON_KEY?.trim() ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() ||
    '';

  it('usuario authenticated sin rol admin/supervisor/gerencia no lee lab_gate_settings', async () => {
    if (!anonKey) return;
    const email = `lab-gate-no-read-${Date.now()}@isolated.test`;
    const { data: created, error: cuErr } = await admin.auth.admin.createUser({
      email,
      password: 'LabGate-QA-2026!',
      email_confirm: true,
    });
    expect(cuErr).toBeFalsy();
    const userId = created.user?.id;
    expect(userId).toBeTruthy();

    const authClient = createClient(url, anonKey, { auth: { persistSession: false } });
    const { error: signErr } = await authClient.auth.signInWithPassword({
      email,
      password: 'LabGate-QA-2026!',
    });
    expect(signErr).toBeFalsy();

    const { data, error } = await authClient.from('lab_gate_settings').select('version').limit(5);
    expect(error).toBeFalsy();
    expect(data?.length ?? 0).toBe(0);
  });

  it('admin enum puede leer lab_gate_settings vía PostgREST', async () => {
    if (!anonKey) return;
    const email = `lab-gate-admin-read-${Date.now()}@isolated.test`;
    const { data: created, error: cuErr } = await admin.auth.admin.createUser({
      email,
      password: 'LabGate-QA-2026!',
      email_confirm: true,
    });
    expect(cuErr).toBeFalsy();
    const userId = created.user!.id;
    await pg.query(
      `INSERT INTO public.profiles (id, full_name, is_active) VALUES ($1, 'RLS Admin', true)
       ON CONFLICT (id) DO NOTHING`,
      [userId],
    );
    await pg.query(
      `INSERT INTO public.user_roles (user_id, role) VALUES ($1, 'admin'::public.app_role)
       ON CONFLICT DO NOTHING`,
      [userId],
    );

    const authClient = createClient(url, anonKey, { auth: { persistSession: false } });
    const { error: signErr } = await authClient.auth.signInWithPassword({
      email,
      password: 'LabGate-QA-2026!',
    });
    expect(signErr).toBeFalsy();

    const { data, error } = await authClient.from('lab_gate_settings').select('version, is_active').limit(1);
    expect(error).toBeFalsy();
    expect(data?.length).toBeGreaterThan(0);
  });
});