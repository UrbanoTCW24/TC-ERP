/**
 * RC-003 — Perfil A (prod 290 finalize) vs Perfil B (candidato 325+337).
 * Requiere QA 54332, Next :3001, SAP_G985_IMPORT_V1=1.
 */
import { execSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { config as loadDotenv } from 'dotenv';
import { Client } from 'pg';

const isolatedEnv = join(process.cwd(), '.env.isolated.qa');
if (existsSync(isolatedEnv)) loadDotenv({ path: isolatedEnv, override: true });

const dbUrl = 'postgresql://postgres:postgres@127.0.0.1:54332/postgres';
const ROW_COUNT = Number(process.env.RC003_PROFILE_ROWS ?? '149159');
const PROD_FINALIZE_LEN = 11795;

function extractFinalizeSql(migrationPath: string): string {
  const sql = readFileSync(migrationPath, 'utf8');
  const start = sql.indexOf('CREATE OR REPLACE FUNCTION public.sap_job_finalize_etl(');
  if (start < 0) throw new Error(`finalize not found in ${migrationPath}`);
  const endMarker = 'REVOKE ALL ON FUNCTION public.sap_job_finalize_etl(uuid, boolean)';
  const end = sql.indexOf(endMarker, start);
  if (end < 0) throw new Error(`finalize end not found in ${migrationPath}`);
  return sql.slice(start, end).trim();
}

async function finalizeDefLen(pg: Client): Promise<number> {
  const { rows } = await pg.query<{ len: number }>(
    `SELECT length(pg_get_functiondef(p.oid)::text)::int AS len
     FROM pg_proc p
     JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname = 'sap_job_finalize_etl'`
  );
  return rows[0]?.len ?? 0;
}

async function applySql(pg: Client, body: string): Promise<void> {
  await pg.query(body);
}

async function runE2E(tag: string): Promise<Record<string, unknown>> {
  const env = {
    ...process.env,
    MVP_ETL_ROW_COUNT: String(ROW_COUNT),
    MVP_ETL_MATCH_SEED: '400',
  };
  const outPath = join(process.cwd(), 'artifacts', `sap-g985-rc003-profile-${tag}-e2e.json`);
  execSync(`npx tsx scripts/qa/sap-g985-mvp-etl-001-e2e.mts`, {
    stdio: 'inherit',
    env,
    cwd: process.cwd(),
  });
  const e2eDefault = join(process.cwd(), 'artifacts', 'sap-g985-mvp-etl-001-e2e.json');
  const payload = JSON.parse(readFileSync(e2eDefault, 'utf8')) as Record<string, unknown>;
  writeFileSync(outPath, JSON.stringify({ ...payload, profileTag: tag, at: new Date().toISOString() }, null, 2));
  return payload;
}

async function main() {
  const pg = new Client({ connectionString: dbUrl });
  await pg.connect();
  const mig290 = join(process.cwd(), 'supabase/migrations/290_sap_g985_storage_and_etl_jobs.sql');
  const mig325 = join(process.cwd(), 'supabase/migrations/325_px_obsolete_sap_validation.sql');
  const mig337 = join(process.cwd(), 'supabase/migrations/337_sap_g985_publish_snapshot_no_stg_id.sql');

  const beforeLen = await finalizeDefLen(pg);
  const profileASql = extractFinalizeSql(mig290);

  console.log('[RC003] Applying Profile A (290 finalize)...');
  await applySql(pg, profileASql);
  const profileALen = await finalizeDefLen(pg);

  const profileA = await runE2E('a-prod-finalize');

  console.log('[RC003] Restoring Profile B (325 + 337)...');
  await applySql(pg, extractFinalizeSql(mig325));
  await applySql(pg, readFileSync(mig337, 'utf8'));
  const profileBLen = await finalizeDefLen(pg);

  const profileB = await runE2E('b-candidate');

  const evidence = {
    at: new Date().toISOString(),
    rowCount: ROW_COUNT,
    defLen: {
      prodReference: PROD_FINALIZE_LEN,
      isolatedBefore: beforeLen,
      profileA: profileALen,
      profileB: profileBLen,
    },
    profileA: {
      finalizeParityWithProd: Math.abs(profileALen - PROD_FINALIZE_LEN) <= 50,
      e2e: profileA,
    },
    profileB: {
      note: 'Candidato con publish snapshot (325) y fix 337',
      e2e: profileB,
    },
  };

  const out = join(process.cwd(), 'artifacts', 'sap-g985-rc003-profile-parity.json');
  mkdirSync(join(process.cwd(), 'artifacts'), { recursive: true });
  writeFileSync(out, JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify(evidence, null, 2));
  await pg.end();
}

void main().catch((e) => {
  console.error(e);
  process.exit(1);
});