/**
 * Seed aislado DSP-PALLET — cliente, equipo listo, usuario bodega (sin prod).
 */
import { createClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { assertNotProd } from './workshop-idempotency-fixtures.ts';
import { ensureMinimalCatalog, QA_BRAND_ID, QA_MODEL_ID } from './incident-qa-catalog.ts';

const apiUrl = process.env.ISOLATED_SUPABASE_URL ?? 'http://127.0.0.1:54331';
const serviceKey = process.env.ISOLATED_SUPABASE_SERVICE_ROLE_KEY ?? '';
const dbUrl = process.env.ISOLATED_DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54332/postgres';

const CLIENT_ID = 'c1000000-0000-4000-8000-00000000d501';
const SERIAL = `SNQA${String(Date.now()).slice(-10)}`;
const QA_EMAIL = 'qa-despacho-bodega@isolated.test';
const QA_PASSWORD = 'Qa-Despacho-Pallet-9!';

async function main() {
  assertNotProd(apiUrl, dbUrl);
  if (!serviceKey) throw new Error('ISOLATED_SUPABASE_SERVICE_ROLE_KEY required');

  const pg = new Client({ connectionString: dbUrl });
  await pg.connect();
  const admin = createClient(apiUrl, serviceKey, { auth: { persistSession: false } });

  await ensureMinimalCatalog(pg);

  await pg.query(
    `INSERT INTO public.clients (id, code, name) VALUES ($1,'QA-CL','Cliente QA Tarima')
     ON CONFLICT (id) DO NOTHING`,
    [CLIENT_ID],
  );

  const receptionId = randomUUID();
  const serviceOrderId = randomUUID();
  const seriesId = randomUUID();

  await pg.query(
    `INSERT INTO public.receptions (id, guide_number, status, source, version)
     VALUES ($1, $2, 'CLASIFICADA', 'cac', 1)`,
    [receptionId, `QA-TAR-G-${Date.now()}`],
  );
  await pg.query(
    `INSERT INTO public.service_orders (id, reception_id, main_serial, status, model_id, brand_id, sap_integration_status)
     VALUES ($1, $2, $3, 'INGRESADO', $4, $5, 'Validado SAP')`,
    [serviceOrderId, receptionId, SERIAL, QA_MODEL_ID, QA_BRAND_ID],
  );
  await pg.query(
    `INSERT INTO public.series (
      id, serial_number, service_order_id, current_status, brand_id, model_id, material, valuation, sap_status, current_diagnostics, current_repairs
    ) VALUES ($1,$2,$3,'in_central_warehouse',$4,$5,'MATQA','Valorado SAP','Validado','{}'::uuid[],'{}'::uuid[])
     ON CONFLICT (id) DO UPDATE SET
       current_status = 'in_central_warehouse',
       current_box_id = NULL,
       material = 'MATQA',
       valuation = 'Valorado SAP',
       service_order_id = EXCLUDED.service_order_id`,
    [seriesId, SERIAL, serviceOrderId, QA_BRAND_ID, QA_MODEL_ID],
  );

  await pg.query(`DELETE FROM public.erp_audit_logs WHERE record_id = $1 AND action = 'CONTROL DE CALIDAD COMPLETADO'`, [
    seriesId,
  ]);
  await pg.query(
    `INSERT INTO public.erp_audit_logs (record_id, action, module, table_name, user_role, severity)
     VALUES ($1,'CONTROL DE CALIDAD COMPLETADO','workshop','series','qc','INFO'::public.audit_severity)`,
    [seriesId],
  );

  let userId: string;
  const created = await admin.auth.admin.createUser({
    email: QA_EMAIL,
    password: QA_PASSWORD,
    email_confirm: true,
  });
  if (created.error && /already|exists|registered/i.test(created.error.message)) {
    const listed = await admin.auth.admin.listUsers({ page: 1, perPage: 50 });
    const found = listed.data.users.find((u) => u.email === QA_EMAIL);
    if (!found) throw created.error;
    userId = found.id;
    await admin.auth.admin.updateUserById(userId, { password: QA_PASSWORD });
  } else if (created.error || !created.data.user) {
    throw created.error ?? new Error('createUser');
  } else {
    userId = created.data.user.id;
  }

  await pg.query(
    `INSERT INTO public.profiles (id, email, full_name, is_active)
     VALUES ($1,$2,'QA Bodega Despacho',true)
     ON CONFLICT (id) DO UPDATE SET is_active = true`,
    [userId, QA_EMAIL],
  );
  await pg.query(
    `INSERT INTO public.user_roles (user_id, role) VALUES ($1,'bodega'::public.app_role)
     ON CONFLICT (user_id, role) DO NOTHING`,
    [userId],
  );

  await pg.end();

  const outDir = join(process.cwd(), 'artifacts');
  mkdirSync(outDir, { recursive: true });
  const creds = {
    supabaseApi: apiUrl,
    db: '127.0.0.1:54332',
    project: 'tc-erp-isolated-verify',
    email: QA_EMAIL,
    password: QA_PASSWORD,
    clientId: CLIENT_ID,
    scanToken: SERIAL,
    seriesUuid: seriesId,
    materialSap: 'MATQA',
    valuationBucket: 'VALORADO',
    brandId: QA_BRAND_ID,
    modelId: QA_MODEL_ID,
  };
  writeFileSync(join(outDir, 'dsp-pallet-isolated-credentials.json'), JSON.stringify(creds, null, 2));
  console.log(JSON.stringify(creds, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});