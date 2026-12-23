/**
 * Paridad TS ↔ SQL (selección PASS/FAIL/MISSING/EXPIRED básica).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from 'pg';
import { createClient } from '@supabase/supabase-js';
import { assertIsolatedSupabaseMutationAllowed } from '@/shared/testing/isolatedSupabaseGuard';
import { LAB_GATE_CERTIFICATION_TECHNOLOGY_IDS } from '../domain/labGateTechnologyScope';
import { validateLabGateForSeries } from '../application/validateLabGate';
import { isLabGateDiagnosticExitSatisfied } from '../domain/labGateDiagnosticTransition';

const ONT = LAB_GATE_CERTIFICATION_TECHNOLOGY_IDS.ONT_GPON;

describe('Gate 01 — paridad TS/SQL evaluate', () => {
  const { url, serviceRoleKey } = assertIsolatedSupabaseMutationAllowed('lab_gate ts sql parity');
  let pg: Client;
  let seriesId: string;
  let serial: string;
  const admin = createClient(url, serviceRoleKey, { auth: { persistSession: false } });

  beforeAll(async () => {
    pg = new Client({
      connectionString:
        process.env.ISOLATED_DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54332/postgres',
    });
    await pg.connect();

    const row = await pg.query<{ id: string; sn: string }>(
      `SELECT s.id::text, s.serial_number AS sn
       FROM public.series s
       JOIN public.models m ON m.id = s.model_id
       WHERE m.technology_id = $1 AND s.current_status = 'in_workshop'
       LIMIT 1`,
      [ONT],
    );
    if (!row.rows[0]) return;
    seriesId = row.rows[0].id;
    serial = row.rows[0].sn;

    await pg.query(`SELECT set_config('lab_gate.qa_tx', '1', false)`);
    await pg.query(`SELECT public.lab_gate_qa_set_transactional_authorized(true)`);
    await pg.query(
      `UPDATE public.lab_gate_settings SET general_obligation_enabled = true, enforcement_mode = 'mandatory' WHERE is_active`,
    );
    await pg.query(
      `UPDATE public.lab_gate_operation_policies SET block_when_mandatory = true
       WHERE operation_code = 'GATE:INITIAL_DIAGNOSTIC'`,
    );
    await pg.query(
      `INSERT INTO public.erp_audit_logs (record_id, action, created_at, module, table_name, severity)
       VALUES ($1, 'INGRESO A TALLER', now(), 'Taller', 'series', 'INFO'::public.audit_severity)`,
      [seriesId],
    );
  });

  afterAll(async () => {
    await pg?.query(`SELECT public.lab_gate_qa_set_transactional_authorized(false)`).catch(() => undefined);
    await pg?.end().catch(() => undefined);
  });

  async function sqlEval() {
    const r = await pg.query(`SELECT public.lab_gate_evaluate_initial_diagnostic($1::uuid) AS ev`, [seriesId]);
    return r.rows[0]?.ev as { allow?: boolean; reason_code?: string };
  }

  it('MISSING: TS y SQL bloquean salida sin ont_runs', async () => {
    if (!seriesId) return;
    await pg.query(`DELETE FROM public.ont_runs WHERE upper(trim(serial)) = upper(trim($1))`, [serial]);
    const ts = await validateLabGateForSeries(admin, seriesId, 'INITIAL_DIAGNOSTIC');
    const sql = await sqlEval();
    expect(isLabGateDiagnosticExitSatisfied(ts)).toBe(false);
    expect(sql.allow).toBe(false);
    expect(sql.reason_code).toBe('MISSING');
  });

  it('PASS: TS y SQL permiten con RUN vigente', async () => {
    if (!seriesId || !serial) return;
    await pg.query(
      `INSERT INTO public.ont_runs (run_id, measurement_key, serial, verdict, recorded_at)
       VALUES ($1, 'default', $2, 'PASS', now())
       ON CONFLICT DO NOTHING`,
      [`parity-pass-${Date.now()}`, serial],
    );
    const ts = await validateLabGateForSeries(admin, seriesId, 'INITIAL_DIAGNOSTIC');
    const sql = await sqlEval();
    expect(isLabGateDiagnosticExitSatisfied(ts)).toBe(true);
    expect(sql.allow).toBe(true);
    expect(sql.reason_code).toBe('PASS');
  });

  it('qa_set_transactional sin guard falla (no prod)', async () => {
    const fn = await pg.query(
      `SELECT 1 FROM pg_proc WHERE proname = 'lab_gate_qa_set_transactional_authorized' LIMIT 1`,
    );
    if (fn.rowCount === 0) return;

    await pg.query(`SELECT set_config('lab_gate.qa_tx', '0', false)`);
    await expect(
      pg.query(`SELECT public.lab_gate_qa_set_transactional_authorized(true)`),
    ).rejects.toMatchObject({ message: expect.stringMatching(/lab_gate\.qa_tx|FORBIDDEN/i) });
    await pg.query(`SELECT set_config('lab_gate.qa_tx', '1', false)`);
  });

  it('adaptador 279 batch rechaza sin PASS', async () => {
    if (!seriesId) return;
    await pg.query(`DELETE FROM public.ont_runs WHERE upper(trim(serial)) = upper(trim($1))`, [serial]);
    await expect(
      pg.query(
        `SELECT public.lab_gate_assert_diagnostic_workshop_batch(
           'DIAGNÓSTICO INICIAL COMPLETADO', 'reparacion', ARRAY[$1::uuid])`,
        [seriesId],
      ),
    ).rejects.toMatchObject({ message: expect.stringMatching(/LAB_GATE_BLOCKED/i) });
  });
});