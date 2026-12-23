/**
 * Certificación PostgreSQL real de workshop_operate_batch_tx (G1–G4).
 * Stack: PostgreSQL efímero local (BioTime pgsql) — NO proyecto productivo.
 * Excluido de test:unit. npm run test:integration:workshop-operate
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Client } from 'pg';
import { assertIsolatedSupabaseMutationAllowed } from '@/shared/testing/isolatedSupabaseGuard';
import {
  DIAG_EMPTY,
  DIAG_HW,
  DIAG_REAC,
  OP_USER_A,
  OP_USER_B,
  OP_USER_NONE,
  REPAIR_BAD,
  REPAIR_OK,
  SERIES_A,
  SERIES_B,
  callOperate,
  installWorkshopOperateSchema,
  resetWorkshopOperateData,
  seedSeries,
  seedWorkshopOperateCatalog,
  setAuthSession,
  startWorkshopOperatePg,
} from './workshopOperateEphemeralHarness';

const IDEM_1 = '40000000-0000-4000-8000-0000000000c1';
const IDEM_2 = '40000000-0000-4000-8000-0000000000c2';

describe('workshop_operate_batch_tx fail-closed (sin ISOLATED_*)', () => {
  it('rechaza mutaciones si falta aislamiento Supabase (ALLOW_LIVE no basta)', () => {
    const prevUrl = process.env.ISOLATED_SUPABASE_URL;
    const prevKey = process.env.ISOLATED_SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.ISOLATED_SUPABASE_URL;
    delete process.env.ISOLATED_SUPABASE_SERVICE_ROLE_KEY;
    process.env.ALLOW_LIVE_DB_MUTATION = 'true';

    expect(() =>
      assertIsolatedSupabaseMutationAllowed('workshop_operate_batch_tx pg'),
    ).toThrow(/ISOLATED_SUPABASE_URL/);

    if (prevUrl) process.env.ISOLATED_SUPABASE_URL = prevUrl;
    else delete process.env.ISOLATED_SUPABASE_URL;
    if (prevKey) process.env.ISOLATED_SUPABASE_SERVICE_ROLE_KEY = prevKey;
    else delete process.env.ISOLATED_SUPABASE_SERVICE_ROLE_KEY;
  });
});

describe('workshop_operate_batch_tx PostgreSQL efímero (G1–G4)', () => {
  let pg: Awaited<ReturnType<typeof startWorkshopOperatePg>>;
  let admin: Client;
  let aux: Client;

  beforeAll(async () => {
    pg = await startWorkshopOperatePg();
    admin = pg.client;
    await installWorkshopOperateSchema(admin);
    await seedWorkshopOperateCatalog(admin);
    aux = new Client({ host: '127.0.0.1', port: pg.port, user: 'postgres', database: 'postgres' });
    await aux.connect();
  }, 120_000);

  afterAll(async () => {
    try {
      await aux?.end();
    } catch {
      /* ignore */
    }
    pg?.stop();
  });

  beforeEach(async () => {
    await admin.query('RESET ROLE');
    await resetWorkshopOperateData(admin);
    await seedSeries(admin, SERIES_A, 'in_workshop');
  });

  async function asUser(client: Client, userId: string) {
    await client.query('RESET ROLE');
    await setAuthSession(client, userId, 'authenticated');
  }

  async function asSuperuser(client: Client = admin) {
    await client.query('RESET ROLE');
  }

  // --- G2 ---
  it('G2: rechaza JWT ausente / uid nulo', async () => {
    await setAuthSession(admin, null, 'authenticated');
    const res = await callOperate(admin, {
      seriesIds: [SERIES_A],
      action: 'DIAGNÓSTICO INICIAL COMPLETADO',
      result: 'reparacion',
      diagnostics: [DIAG_HW],
      operatorId: null,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.message).toMatch(/FORBIDDEN|authentication required/i);
  });

  it('G2: rechaza suplantación p_operator_id ≠ auth.uid()', async () => {
    await asUser(admin, OP_USER_A);
    const res = await callOperate(admin, {
      seriesIds: [SERIES_A],
      action: 'DIAGNÓSTICO INICIAL COMPLETADO',
      result: 'reparacion',
      diagnostics: [DIAG_HW],
      operatorId: OP_USER_B,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.message).toMatch(/FORBIDDEN: operator_id/i);
  });

  it('G2: rechaza service_role como identidad', async () => {
    await setAuthSession(admin, OP_USER_A, 'service_role');
    const res = await callOperate(admin, {
      seriesIds: [SERIES_A],
      action: 'DIAGNÓSTICO INICIAL COMPLETADO',
      result: 'reparacion',
      diagnostics: [DIAG_HW],
      operatorId: OP_USER_A,
    });
    expect(res.ok).toBe(false);
    // REVOKE EXECUTE a service_role (permiso) o guard FORBIDDEN en cuerpo SQL
    if (!res.ok) {
      expect(res.message).toMatch(/FORBIDDEN:.*service_role|permission denied for function workshop_operate_batch_tx/i);
    }
  });

  it('G2: rechaza rol no autorizado (usuario sin user_roles)', async () => {
    await asUser(admin, OP_USER_NONE);
    const res = await callOperate(admin, {
      seriesIds: [SERIES_A],
      action: 'DIAGNÓSTICO INICIAL COMPLETADO',
      result: 'reparacion',
      diagnostics: [DIAG_HW],
      operatorId: OP_USER_NONE,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.message).toMatch(/FORBIDDEN: insufficient role/i);
  });

  // --- G1 ---
  it('G1: reacondicionado-only permite reacondicionado', async () => {
    await asUser(admin, OP_USER_A);
    const res = await callOperate(admin, {
      seriesIds: [SERIES_A],
      action: 'DIAGNÓSTICO INICIAL COMPLETADO',
      result: 'reacondicionado',
      diagnostics: [DIAG_REAC],
      operatorId: OP_USER_A,
    });
    expect(res.ok).toBe(true);
    await asSuperuser();
    const st = await admin.query<{ current_status: string }>(
      'SELECT current_status FROM series WHERE id = $1',
      [SERIES_A],
    );
    expect(st.rows[0].current_status).toBe('ready_to_dispatch');
  });

  it('G1: mezcla reac-only + hardware rechaza reacondicionado', async () => {
    await asUser(admin, OP_USER_A);
    const res = await callOperate(admin, {
      seriesIds: [SERIES_A],
      action: 'DIAGNÓSTICO INICIAL COMPLETADO',
      result: 'reacondicionado',
      diagnostics: [DIAG_REAC, DIAG_HW],
      operatorId: OP_USER_A,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.message).toMatch(/TRANSITION_NOT_ALLOWED/);
  });

  it('G1: allowed_outcomes vacío default no permite reacondicionado', async () => {
    await asUser(admin, OP_USER_A);
    const res = await callOperate(admin, {
      seriesIds: [SERIES_A],
      action: 'DIAGNÓSTICO INICIAL COMPLETADO',
      result: 'reacondicionado',
      diagnostics: [DIAG_EMPTY],
      operatorId: OP_USER_A,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.message).toMatch(/TRANSITION_NOT_ALLOWED/);
  });

  it('G1: reparación obligatoria mapeada en catálogo', async () => {
    await seedSeries(admin, SERIES_A, 'in_qc', { diagnostics: [DIAG_HW] });
    await asUser(admin, OP_USER_A);
    const bad = await callOperate(admin, {
      seriesIds: [SERIES_A],
      action: 'REPARACIÓN COMPLETADA',
      result: 'control_calidad',
      diagnostics: [REPAIR_BAD],
      operatorId: OP_USER_A,
    });
    expect(bad.ok).toBe(false);

    const good = await callOperate(admin, {
      seriesIds: [SERIES_A],
      action: 'REPARACIÓN COMPLETADA',
      result: 'control_calidad',
      diagnostics: [REPAIR_OK],
      operatorId: OP_USER_A,
    });
    expect(good.ok).toBe(true);
  });

  // --- G3 ---
  it('G3: transición válida actualiza serie y crea auditoría 1:1', async () => {
    await asUser(admin, OP_USER_A);
    const res = await callOperate(admin, {
      seriesIds: [SERIES_A],
      action: 'DIAGNÓSTICO INICIAL COMPLETADO',
      result: 'reparacion',
      diagnostics: [DIAG_HW],
      operatorId: OP_USER_A,
    });
    expect(res.ok).toBe(true);
    await asSuperuser();
    const st = await admin.query(`SELECT current_status FROM series WHERE id = $1`, [SERIES_A]);
    expect(st.rows[0].current_status).toBe('in_qc');
    const audits = await admin.query(
      `SELECT count(*)::int AS n FROM erp_audit_logs WHERE record_id = $1 AND action = $2`,
      [SERIES_A, 'DIAGNÓSTICO INICIAL COMPLETADO'],
    );
    expect(audits.rows[0].n).toBe(1);
  });

  it('G3: fallo forzado en auditoría revierte el estado', async () => {
    await admin.query('RESET ROLE');
    await admin.query(`
      CREATE OR REPLACE FUNCTION public._force_audit_fail()
      RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.user_agent = 'rpc/workshop_operate_batch_tx' THEN
          RAISE EXCEPTION 'FORCED_AUDIT_FAIL';
        END IF;
        RETURN NEW;
      END $$;
      DROP TRIGGER IF EXISTS trg_force_audit_fail ON public.erp_audit_logs;
      CREATE TRIGGER trg_force_audit_fail
        BEFORE INSERT ON public.erp_audit_logs
        FOR EACH ROW EXECUTE PROCEDURE public._force_audit_fail();
    `);

    await asUser(admin, OP_USER_A);
    const res = await callOperate(admin, {
      seriesIds: [SERIES_A],
      action: 'DIAGNÓSTICO INICIAL COMPLETADO',
      result: 'reparacion',
      diagnostics: [DIAG_HW],
      operatorId: OP_USER_A,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.message).toMatch(/FORCED_AUDIT_FAIL/);

    await admin.query('RESET ROLE');
    const st = await admin.query(`SELECT current_status FROM series WHERE id = $1`, [SERIES_A]);
    expect(st.rows[0].current_status).toBe('in_workshop');
    const audits = await admin.query(`SELECT count(*)::int AS n FROM erp_audit_logs`);
    expect(audits.rows[0].n).toBe(0);
    const idem = await admin.query(`SELECT count(*)::int AS n FROM workshop_operate_idempotency`);
    expect(idem.rows[0].n).toBe(0);

    await admin.query(`
      DROP TRIGGER IF EXISTS trg_force_audit_fail ON public.erp_audit_logs;
      DROP FUNCTION IF EXISTS public._force_audit_fail();
    `);
  });

  it('G3: lote con serie en estado inválido no deja cambios parciales', async () => {
    await seedSeries(admin, SERIES_B, 'in_qc');
    await asUser(admin, OP_USER_A);
    const res = await callOperate(admin, {
      seriesIds: [SERIES_A, SERIES_B],
      action: 'DIAGNÓSTICO INICIAL COMPLETADO',
      result: 'reparacion',
      diagnostics: [DIAG_HW],
      operatorId: OP_USER_A,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.message).toMatch(/CONFLICT/);

    await admin.query('RESET ROLE');
    const rows = await admin.query<{ id: string; current_status: string }>(
      `SELECT id::text, current_status FROM series WHERE id = ANY($1::uuid[]) ORDER BY id`,
      [[SERIES_A, SERIES_B]],
    );
    expect(rows.rows.find((r) => r.id === SERIES_A)?.current_status).toBe('in_workshop');
    expect(rows.rows.find((r) => r.id === SERIES_B)?.current_status).toBe('in_qc');
    const audits = await admin.query(`SELECT count(*)::int AS n FROM erp_audit_logs`);
    expect(audits.rows[0].n).toBe(0);
  });

  // --- G4 idempotencia + concurrencia ---
  it('G4: reintento idéntico con misma clave no duplica auditoría', async () => {
    await asUser(admin, OP_USER_A);
    const args = {
      seriesIds: [SERIES_A],
      action: 'DIAGNÓSTICO INICIAL COMPLETADO',
      result: 'reparacion' as const,
      diagnostics: [DIAG_HW],
      operatorId: OP_USER_A,
      idempotencyKey: IDEM_1,
    };
    const first = await callOperate(admin, args);
    expect(first.ok).toBe(true);
    const second = await callOperate(admin, args);
    expect(second.ok).toBe(true);
    if (first.ok && second.ok) {
      expect(second.data).toEqual(first.data);
    }
    await asSuperuser();
    const audits = await admin.query(`SELECT count(*)::int AS n FROM erp_audit_logs`);
    expect(audits.rows[0].n).toBe(1);
  });

  it('G4: misma clave con parámetros distintos → CONFLICT', async () => {
    await asUser(admin, OP_USER_A);
    const first = await callOperate(admin, {
      seriesIds: [SERIES_A],
      action: 'DIAGNÓSTICO INICIAL COMPLETADO',
      result: 'reparacion',
      diagnostics: [DIAG_HW],
      operatorId: OP_USER_A,
      idempotencyKey: IDEM_2,
    });
    expect(first.ok).toBe(true);

    await asSuperuser();
    await seedSeries(admin, SERIES_A, 'in_workshop');
    await asUser(admin, OP_USER_A);
    const second = await callOperate(admin, {
      seriesIds: [SERIES_A],
      action: 'DIAGNÓSTICO INICIAL COMPLETADO',
      result: 'l3',
      diagnostics: [DIAG_HW],
      operatorId: OP_USER_A,
      idempotencyKey: IDEM_2,
    });
    expect(second.ok).toBe(false);
    if (!second.ok) expect(second.message).toMatch(/CONFLICT: idempotency/);
  });

  it('G4: dos sesiones — segunda ve CONFLICT por estado obsoleto', async () => {
    await asUser(admin, OP_USER_A);
    const first = await callOperate(admin, {
      seriesIds: [SERIES_A],
      action: 'DIAGNÓSTICO INICIAL COMPLETADO',
      result: 'reparacion',
      diagnostics: [DIAG_HW],
      operatorId: OP_USER_A,
    });
    expect(first.ok).toBe(true);

    await asUser(aux, OP_USER_B);
    const second = await callOperate(aux, {
      seriesIds: [SERIES_A],
      action: 'DIAGNÓSTICO INICIAL COMPLETADO',
      result: 'l3',
      diagnostics: [DIAG_HW],
      operatorId: OP_USER_B,
    });
    expect(second.ok).toBe(false);
    if (!second.ok) expect(second.message).toMatch(/CONFLICT/);

    await admin.query('RESET ROLE');
    const audits = await admin.query(`SELECT count(*)::int AS n FROM erp_audit_logs`);
    expect(audits.rows[0].n).toBe(1);
  });

  it('G4: dos sesiones misma idempotency key — una confirma, reintento retorna mismo resultado', async () => {
    const key = '40000000-0000-4000-8000-0000000000c9';
    await asUser(admin, OP_USER_A);
    const first = await callOperate(admin, {
      seriesIds: [SERIES_A],
      action: 'DIAGNÓSTICO INICIAL COMPLETADO',
      result: 'reparacion',
      diagnostics: [DIAG_HW],
      operatorId: OP_USER_A,
      idempotencyKey: key,
    });
    expect(first.ok).toBe(true);

    await asUser(aux, OP_USER_A);
    const second = await callOperate(aux, {
      seriesIds: [SERIES_A],
      action: 'DIAGNÓSTICO INICIAL COMPLETADO',
      result: 'reparacion',
      diagnostics: [DIAG_HW],
      operatorId: OP_USER_A,
      idempotencyKey: key,
    });
    expect(second.ok).toBe(true);
    if (first.ok && second.ok) expect(second.data).toEqual(first.data);

    await admin.query('RESET ROLE');
    const audits = await admin.query(`SELECT count(*)::int AS n FROM erp_audit_logs`);
    expect(audits.rows[0].n).toBe(1);
  });

  it('G5: replay con serie ya en destino (post-commit timeout) — misma key, sin audit extra', async () => {
    const key = '40000000-0000-4000-8000-0000000000d5';
    await asUser(admin, OP_USER_A);
    const first = await callOperate(admin, {
      seriesIds: [SERIES_A],
      action: 'DIAGNÓSTICO INICIAL COMPLETADO',
      result: 'reparacion',
      diagnostics: [DIAG_HW],
      operatorId: OP_USER_A,
      idempotencyKey: key,
    });
    expect(first.ok).toBe(true);

    await asSuperuser();
    const st = await admin.query(
      `SELECT current_status FROM series WHERE id = $1`,
      [SERIES_A],
    );
    expect(st.rows[0].current_status).toBe('in_qc');

    await asUser(aux, OP_USER_A);
    const replay = await callOperate(aux, {
      seriesIds: [SERIES_A],
      action: 'DIAGNÓSTICO INICIAL COMPLETADO',
      result: 'reparacion',
      diagnostics: [DIAG_HW],
      operatorId: OP_USER_A,
      idempotencyKey: key,
    });
    expect(replay.ok).toBe(true);
    if (first.ok && replay.ok) expect(replay.data).toEqual(first.data);

    await admin.query('RESET ROLE');
    const audits = await admin.query(`SELECT count(*)::int AS n FROM erp_audit_logs`);
    expect(audits.rows[0].n).toBe(1);
  });
});
