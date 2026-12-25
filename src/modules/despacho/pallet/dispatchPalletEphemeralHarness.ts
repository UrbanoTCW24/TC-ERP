import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Client } from 'pg';
import { startEphemeralPostgres, type EphemeralPg } from '@/modules/recepcion/server/classifyEphemeralPostgres';

export const OP_BODEGA = 'b1000000-0000-4000-8000-0000000000b1';
export const OP_SUP = 'b2000000-0000-4000-8000-0000000000b2';
export const CLIENT_ID = 'c1000000-0000-4000-8000-0000000000c1';
export const BRAND_ID = 'd1000000-0000-4000-8000-0000000000d1';
export const MODEL_ID = 'd2000000-0000-4000-8000-0000000000d2';
export const SERIES_LISTO = 'e1000000-0000-4000-8000-0000000000e1';
export const OS_ID = 'f1000000-0000-4000-8000-0000000000f1';
export const OB_BOX_ID = 'a1000000-0000-4000-8000-0000000000a1';

export async function startDispatchPalletPg(): Promise<EphemeralPg> {
  return startEphemeralPostgres('C:\\tmp\\tc-erp-dispatch-pallet-');
}

export async function installDispatchPalletSchema(client: Client, repoRoot: string): Promise<void> {
  await client.query(`CREATE EXTENSION IF NOT EXISTS pgcrypto;`);
  await client.query(`
    DO $$ BEGIN CREATE ROLE authenticated; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
    DO $$ BEGIN CREATE ROLE service_role; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
    GRANT authenticated TO postgres; GRANT service_role TO postgres;

    CREATE SCHEMA IF NOT EXISTS auth;
    CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid
    LANGUAGE sql STABLE AS $$
      SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;

    DO $$ BEGIN
      CREATE TYPE public.app_role AS ENUM ('admin','supervisor','bodega','tecnico','qc');
    EXCEPTION WHEN duplicate_object THEN NULL; END $$;

    DO $$ BEGIN
      CREATE TYPE public.series_status AS ENUM (
        'in_central_warehouse','in_dispatch_warehouse','dispatched','in_workshop'
      );
    EXCEPTION WHEN duplicate_object THEN NULL; END $$;

    DO $$ BEGIN
      CREATE TYPE public.dispatch_type AS ENUM ('single_box','master_box','unit_pallet');
    EXCEPTION WHEN duplicate_object THEN NULL; END $$;

    DO $$ BEGIN
      CREATE TYPE public.box_status AS ENUM ('open','closed');
    EXCEPTION WHEN duplicate_object THEN NULL; END $$;

    CREATE TABLE IF NOT EXISTS public.profiles (id uuid PRIMARY KEY, full_name text);
    CREATE TABLE IF NOT EXISTS public.user_roles (user_id uuid PRIMARY KEY, role public.app_role NOT NULL);
    CREATE TABLE IF NOT EXISTS public.clients (id uuid PRIMARY KEY, code text, name text);
    CREATE TABLE IF NOT EXISTS public.brands (id uuid PRIMARY KEY, code text, name text);
    CREATE TABLE IF NOT EXISTS public.models (id uuid PRIMARY KEY, brand_id uuid, code text, name text);
    CREATE TABLE IF NOT EXISTS public.service_orders (
      id uuid PRIMARY KEY, series_id uuid, status text, sap_integration_status text
    );
    CREATE TABLE IF NOT EXISTS public.series (
      id uuid PRIMARY KEY,
      serial_number text NOT NULL,
      service_order_id uuid,
      current_status public.series_status NOT NULL,
      current_box_id uuid,
      brand_id uuid,
      model_id uuid,
      material text,
      valuation text,
      sap_status text,
      s2 text, s3 text, s4 text,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS public.boxes (
      id uuid PRIMARY KEY,
      reception_id uuid,
      box_code text,
      brand_id uuid,
      model_id uuid,
      status public.box_status DEFAULT 'open',
      rack_location text
    );
    CREATE TABLE IF NOT EXISTS public.dispatches (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      dispatch_type public.dispatch_type NOT NULL,
      guide_number text,
      dispatched_by uuid,
      dispatched_at timestamptz NOT NULL DEFAULT now(),
      notes text,
      box_id uuid
    );
    CREATE TABLE IF NOT EXISTS public.dispatch_items (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      dispatch_id uuid NOT NULL,
      series_id uuid NOT NULL,
      box_id uuid
    );
    CREATE TABLE IF NOT EXISTS public.erp_audit_logs (
      id bigserial PRIMARY KEY,
      record_id text NOT NULL,
      action text NOT NULL
    );

    CREATE OR REPLACE FUNCTION public.app_assert_any_role(VARIADIC p_roles public.app_role[])
    RETURNS void LANGUAGE plpgsql AS $$
    DECLARE v_uid uuid := auth.uid();
    BEGIN
      IF v_uid IS NULL THEN
        RAISE EXCEPTION 'FORBIDDEN: authentication required';
      END IF;
      IF EXISTS (
        SELECT 1 FROM public.user_roles ur
        WHERE ur.user_id = v_uid AND ur.role = ANY (p_roles)
      ) THEN
        RETURN;
      END IF;
      RAISE EXCEPTION 'FORBIDDEN: role required';
    END;
    $$;
  `);

  for (const file of [
    '341_dispatch_pallet_unit_box_g1.sql',
    '342_dispatch_pallet_rpc_g1.sql',
    '343_dispatch_pallet_g1_foundation.sql',
  ]) {
    let sql = readFileSync(join(repoRoot, 'supabase', 'migrations', file), 'utf8');
    // Postgres <14 (BioTime efímero): EXECUTE FUNCTION → PROCEDURE
    sql = sql.replace(/EXECUTE FUNCTION/gi, 'EXECUTE PROCEDURE');
    await client.query(sql);
  }
}

