/**
 * Harness PostgreSQL efímero para certificar workshop_operate_batch_tx (G1–G4).
 * No usa el proyecto productivo Supabase. Binarios: C:\\BioTime\\pgsql (mismo patrón recepción).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Client } from 'pg';
import { startEphemeralPostgres, type EphemeralPg } from '@/modules/recepcion/server/classifyEphemeralPostgres';

export const OP_USER_A = '90000000-0000-4000-8000-0000000000a1';
export const OP_USER_B = '90000000-0000-4000-8000-0000000000a2';
export const OP_USER_NONE = '90000000-0000-4000-8000-0000000000a3';
export const DIAG_REAC = '10000000-0000-4000-8000-0000000000d1';
export const DIAG_HW = '10000000-0000-4000-8000-0000000000d2';
export const DIAG_EMPTY = '10000000-0000-4000-8000-0000000000d3';
export const REPAIR_OK = '20000000-0000-4000-8000-0000000000e1';
export const REPAIR_BAD = '20000000-0000-4000-8000-0000000000e2';
export const SERIES_A = '30000000-0000-4000-8000-0000000000f1';
export const SERIES_B = '30000000-0000-4000-8000-0000000000f2';

export async function startWorkshopOperatePg(): Promise<EphemeralPg> {
  return startEphemeralPostgres('C:\\tmp\\tc-erp-workshop-operate-');
}

export async function installWorkshopOperateSchema(client: Client): Promise<void> {
  await client.query(`
    DO $$ BEGIN
      CREATE ROLE authenticated;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END $$;
    DO $$ BEGIN
      CREATE ROLE service_role;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END $$;
    DO $$ BEGIN
      CREATE ROLE anon;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END $$;

    GRANT authenticated TO postgres;
    GRANT service_role TO postgres;
    GRANT anon TO postgres;

    CREATE SCHEMA IF NOT EXISTS auth;

    CREATE OR REPLACE FUNCTION auth.jwt() RETURNS jsonb
    LANGUAGE sql STABLE AS $$
      SELECT NULLIF(current_setting('request.jwt.claims', true), '')::jsonb
    $$;

    CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid
    LANGUAGE sql STABLE AS $$
      SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;

    DO $$ BEGIN
      CREATE TYPE public.app_role AS ENUM (
        'admin', 'supervisor', 'tecnico', 'qc', 'bodega', 'receptor_px', 'receptor_cac'
      );
    EXCEPTION WHEN duplicate_object THEN NULL;
    END $$;

    DO $$ BEGIN
      CREATE TYPE public.audit_severity AS ENUM ('INFO', 'WARNING', 'ERROR', 'CRITICAL');
    EXCEPTION WHEN duplicate_object THEN NULL;
    END $$;

    DO $$ BEGIN
      CREATE TYPE public.series_status AS ENUM (
        'in_workshop',
        'in_qc',
        'in_validation',
        'ready_to_dispatch',
        'in_control_warehouse',
        'irreparable',
        'in_central_warehouse',
        'waiting_parts'
      );
    EXCEPTION WHEN duplicate_object THEN NULL;
    END $$;

    CREATE TABLE IF NOT EXISTS public.user_roles (
      user_id uuid PRIMARY KEY,
      role public.app_role NOT NULL
    );

    CREATE TABLE IF NOT EXISTS public.series (
      id uuid PRIMARY KEY,
      serial_number text NOT NULL,
      service_order_id uuid,
      current_status public.series_status NOT NULL,
      current_diagnostics uuid[] NOT NULL DEFAULT '{}',
      current_repairs uuid[] NOT NULL DEFAULT '{}',
      updated_at timestamptz NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS public.cat_diagnostics (
      id uuid PRIMARY KEY,
      name text NOT NULL,
      allowed_outcomes text[]
    );

    CREATE TABLE IF NOT EXISTS public.cat_repairs (
      id uuid PRIMARY KEY,
      name text NOT NULL
    );

    CREATE TABLE IF NOT EXISTS public.cat_diagnostic_repairs (
      diagnostic_id uuid NOT NULL REFERENCES public.cat_diagnostics(id),
      repair_id uuid NOT NULL REFERENCES public.cat_repairs(id),
      PRIMARY KEY (diagnostic_id, repair_id)
    );

    CREATE TABLE IF NOT EXISTS public.erp_audit_logs (
      id bigserial PRIMARY KEY,
      user_id uuid,
      user_role text,
      module text,
      table_name text,
      record_id text,
      action text,
      severity public.audit_severity,
      new_values jsonb,
      user_agent text,
      created_at timestamptz NOT NULL DEFAULT now()
    );

    CREATE OR REPLACE FUNCTION public.app_is_admin() RETURNS boolean
    LANGUAGE sql STABLE AS $$
      SELECT EXISTS (
        SELECT 1 FROM public.user_roles ur
        WHERE ur.user_id = auth.uid() AND ur.role = 'admin'::public.app_role
      );
    $$;

    CREATE OR REPLACE FUNCTION public.app_has_role(p_role public.app_role) RETURNS boolean
    LANGUAGE sql STABLE AS $$
      SELECT EXISTS (
        SELECT 1 FROM public.user_roles ur
        WHERE ur.user_id = auth.uid() AND ur.role = p_role
      );
    $$;

    CREATE OR REPLACE FUNCTION public.app_assert_any_role(VARIADIC p_roles public.app_role[])
    RETURNS void
    LANGUAGE plpgsql
    STABLE
    SECURITY DEFINER
    SET search_path = public
    AS $fn$
    DECLARE
      jwt_role text := coalesce(auth.jwt() ->> 'role', '');
      allowed boolean := false;
      r public.app_role;
    BEGIN
      IF jwt_role = 'service_role' THEN
        RETURN;
      END IF;
      IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'FORBIDDEN: authentication required' USING ERRCODE = '42501';
      END IF;
      IF public.app_is_admin() THEN
        RETURN;
      END IF;
      FOREACH r IN ARRAY p_roles LOOP
        IF public.app_has_role(r) THEN
          allowed := true;
          EXIT;
        END IF;
      END LOOP;
      IF NOT allowed THEN
        RAISE EXCEPTION 'FORBIDDEN: insufficient role (required %)', p_roles
          USING ERRCODE = '42501';
      END IF;
    END;
    $fn$;
  `);

  const migrationPath = join(process.cwd(), 'supabase', 'migrations', '289_workshop_operate_batch_tx.sql');
  const sql = readFileSync(migrationPath, 'utf8');
  await client.query(sql);
}

export async function seedWorkshopOperateCatalog(client: Client): Promise<void> {
  await client.query(
    `INSERT INTO public.cat_diagnostics (id, name, allowed_outcomes) VALUES
      ($1, 'FRIZADO', ARRAY['reacondicionado']::text[]),
      ($2, 'NO ENCIENDE', ARRAY['reparacion', 'l3']::text[]),
      ($3, 'SIN CONFIG', NULL)
    ON CONFLICT (id) DO UPDATE SET
      name = EXCLUDED.name,
      allowed_outcomes = EXCLUDED.allowed_outcomes`,
    [DIAG_REAC, DIAG_HW, DIAG_EMPTY],
  );
  await client.query(
    `INSERT INTO public.cat_repairs (id, name) VALUES
      ($1, 'Cambio board'),
      ($2, 'Reparacion no mapeada')
    ON CONFLICT (id) DO NOTHING`,
    [REPAIR_OK, REPAIR_BAD],
  );
  await client.query(
    `INSERT INTO public.cat_diagnostic_repairs (diagnostic_id, repair_id) VALUES ($1, $2)
     ON CONFLICT DO NOTHING`,
    [DIAG_HW, REPAIR_OK],
  );
  await client.query(
    `INSERT INTO public.user_roles (user_id, role) VALUES
      ($1, 'tecnico'::public.app_role),
      ($2, 'tecnico'::public.app_role)
    ON CONFLICT (user_id) DO UPDATE SET role = EXCLUDED.role`,
    [OP_USER_A, OP_USER_B],
  );
}

export async function resetWorkshopOperateData(client: Client): Promise<void> {
  await client.query('TRUNCATE public.erp_audit_logs RESTART IDENTITY');
  await client.query('TRUNCATE public.workshop_operate_idempotency');
  await client.query('TRUNCATE public.series');
}

export async function seedSeries(
  client: Client,
  id: string,
  status: string,
  opts: { diagnostics?: string[]; serviceOrderId?: string | null } = {},
): Promise<void> {
  await client.query(
    `INSERT INTO public.series (
       id, serial_number, service_order_id, current_status, current_diagnostics
     ) VALUES ($1, $2, $3, $4, $5::uuid[])
     ON CONFLICT (id) DO UPDATE SET
       current_status = EXCLUDED.current_status,
       current_diagnostics = EXCLUDED.current_diagnostics,
       service_order_id = EXCLUDED.service_order_id`,
    [
      id,
      `SN-${id.slice(-4)}`,
      opts.serviceOrderId ?? null,
      status,
      opts.diagnostics ?? [],
    ],
  );
}

export async function setAuthSession(
  client: Client,
  userId: string | null,
  role: 'authenticated' | 'service_role' | 'anon' = 'authenticated',
): Promise<void> {
  if (role === 'service_role') {
    await client.query('SET ROLE service_role');
  } else if (role === 'anon') {
    await client.query('SET ROLE anon');
  } else {
    await client.query('SET ROLE authenticated');
  }

  if (userId) {
    await client.query(`SELECT set_config('request.jwt.claim.sub', $1, false)`, [userId]);
    await client.query(`SELECT set_config('request.jwt.claims', $1, false)`, [
      JSON.stringify({ sub: userId, role }),
    ]);
  } else {
    await client.query(`SELECT set_config('request.jwt.claim.sub', '', false)`);
    await client.query(`SELECT set_config('request.jwt.claims', $1, false)`, [
      JSON.stringify({ role }),
    ]);
  }
}

export async function callOperate(
  client: Client,
  args: {
    seriesIds: string[];
    action: string;
    result: string;
    diagnostics?: string[];
    notes?: string;
    operatorId?: string | null;
    idempotencyKey?: string | null;
  },
): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; message: string }> {
  try {
    const res = await client.query<{ workshop_operate_batch_tx: Record<string, unknown> }>(
      `SELECT public.workshop_operate_batch_tx(
         $1::uuid[], $2::text, $3::text, $4::text, $5::text[], $6::uuid, $7::text, $8::uuid
       ) AS workshop_operate_batch_tx`,
      [
        args.seriesIds,
        args.action,
        args.result,
        args.notes ?? '',
        args.diagnostics ?? [],
        args.operatorId ?? null,
        'Op Test',
        args.idempotencyKey ?? null,
      ],
    );
    return { ok: true, data: res.rows[0].workshop_operate_batch_tx };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, message };
  }
}
