/**
 * Fixtures mínimos Taller — solo DB aislada 54332.
 */
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js';
import { ensureMinimalCatalog } from './incident-qa-catalog.ts';

export const QA_DIAG_REAC = '10000000-0000-4000-8000-0000000000d1';
export const QA_DIAG_HW = '10000000-0000-4000-8000-0000000000d2';
export const QA_REPAIR_OK = '20000000-0000-4000-8000-0000000000e1';
export const QA_REPAIR_BAD = '20000000-0000-4000-8000-0000000000e2';

export async function ensureWorkshopCatalog(pg: Client) {
  await pg.query(
    `INSERT INTO public.cat_diagnostics (id, name, allowed_outcomes) VALUES
      ($1, 'FRIZADO', ARRAY['reacondicionado']::text[]),
      ($2, 'NO ENCIENDE', ARRAY['reparacion','l3']::text[]),
      ($3, 'SIN CONFIG', NULL)
    ON CONFLICT (id) DO UPDATE SET allowed_outcomes = EXCLUDED.allowed_outcomes, name = EXCLUDED.name`,
    [QA_DIAG_REAC, QA_DIAG_HW, '10000000-0000-4000-8000-0000000000d3'],
  );
  await pg.query(
    `INSERT INTO public.cat_repairs (id, name) VALUES ($1,'Cambio board'), ($2,'Otra')
     ON CONFLICT (id) DO NOTHING`,
    [QA_REPAIR_OK, QA_REPAIR_BAD],
  );
  await pg.query(
    `INSERT INTO public.cat_diagnostic_repairs (diagnostic_id, repair_id) VALUES ($1,$2)
     ON CONFLICT DO NOTHING`,
    [QA_DIAG_HW, QA_REPAIR_OK],
  );
}

/** PostgREST en stack aislado a veces no tiene GRANT SELECT para service_role (loadUserAuthz). */
export async function ensureAuthzReadGrantsForQa(pg: Client) {
  /** Stack aislado local: service_role vía PostgREST sin GRANT heredados (prod no aplica aquí). */
  await pg.query(`GRANT USAGE ON SCHEMA public TO service_role`);
  await pg.query(`GRANT SELECT ON ALL TABLES IN SCHEMA public TO service_role`);
}

export async function disableLabGateForQa(pg: Client) {
  await pg.query(`SELECT set_config('lab_gate.qa_tx', '1', false)`).catch(() => undefined);
  await pg.query(`SELECT public.lab_gate_qa_set_transactional_authorized(false)`).catch(() => undefined);
  await pg.query(
    `UPDATE public.lab_gate_settings
     SET general_obligation_enabled = false, enforcement_mode = 'advisory'
     WHERE is_active`,
  ).catch(() => undefined);
}

export type WorkshopSeed = {
  seriesId: string;
  serviceOrderId: string;
  serial: string;
  receptionId: string;
};

export async function seedWorkshopSeries(
  pg: Client,
  status: 'in_workshop' | 'in_qc' | 'ready_to_dispatch' | 'in_validation',
  opts?: { diagnostics?: string[]; repairs?: string[] },
): Promise<WorkshopSeed> {
  await ensureMinimalCatalog(pg);
  await ensureWorkshopCatalog(pg);
  const receptionId = randomUUID();
  const serviceOrderId = randomUUID();
  const seriesId = randomUUID();
  const serial = `QA-WS-${Date.now().toString().slice(-8)}`;
  const { brandId, modelId } = await ensureMinimalCatalog(pg);

  await pg.query(
    `INSERT INTO public.receptions (id, guide_number, status, source, version)
     VALUES ($1, $2, 'CLASIFICADA', 'cac', 1)`,
    [receptionId, `QA-WS-G-${Date.now()}`],
  );
  await pg.query(
    `INSERT INTO public.service_orders (id, reception_id, main_serial, status, model_id, brand_id)
     VALUES ($1, $2, $3, 'INGRESADO', $4, $5)`,
    [serviceOrderId, receptionId, serial, modelId, brandId],
  );
  await pg.query(
    `INSERT INTO public.series (
       id, serial_number, service_order_id, current_status, brand_id, model_id,
       current_diagnostics, current_repairs
     ) VALUES ($1,$2,$3,$4,$5,$6,$7::uuid[],$8::uuid[])`,
    [
      seriesId,
      serial,
      serviceOrderId,
      status,
      brandId,
      modelId,
      opts?.diagnostics ?? [],
      opts?.repairs ?? [],
    ],
  );
  if (status === 'in_workshop') {
    await pg.query(
      `INSERT INTO public.erp_audit_logs (record_id, action, module, table_name, severity, created_at)
       VALUES ($1, 'INGRESO A TALLER', 'Taller', 'series', 'INFO'::public.audit_severity, now())`,
      [seriesId],
    );
  }
  return { seriesId, serviceOrderId, serial, receptionId };
}

