/**
 * G0.1 — Solo lectura contra Postgres aislado 54332.
 * No usar CLASSIFY_FULL_DATABASE_URL (puede apuntar a 54322 local).
 */
import { Client } from 'pg';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const DB = 'postgresql://postgres:postgres@127.0.0.1:54332/postgres';

const client = new Client({ connectionString: DB });
await client.connect();

const migrations = await client.query(
  `SELECT version, name
   FROM supabase_migrations.schema_migrations
   WHERE version IN (
     '202601010000000290',
     '290',
     '319',
     '325',
     '333',
     '335',
     '307'
   )
   OR name ILIKE '%sap%g985%'
   OR name ILIKE '%sap_job%'
   OR name ILIKE '%px_obs%'
   ORDER BY version`
);

const sapMigs = await client.query(
  `SELECT version, name
   FROM supabase_migrations.schema_migrations
   WHERE name ILIKE '%290_sap%' OR name ILIKE '%319_sap%' OR name ILIKE '%325_px%'
        OR name ILIKE '%333_px%' OR name ILIKE '%sap_sync%' OR name ILIKE '%sap_g985%'
   ORDER BY version`
);

const funcs = await client.query(`
  SELECT p.proname AS name,
         pg_get_function_identity_arguments(p.oid) AS args
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname IN (
      'sap_job_finalize_etl',
      'sap_job_stage_batch',
      'sap_g985_publish_inventory_snapshot',
      'sap_g985_lookup_serial'
    )
  ORDER BY p.proname, args
`);

const defs = {};
for (const row of funcs.rows) {
  const key = row.name;
  const r = await client.query(
    `SELECT pg_get_functiondef(p.oid) AS def
     FROM pg_proc p
     JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname = $1
     LIMIT 1`,
    [row.name]
  );
  const def = String(r.rows[0]?.def ?? '');
  defs[key] = {
    has_statement_timeout: /set_config\s*\(\s*'statement_timeout'/i.test(def),
    uses_truncate: /truncate\s+.*sap_g985_serial_inventory/i.test(def),
    timeout_seconds: (def.match(/statement_timeout['"]\s*,\s*'(\d+)s'/i) || [])[1] ?? null,
    def_chars: def.length,
  };
}

const staging = await client.query(`
  SELECT c.conname, pg_get_constraintdef(c.oid) AS def
  FROM pg_constraint c
  JOIN pg_class t ON t.oid = c.conrelid
  JOIN pg_namespace n ON n.oid = t.relnamespace
  WHERE n.nspname = 'public' AND t.relname = 'sap_import_staging'
`);

const stagingCols = await client.query(`
  SELECT column_name, data_type
  FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'sap_import_staging'
  ORDER BY ordinal_position
`);

const jobsRls = await client.query(`
  SELECT pol.polname, pol.cmd, pg_get_expr(pol.qual, pol.polrelid) AS qual,
         pg_get_expr(pol.with_check, pol.polrelid) AS with_check
  FROM pg_policy pol
  JOIN pg_class t ON t.oid = pol.polrelid
  JOIN pg_namespace n ON n.oid = t.relnamespace
  WHERE n.nspname = 'public' AND t.relname = 'sap_import_jobs'
`);

const jobsGrants = await client.query(`
  SELECT grantee, privilege_type
  FROM information_schema.role_table_grants
  WHERE table_schema = 'public' AND table_name = 'sap_import_jobs'
  ORDER BY grantee, privilege_type
`);

const bucket = await client.query(`
  SELECT id, public, file_size_limit, allowed_mime_types
  FROM storage.buckets WHERE id = 'sap-imports'
`);

const storagePol = await client.query(`
  SELECT policyname, cmd, qual, with_check
  FROM pg_policies
  WHERE schemaname = 'storage' AND tablename = 'objects'
    AND policyname LIKE 'sap_imports%'
  ORDER BY policyname
`);

const timeout = await client.query(`SHOW statement_timeout`);

await client.end();

const out = {
  at: new Date().toISOString(),
  target: 'isolated-54332',
  statement_timeout_session: timeout.rows[0]?.statement_timeout,
  migrations_sap_related: sapMigs.rows,
  functions: defs,
  sap_import_staging: {
    constraints: staging.rows,
    columns: stagingCols.rows,
  },
  sap_import_jobs: { policies: jobsRls.rows, grants: jobsGrants.rows },
  bucket: bucket.rows,
  storage_policies: storagePol.rows,
};

const dir = join(process.cwd(), 'artifacts');
mkdirSync(dir, { recursive: true });
const path = join(dir, 'sap-g985-g01-schema-isolated.json');
writeFileSync(path, JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));