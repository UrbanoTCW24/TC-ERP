/**
 * Gate 01 — RPC 297 + funciones SQL (stack aislado ISOLATED_*).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from 'pg';
import { assertIsolatedSupabaseMutationAllowed } from '@/shared/testing/isolatedSupabaseGuard';
import { LAB_GATE_CERTIFICATION_TECHNOLOGY_IDS } from '../domain/labGateTechnologyScope';

const ONT_TECH = LAB_GATE_CERTIFICATION_TECHNOLOGY_IDS.ONT_GPON;

describe('Gate 01 diagnóstico (PG 297)', () => {
  assertIsolatedSupabaseMutationAllowed('lab_gate diagnostic operate');
  let pg: Client;
  let seriesId: string | null = null;
  let operatorId: string | null = null;

  beforeAll(async () => {
    pg = new Client({
      connectionString:
        process.env.ISOLATED_DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54332/postgres',
    });
    await pg.connect();

    const found = await pg.query<{ series_id: string }>(
      `SELECT s.id::text AS series_id
       FROM public.series s
       JOIN public.models m ON m.id = s.model_id
       WHERE m.technology_id = $1
         AND s.current_status = 'in_workshop'
       LIMIT 1`,
      [ONT_TECH],
    );
    seriesId = found.rows[0]?.series_id ?? null;

    const opRow = await pg.query<{ user_id: string }>(
      `SELECT ur.user_id::text
       FROM public.user_roles ur
       WHERE ur.role = 'tecnico'::public.app_role
       LIMIT 1`,
    );
    operatorId = opRow.rows[0]?.user_id ?? null;

    if (seriesId) {
      await pg.query(
        `INSERT INTO public.erp_audit_logs (record_id, action, created_at, module, table_name, severity)
         VALUES ($1, 'INGRESO A TALLER', now() - interval '1 hour', 'Taller', 'series', 'INFO'::public.audit_severity)`,
        [seriesId],
      );
    }

  });

  afterAll(async () => {
    await pg?.query(`SELECT set_config('lab_gate.qa_tx', '1', false)`).catch(() => undefined);
    await pg?.query(`SELECT public.lab_gate_qa_set_transactional_authorized(false)`).catch(() => undefined);
    await pg?.end().catch(() => undefined);
  });

  async function enableTransactionalGate() {
    await pg.query(`SELECT set_config('lab_gate.qa_tx', '1', false)`);
    await pg.query(`SELECT public.lab_gate_qa_set_transactional_authorized(true)`);
    await pg.query(
      `UPDATE public.lab_gate_settings
       SET general_obligation_enabled = true, enforcement_mode = 'mandatory'
       WHERE is_active`,
    );
    await pg.query(
      `UPDATE public.lab_gate_operation_policies
       SET block_when_mandatory = true
       WHERE operation_code = 'GATE:INITIAL_DIAGNOSTIC'`,
    );
  }

  async function disableTransactionalGate() {
    await pg.query(`SELECT set_config('lab_gate.qa_tx', '1', false)`);
    await pg.query(`SELECT public.lab_gate_qa_set_transactional_authorized(false)`);
  }

  it('sin enforcement: evaluate no bloquea', async () => {
  if (!seriesId) return;
    await disableTransactionalGate();
    const evalRes = await pg.query(
      `SELECT public.lab_gate_evaluate_initial_diagnostic($1::uuid) AS ev`,
      [seriesId],
    );
    const ev = evalRes.rows[0]?.ev as { enforce?: boolean; allow?: boolean };
    expect(ev?.enforce).toBe(false);
    expect(ev?.allow).toBe(true);
  });

  it('l3 no invoca bloqueo lab con gate activo', async () => {
    if (!seriesId || !operatorId) return;
    await enableTransactionalGate();
    const diag = await pg.query<{ id: string }>(
      `SELECT id::text FROM public.cat_diagnostics WHERE 'l3' = ANY (allowed_outcomes) LIMIT 1`,
    );
    const diagId = diag.rows[0]?.id;
    if (!diagId) {
      await disableTransactionalGate();
      return;
    }

    await pg.query(`SET ROLE authenticated`);
    await pg.query(`SELECT set_config('request.jwt.claim.sub', $1, false)`, [operatorId]);
    await pg.query(`SELECT set_config('request.jwt.claims', $1, false)`, [
      JSON.stringify({ sub: operatorId, role: 'authenticated' }),
    ]);

    const res = await pg.query(
      `SELECT public.workshop_operate_batch_tx(
         ARRAY[$1]::uuid[],
         'DIAGNÓSTICO INICIAL COMPLETADO',
         'l3',
         '',
         ARRAY[$2::text],
         $3::uuid,
         null,
         null
       ) AS out`,
      [seriesId, diagId, operatorId],
    );
    expect(res.rows[0]?.out?.success).toBe(true);
    await pg.query('RESET ROLE');
    await pg.query(
      `UPDATE public.series SET current_status = 'in_workshop'::public.series_status WHERE id = $1`,
      [seriesId],
    );
    await disableTransactionalGate();
  });

  it('reparacion sin RUN → LAB_GATE_BLOCKED', async () => {
    if (!seriesId || !operatorId) return;
    await enableTransactionalGate();
    const diag = await pg.query<{ id: string }>(
      `SELECT id::text FROM public.cat_diagnostics WHERE 'reparacion' = ANY (allowed_outcomes) LIMIT 1`,
    );
    const diagId = diag.rows[0]?.id;
    if (!diagId) {
      await disableTransactionalGate();
      return;
    }

    await pg.query(`SET ROLE authenticated`);
    await pg.query(`SELECT set_config('request.jwt.claim.sub', $1, false)`, [operatorId]);
    await pg.query(`SELECT set_config('request.jwt.claims', $1, false)`, [
      JSON.stringify({ sub: operatorId, role: 'authenticated' }),
    ]);

    let threw = false;
    try {
      await pg.query(
        `SELECT public.workshop_operate_batch_tx(
           ARRAY[$1]::uuid[],
           'DIAGNÓSTICO INICIAL COMPLETADO',
           'reparacion',
           '',
           ARRAY[$2::text],
           $3::uuid,
           null,
           null
         )`,
        [seriesId, diagId, operatorId],
      );
    } catch (e) {
      threw = true;
      expect(String(e)).toMatch(/LAB_GATE_BLOCKED/i);
    }
    expect(threw).toBe(true);
    await pg.query('RESET ROLE');
    await disableTransactionalGate();
  });
});