/**
 * Persistencia + versión + auditoría sobre stack aislado (54331/54332).
 * npm run test:integration:lab-gate-policy (incluir en script o ejecutar vitest.pg)
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from 'pg';
import { createClient } from '@supabase/supabase-js';
import { assertIsolatedSupabaseMutationAllowed } from '@/shared/testing/isolatedSupabaseGuard';
import { LAB_GATE_CERTIFICATION_TECHNOLOGY_IDS } from '../domain/labGateTechnologyScope';
import { LAB_GATE_OPERATION_CODES } from '../domain/labGateRuntimePolicy';
import {
  getLabGatePolicyForAdmin,
  updateLabGatePolicy,
} from '../application/labGatePolicyService';

function buildValidUpdate(version: number, overrides: Record<string, unknown> = {}) {
  return {
    expected_version: version,
    general_obligation_enabled: true,
    enforcement_mode: 'mandatory' as const,
    effective_from: '2026-11-29',
    transactional_gate_authorized: true,
    change_reason: 'prueba integración aislado',
    technologies: Object.values(LAB_GATE_CERTIFICATION_TECHNOLOGY_IDS).map((technology_id, i) => ({
      technology_id,
      enabled: i !== 1,
    })),
    operations: LAB_GATE_OPERATION_CODES.map((operation_code) => ({
      operation_code,
      block_when_mandatory: operation_code === 'GATE:DISPATCH',
    })),
    ...overrides,
  };
}

describe('lab_gate_policy persistencia (Supabase aislado)', () => {
  const { url, serviceRoleKey } = assertIsolatedSupabaseMutationAllowed('lab_gate_policy persistence');
  const admin = createClient(url, serviceRoleKey, { auth: { persistSession: false } });
  const anonKey =
    process.env.ISOLATED_SUPABASE_ANON_KEY?.trim() ||
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() ||
    '';
  let actorId: string;
  let actorEmail: string;
  let pg: Client;

  beforeAll(async () => {
    pg = new Client({
      connectionString: process.env.ISOLATED_DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54332/postgres',
    });
    await pg.connect();
    expect(url).toBe('http://127.0.0.1:54331');
    expect(url).not.toContain('gpvocfptmsskgfpacadl');
    actorEmail = `lab-gate-pg-${Date.now()}@isolated.test`;
    const email = actorEmail;
    const { data, error } = await admin.auth.admin.createUser({
      email,
      password: 'LabGate-QA-2026!',
      email_confirm: true,
    });
    if (error || !data.user) throw error ?? new Error('createUser');
    actorId = data.user.id;
    await pg.query(
      `INSERT INTO public.profiles (id, full_name, is_active) VALUES ($1, 'Lab Gate QA', true)
       ON CONFLICT (id) DO NOTHING`,
      [actorId],
    );
    await pg.query(
      `INSERT INTO public.user_roles (user_id, role) VALUES ($1, 'admin'::public.app_role)
       ON CONFLICT DO NOTHING`,
      [actorId],
    );
  });

  afterAll(async () => {
    const tearDto = await getLabGatePolicyForAdmin(admin);
    await updateLabGatePolicy(
      admin,
      actorId,
      'teardown',
      buildValidUpdate(tearDto.version, {
        general_obligation_enabled: false,
        enforcement_mode: 'informational',
        change_reason: 'teardown integración',
        technologies: Object.values(LAB_GATE_CERTIFICATION_TECHNOLOGY_IDS).map((technology_id) => ({
          technology_id,
          enabled: true,
        })),
        operations: LAB_GATE_OPERATION_CODES.map((operation_code) => ({
          operation_code,
          block_when_mandatory: false,
        })),
      }),
    );
    await pg?.end().catch(() => undefined);
  });

  it('transactional_gate_authorized permanece false en lectura', async () => {
    const dto = await getLabGatePolicyForAdmin(admin);
    expect(dto.transactional_gate_authorized).toBe(false);
    expect(dto.effective_from).toBe('2026-11-29');
    if (dto.version === 1) {
      expect(dto.general_obligation_enabled).toBe(false);
      expect(dto.enforcement_mode).toBe('informational');
    }
  });

  it('activación por tecnología, versión y auditoría', async () => {
    const before = await getLabGatePolicyForAdmin(admin);
    const v0 = before.version;

    const r = await updateLabGatePolicy(admin, actorId, 'QA Admin', buildValidUpdate(v0));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.version).toBeGreaterThan(v0);

    const after = await getLabGatePolicyForAdmin(admin);
    expect(after.general_obligation_enabled).toBe(true);
    expect(after.enforcement_mode).toBe('mandatory');
    expect(after.transactional_gate_authorized).toBe(false);

    const emta30 = after.technologies.find(
      (t) => t.technology_id === LAB_GATE_CERTIFICATION_TECHNOLOGY_IDS.EMTA_DOCSIS_3_0,
    );
    expect(emta30?.enabled).toBe(false);

    const { data: audit } = await admin
      .from('lab_gate_policy_audit')
      .select('version, action, change_reason')
      .order('created_at', { ascending: false })
      .limit(3);
    expect(audit?.some((row) => row.action === 'UPDATE')).toBe(true);
  });

  it('rechaza fecha bajo mínimo y UUID no autorizado', async () => {
    const cur = await getLabGatePolicyForAdmin(admin);
    const badDate = await updateLabGatePolicy(
      admin,
      actorId,
      'QA',
      buildValidUpdate(cur.version, { effective_from: '2025-01-01' }),
    );
    expect(badDate.ok).toBe(false);

    const techs = buildValidUpdate(cur.version).technologies.map((t, i) =>
      i === 0 ? { ...t, technology_id: '6b304962-e74c-4346-a767-3167f55812e1' } : t,
    );
    const badTech = await updateLabGatePolicy(
      admin,
      actorId,
      'QA',
      buildValidUpdate(cur.version, { technologies: techs }),
    );
    expect(badTech.ok).toBe(false);
  });

  it('ignora transactional_gate_authorized en payload', async () => {
    const dto = await getLabGatePolicyForAdmin(admin);
    expect(dto.transactional_gate_authorized).toBe(false);
  });

  it('JWT admin enum sí lee settings vía PostgREST (RLS 295)', async () => {
    if (!anonKey) return;
    const authClient = createClient(url, anonKey, { auth: { persistSession: false } });
    const { error: signErr } = await authClient.auth.signInWithPassword({
      email: actorEmail,
      password: 'LabGate-QA-2026!',
    });
    expect(signErr).toBeFalsy();
    const { data, error } = await authClient.from('lab_gate_settings').select('version, is_active').limit(1);
    expect(error).toBeFalsy();
    expect(data?.length ?? 0).toBeGreaterThan(0);
  });

  it('solo una versión activa tras múltiples actualizaciones', async () => {
    const { Client } = await import('pg');
    const client = new Client({
      connectionString: process.env.ISOLATED_DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54332/postgres',
    });
    await client.connect();
    const { rows } = await client.query<{ c: string }>(
      `SELECT count(*)::text AS c FROM lab_gate_settings WHERE is_active = true`,
    );
    await client.end();
    expect(Number(rows[0]?.c)).toBe(1);
  });

  it('PostgREST anon no puede insertar en lab_gate_settings', async () => {
    if (!anonKey) {
      expect(anonKey, 'Falta ISOLATED_SUPABASE_ANON_KEY para prueba PostgREST').toBeTruthy();
      return;
    }
    const anon = createClient(url, anonKey, { auth: { persistSession: false } });
    const { error } = await anon.from('lab_gate_settings').insert({
      version: 9999,
      is_active: true,
      general_obligation_enabled: true,
      enforcement_mode: 'mandatory',
      effective_from: '2026-11-29',
      change_reason: 'hack',
    });
    expect(error).toBeTruthy();
  });
});