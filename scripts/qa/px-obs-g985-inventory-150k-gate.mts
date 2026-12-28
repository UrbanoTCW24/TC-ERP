/**
 * Inventario G985 ≥150k filas — muestreo de lookup PX obsoleto (sin rebuild pipeline G985).
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import { randomUUID } from 'node:crypto';

const TARGET = Number(process.env.PX_OBS_G985_INVENTORY_ROWS ?? '150000');
const SAMPLES = Number(process.env.PX_OBS_G985_LOOKUP_SAMPLES ?? '25');
const DB_URL =
  process.env.ISOLATED_DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54332/postgres';
const OUT = join(process.cwd(), 'artifacts', 'px-obs-g985', 'inventory-150k-gate.json');

async function main() {
  mkdirSync(join(OUT, '..'), { recursive: true });
  const client = new pg.Client({ connectionString: DB_URL });
  await client.connect();
  const t0 = Date.now();

  const { rows: cnt } = await client.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM public.sap_g985_serial_inventory`,
  );
  let total = cnt[0]?.n ?? 0;

  if (total < TARGET) {
    const jobId = randomUUID();
    const cred = readFileSync(join(process.cwd(), '.local', 'qa-isolated-login.credentials'), 'utf8');
    const email = /^EMAIL=(.+)$/m.exec(cred)?.[1]?.trim();
    const { rows: u } = await client.query<{ id: string }>(
      `SELECT id FROM auth.users WHERE email = $1 LIMIT 1`,
      [email],
    );
    const userId = u[0]?.id;
    if (!userId) throw new Error('QA user missing for job seed');
    await client.query(
      `INSERT INTO public.sap_import_jobs (id, created_by, file_name, storage_path, status, stage)
       VALUES ($1::uuid, $2::uuid, $3, $4, 'completed', 'completed')`,
      [jobId, userId, 'px-obs-150k-gate.xlsx', 'qa/px-obs-150k-gate.xlsx'],
    );
    const need = TARGET - total;
    await client.query(
      `INSERT INTO public.sap_g985_serial_inventory (serial_normalized, material, valuation, snapshot_job_id)
       SELECT 'PX150K' || lpad(gs::text, 9, '0'), 'M-150K', 'V-150K', $1::uuid
       FROM generate_series(1, $2::int) gs
       ON CONFLICT (serial_normalized) DO NOTHING`,
      [jobId, need],
    );
    const { rows: c2 } = await client.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM public.sap_g985_serial_inventory`,
    );
    total = c2[0]?.n ?? 0;
  }

  const { rows: pick } = await client.query<{ serial_normalized: string }>(
    `SELECT serial_normalized FROM public.sap_g985_serial_inventory ORDER BY random() LIMIT $1`,
    [SAMPLES],
  );
  let hits = 0;
  for (const row of pick) {
    const { rows: found } = await client.query<{ ok: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM public.sap_g985_lookup_serial_for_px_obsolete($1)
       ) AS ok`,
      [row.serial_normalized],
    );
    if (found[0]?.ok) hits += 1;
  }

  const missNorm = 'PX150KMISSING999999';
  const { rows: miss } = await client.query<{ ok: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM public.sap_g985_lookup_serial_for_px_obsolete($1)) AS ok`,
    [missNorm],
  );

  const pass = total >= TARGET && hits === pick.length && miss[0]?.ok === false;
  const payload = {
    at: new Date().toISOString(),
    pass,
    inventoryRows: total,
    targetRows: TARGET,
    samples: pick.length,
    sampleHits: hits,
    missingLookupOk: miss[0]?.ok === false,
    durationMs: Date.now() - t0,
  };
  writeFileSync(OUT, JSON.stringify(payload, null, 2));
  console.log(JSON.stringify(payload));
  await client.end();
  if (!pass) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});