export async function cleanupWorkshopQa(pg: Client, seriesId: string) {
  await pg.query(`DELETE FROM workshop_operate_idempotency WHERE idempotency_key::text LIKE 'qa-ws-%'`);
  await pg.query(`DELETE FROM erp_audit_logs WHERE record_id = $1`, [seriesId]);
  await pg.query(`DELETE FROM domain_events WHERE aggregate_id = $1`, [seriesId]).catch(() => undefined);
  await pg.query(`DELETE FROM series WHERE id = $1`, [seriesId]);
}

const WORKSHOP_ERP_MODULES = [
  'Taller',
  'Taller · Diagnóstico',
  'Taller · Reparación',
  'Taller · Reacondicionado',
  'Taller · Control de Calidad',
  'Taller · L3 (Avanzado)',
  'Taller · SCRAPS',
  'Taller · Retornar a Bodega',
  'Taller · Esperando Partes',
];

export async function grantWorkshopQaPermissions(pg: Client, roleId: string) {
  for (const moduleName of WORKSHOP_ERP_MODULES) {
    await pg.query(
      `INSERT INTO public.erp_role_permissions (
         role_id, module_name, can_view, can_create, can_edit, can_delete, can_approve, can_export
       ) VALUES ($1, $2, true, true, true, true, true, true)
       ON CONFLICT (role_id, module_name) DO UPDATE SET
         can_view = true, can_create = true, can_edit = true, can_delete = true, can_approve = true, can_export = true`,
      [roleId, moduleName],
    );
  }
}

export async function createWorkshopOperator(
  apiUrl: string,
  serviceKey: string,
  pg: Client,
  role: 'admin' | 'tecnico' | 'qc' = 'admin',
): Promise<{ session: Session; userId: string; email: string }> {
  const admin = createClient(apiUrl, serviceKey, { auth: { persistSession: false } });
  const email = `qa-ws-${role}-${Date.now()}@isolated.test`;
  const password = 'Qa-Workshop-P1-9!';
  const { data: u, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error || !u.user) throw error ?? new Error('createUser');
  await pg.query(
    `INSERT INTO public.profiles (id, email, full_name, is_active)
     VALUES ($1,$2,$3,true) ON CONFLICT (id) DO UPDATE SET is_active = true`,
    [u.user.id, email, `QA ${role}`],
  );
  const pos = await pg.query<{ id: string }>(
    `SELECT id::text FROM public.hr_positions WHERE name = 'GERENTE GENERAL' LIMIT 1`,
  );
  const roleId = pos.rows[0]?.id ?? null;
  if (roleId) {
    await pg.query(
      `INSERT INTO public.user_roles (user_id, role, role_id) VALUES ($1,$2::public.app_role,$3::uuid)
       ON CONFLICT (user_id, role) DO UPDATE SET role_id = EXCLUDED.role_id`,
      [u.user.id, role, roleId],
    );
    await grantWorkshopQaPermissions(pg, roleId);
  } else {
    await pg.query(
      `INSERT INTO public.user_roles (user_id, role) VALUES ($1,$2::public.app_role)
       ON CONFLICT (user_id, role) DO NOTHING`,
      [u.user.id, role],
    );
  }
  const anonKey = process.env.ISOLATED_SUPABASE_ANON_KEY ?? '';
  const auth = createClient(apiUrl, anonKey, { auth: { persistSession: false } });
  const { data: s, error: si } = await auth.auth.signInWithPassword({ email, password });
  if (si || !s.session) throw si ?? new Error('signIn');
  return { session: s.session, userId: u.user.id, email };
}

export async function sqlReconcile(pg: Client, seriesId: string, action: string) {
  const st = await pg.query<{ current_status: string }>(
    `SELECT current_status::text FROM series WHERE id = $1`,
    [seriesId],
  );
  const aud = await pg.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM erp_audit_logs WHERE record_id = $1 AND action = $2`,
    [seriesId, action],
  );
  const ev = await pg.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM domain_events WHERE aggregate_id = $1`,
    [seriesId],
  ).catch(() => ({ rows: [{ n: 0 }] }));
  const idem = await pg.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM workshop_operate_idempotency WHERE operator_id IS NOT NULL`,
  );
  return {
    status: st.rows[0]?.current_status ?? null,
    auditForAction: aud.rows[0]?.n ?? 0,
    domainEvents: ev.rows[0]?.n ?? 0,
    idempotencyRows: idem.rows[0]?.n ?? 0,
  };
}

export function assertNotProd(url: string, dbUrl: string) {
  if (/gpvocfptmsskgfpacadl/i.test(url) || /gpvocfptmsskgfpacadl/i.test(dbUrl)) {
    throw new Error('BLOCKED: production marker');
  }
  if (!/127\.0\.0\.1:54331/.test(url)) {
    throw new Error(`BLOCKED: expected isolated API, got ${url}`);
  }
}

export async function rpc289Present(pg: Client): Promise<boolean> {
  const r = await pg.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM pg_proc p
     JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname = 'workshop_operate_batch_tx'`,
  );
  return (r.rows[0]?.n ?? 0) >= 1;
}