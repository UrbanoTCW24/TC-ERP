/**
 * Concurrencia y RPC 295 — stack aislado 54332.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { Client } from 'pg';
import { assertIsolatedSupabaseMutationAllowed } from '@/shared/testing/isolatedSupabaseGuard';
import { LAB_GATE_CERTIFICATION_TECHNOLOGY_IDS } from '../domain/labGateTechnologyScope';
import { LAB_GATE_OPERATION_CODES } from '../domain/labGateRuntimePolicy';
import { getLabGatePolicyForAdmin, updateLabGatePolicy } from '../application/labGatePolicyService';

const ISOLATED_DB_URL =
  process.env.ISOLATED_DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54332/postgres';

function buildPayload(expectedVersion: number, reason: string, toggles?: { emta30?: boolean }) {
  return {
    expected_version: expectedVersion,
    general_obligation_enabled: true,
    enforcement_mode: 'mandatory' as const,
    effective_from: '2026-11-29',
    change_reason: reason,
    technologies: Object.values(LAB_GATE_CERTIFICATION_TECHNOLOGY_IDS).map((technology_id) => ({
      technology_id,
      enabled:
        technology_id === LAB_GATE_CERTIFICATION_TECHNOLOGY_IDS.EMTA_DOCSIS_3_0
          ? (toggles?.emta30 ?? true)
          : true,
    })),
    operations: LAB_GATE_OPERATION_CODES.map((operation_code) => ({
      operation_code,
      block_when_mandatory: false,
    })),
  };
}

describe('lab_gate_policy concurrencia (RPC 295)', () => {
  const { url, serviceRoleKey } = assertIsolatedSupabaseMutationAllowed('lab_gate concurrency');
  const admin = createClient(url, serviceRoleKey, { auth: { persistSession: false } });
  let client: Client;
  let writerId: string;

  beforeAll(async () => {
    client = new Client({ connectionString: ISOLATED_DB_URL });
    await client.connect();
    const email = `lab-gate-conc-${Date.now()}@isolated.test`;
    const { data, error } = await admin.auth.admin.createUser({
      email,
      password: 'LabGate-QA-2026!',
      email_confirm: true,
    });
    if (error || !data.user) throw error ?? new Error('createUser');
    writerId = data.user.id;
    await client.query(
      `INSERT INTO public.profiles (id, full_name, is_active) VALUES ($1, 'Conc QA', true)
       ON CONFLICT (id) DO NOTHING`,
      [writerId],
    );
    await client.query(
      `INSERT INTO public.user_roles (user_id, role) VALUES ($1, 'admin'::public.app_role)
       ON CONFLICT DO NOTHING`,
      [writerId],
    );
  }, 60_000);

  afterAll(async () => {
    const dto = await getLabGatePolicyForAdmin(admin);
    await updateLabGatePolicy(
      admin,
      writerId,
      'teardown-conc',
      buildPayload(dto.version, 'teardown concurrencia', { emta30: true }),
    );
    await client?.end().catch(() => undefined);
  });

  it('dos actualizaciones concurrentes con la misma expected_version: una gana, otra VERSION_CONFLICT', async () => {
    const before = await getLabGatePolicyForAdmin(admin);
    const v = before.version;

    const [a, b] = await Promise.all([
      updateLabGatePolicy(admin, writerId, 'conc-A', buildPayload(v, 'concurrent A', { emta30: false })),
      updateLabGatePolicy(admin, writerId, 'conc-B', buildPayload(v, 'concurrent B', { emta30: true })),
    ]);

    const outcomes = [a, b];
    const winners = outcomes.filter((r) => r.ok);
    const losers = outcomes.filter((r) => !r.ok);
    expect(winners.length).toBe(1);
    expect(losers.length).toBe(1);
    if (!losers[0].ok) expect(losers[0].error).toBe('VERSION_CONFLICT');

    const { rows: active } = await client.query<{ c: string }>(
      `SELECT count(*)::text AS c FROM lab_gate_settings WHERE is_active = true`,
    );
    expect(Number(active[0]?.c)).toBe(1);

    const after = await getLabGatePolicyForAdmin(admin);
    expect(after.version).toBe(v + 1);

    const { rows: audit } = await client.query<{ version: number }>(
      `SELECT version FROM lab_gate_policy_audit WHERE version = $1`,
      [after.version],
    );
    expect(audit.length).toBeGreaterThan(0);
  });
});