export async function setAuthSession(
  client: Client,
  userId: string | null,
  role: 'authenticated' | 'service_role' = 'authenticated'
): Promise<void> {
  await client.query(`SET ROLE ${role}`);
  if (userId) {
    await client.query(`SELECT set_config('request.jwt.claim.sub', $1, false)`, [userId]);
    await client.query(`SELECT set_config('request.jwt.claims', $1, false)`, [
      JSON.stringify({ sub: userId, role }),
    ]);
  } else {
    await client.query(`SELECT set_config('request.jwt.claim.sub', '', false)`);
    await client.query(`SELECT set_config('request.jwt.claims', $1, false)`, [JSON.stringify({ role })]);
  }
}

/** Tras setAuthSession: volver a rol de conexión (postgres) para seeds QA directos. */
export async function clearAuthSessionForQaPrep(client: Client): Promise<void> {
  await client.query('RESET ROLE');
  await client.query(`SELECT set_config('request.jwt.claim.sub', '', false)`);
  await client.query(`SELECT set_config('request.jwt.claims', '', false)`);
}

export async function seedDispatchPalletFixtures(client: Client): Promise<void> {
  await client.query(`TRUNCATE public.dispatch_pallet_rpc_idempotency CASCADE`);
  await client.query(`TRUNCATE public.dispatch_pallet_events CASCADE`);
  await client.query(`TRUNCATE public.dispatch_pallet_items CASCADE`);
  await client.query(`TRUNCATE public.dispatch_logistics_reservations CASCADE`);
  await client.query(`TRUNCATE public.dispatch_pallets CASCADE`);
  await client.query(`TRUNCATE public.erp_audit_logs CASCADE`);
  await client.query(`DELETE FROM public.series`);
  await client.query(`DELETE FROM public.service_orders`);
  await client.query(`DELETE FROM public.boxes`);
  await client.query(`DELETE FROM public.models`);
  await client.query(`DELETE FROM public.brands`);
  await client.query(`DELETE FROM public.clients`);
  await client.query(`DELETE FROM public.user_roles`);
  await client.query(`DELETE FROM public.profiles`);

  await client.query(
    `INSERT INTO public.profiles (id, full_name) VALUES ($1,'Bodega QA'),($2,'Supervisor QA')`,
    [OP_BODEGA, OP_SUP]
  );
  await client.query(
    `INSERT INTO public.user_roles (user_id, role) VALUES ($1,'bodega'),($2,'supervisor')`,
    [OP_BODEGA, OP_SUP]
  );
  await client.query(
    `INSERT INTO public.clients (id,code,name) VALUES ($1,'CL','Cliente QA')`,
    [CLIENT_ID]
  );
  await client.query(
    `INSERT INTO public.brands (id,code,name) VALUES ($1,'BR','Marca QA')`,
    [BRAND_ID]
  );
  await client.query(
    `INSERT INTO public.models (id,brand_id,code,name) VALUES ($1,$2,'MD','Modelo QA')`,
    [MODEL_ID, BRAND_ID]
  );
  await client.query(
    `INSERT INTO public.service_orders (id,series_id,status,sap_integration_status) VALUES ($1,$2,'open','Validado SAP')`,
    [OS_ID, SERIES_LISTO]
  );
  await client.query(
    `INSERT INTO public.series (
      id, serial_number, service_order_id, current_status, brand_id, model_id, material, valuation, sap_status
    ) VALUES ($1,'SN1234567890123',$2,'in_central_warehouse',$3,$4,'MATQA','Valorado SAP','Validado')`,
    [SERIES_LISTO, OS_ID, BRAND_ID, MODEL_ID]
  );
  await client.query(
    `INSERT INTO public.erp_audit_logs (record_id, action) VALUES ($1,'CONTROL DE CALIDAD COMPLETADO')`,
    [SERIES_LISTO]
  );
  await client.query(
    `INSERT INTO public.boxes (id, box_code, rack_location, status) VALUES ($1,'OB-000001','OUTBOUND','open')`,
    [OB_BOX_ID]
  );
}