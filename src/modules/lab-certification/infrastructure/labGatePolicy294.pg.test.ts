/**
 * Validación migración 294 en stack aislado (puerto 54332).
 * npm run test:integration:lab-gate-policy
 * Requiere: npm run supabase:isolated:reset exitoso.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from 'pg';
import { assertIsolatedSupabaseMutationAllowed } from '@/shared/testing/isolatedSupabaseGuard';

const ISOLATED_DB_URL =
  process.env.ISOLATED_DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54332/postgres';

describe('lab_gate_policy migración 294 (sin stack aislado)', () => {
  it('omite mutaciones si no hay contexto aislado declarado', () => {
    const prev = process.env.ISOLATED_SUPABASE_URL;
    delete process.env.ISOLATED_SUPABASE_URL;
    expect(() => assertIsolatedSupabaseMutationAllowed('lab_gate_policy 294')).toThrow();
    if (prev) process.env.ISOLATED_SUPABASE_URL = prev;
  });
});

describe('lab_gate_policy migración 294 (PostgreSQL aislado 54332)', () => {
  let client: Client;

  beforeAll(async () => {
    client = new Client({ connectionString: ISOLATED_DB_URL });
    await client.connect();
  }, 30_000);

  afterAll(async () => {
    await client?.end().catch(() => undefined);
  });

  it('tablas, restricciones CHECK tecnología, seed informativo', async () => {
    const tables = await client.query<{ tablename: string }>(`
      SELECT tablename FROM pg_tables
      WHERE schemaname = 'public' AND tablename LIKE 'lab_gate_%'
      ORDER BY tablename
    `);
    const names = tables.rows.map((r) => r.tablename);
    expect(names).toEqual(
      expect.arrayContaining([
        'lab_gate_policy_audit',
        'lab_gate_operation_policies',
        'lab_gate_settings',
        'lab_gate_technology_policies',
      ]),
    );

    const settings = await client.query<{
      general_obligation_enabled: boolean;
      enforcement_mode: string;
      transactional_gate_authorized: boolean;
    }>(`SELECT general_obligation_enabled, enforcement_mode, transactional_gate_authorized
        FROM lab_gate_settings WHERE is_active = true LIMIT 1`);
    expect(settings.rowCount).toBeGreaterThan(0);
    const row = settings.rows[0];
    expect(row.general_obligation_enabled).toBe(false);
    expect(row.enforcement_mode).toBe('informational');
    expect(row.transactional_gate_authorized).toBe(false);

    await expect(
      client.query(`
        INSERT INTO lab_gate_technology_policies (settings_id, technology_id, enabled)
        SELECT id, '6b304962-e74c-4346-a767-3167f55812e1', true FROM lab_gate_settings WHERE is_active LIMIT 1
      `),
    ).rejects.toThrow();
  });

  it('migración 295: RPC admin_update_lab_gate_policy_tx presente', async () => {
    const fn = await client.query<{ proname: string }>(`
      SELECT proname FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND proname = 'admin_update_lab_gate_policy_tx'
    `);
    expect(fn.rowCount).toBe(1);
  });

  it('RLS habilitado en tablas lab_gate_*', async () => {
    const rls = await client.query<{ relname: string; relrowsecurity: boolean }>(`
      SELECT c.relname, c.relrowsecurity
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname LIKE 'lab_gate_%' AND c.relkind = 'r'
    `);
    for (const row of rls.rows) {
      expect(row.relrowsecurity).toBe(true);
    }
  });
});