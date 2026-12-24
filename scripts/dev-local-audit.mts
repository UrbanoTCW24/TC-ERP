/**
 * Auditoría DEV local (54322) — esquema, migraciones, catálogos, RPC críticos. Sin reset.
 */
import { readdirSync, readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import { parseEnvFile } from '../src/lib/dev-env/resolveDevSupabaseEnv.ts';

const cwd = process.cwd();
const OUT = join(cwd, 'artifacts', 'dev-local-audit.json');

const CRITICAL_TABLES = [
  'profiles',
  'user_roles',
  'hr_positions',
  'erp_role_permissions',
  'series',
  'service_orders',
  'receptions',
  'boxes',
  'sap_obsolete_serial_catalog',
  'dispatch_history_group_heads',
  'dispatches',
  'domain_events',
  'models',
  'brands',
  'report_definitions',
  'lab_gate_settings',
];

const CRITICAL_RPCS = [
  'classify_equipment_batch_tx',
  'join_or_start_px_reception_tx',
  'capture_px_equipment_tx',
  'workshop_operate_batch_tx',
  'warehouse_dispersion_tx',
];

function migrationFilesOnDisk(): string[] {
  const dir = join(cwd, 'supabase', 'migrations');
  return readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
}

async function main() {
  const localEnvName = existsSync(join(cwd, '.env.supabase-local'))
    ? '.env.supabase-local'
    : '.env.development.local';
  const devFile = parseEnvFile(join(cwd, localEnvName));
  const dbUrl = devFile.DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
  const localUrl = devFile.NEXT_PUBLIC_SUPABASE_URL ?? '';
  if (!localUrl.includes(':54321')) {
    throw new Error(`Effective Supabase no es local. Ejecute npm run dev:setup`);
  }
  if (dbUrl.includes('supabase.com') || dbUrl.includes('gpvocfpt')) {
    throw new Error('Refusing: DATABASE_URL productiva');
  }

  const diskMigs = migrationFilesOnDisk();
  const client = new pg.Client({ connectionString: dbUrl });
  await client.connect();

  const applied = await client.query<{ version: string; name: string }>(
    `SELECT version, name FROM supabase_migrations.schema_migrations ORDER BY version`,
  );
  const tables = await client.query<{ tablename: string }>(
    `SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`,
  );
  const tableSet = new Set(tables.rows.map((r) => r.tablename));

  const missingTables = CRITICAL_TABLES.filter((t) => !tableSet.has(t));
  const tableCounts: Record<string, number | string> = {};
  for (const t of CRITICAL_TABLES) {
    if (!tableSet.has(t)) {
      tableCounts[t] = 'MISSING';
      continue;
    }
    try {
      const c = await client.query<{ n: string }>(`SELECT count(*)::text AS n FROM public."${t}"`);
      tableCounts[t] = Number(c.rows[0]?.n ?? 0);
    } catch (e) {
      tableCounts[t] = `ERR:${e instanceof Error ? e.message : String(e)}`;
    }
  }

  const extraRpc = ['workshop_operate_batch_tx', 'classify_equipment_batch_tx', 'replace_sap_obsolete_catalog_tx'];
  const rpcMissing: string[] = [];
  for (const fn of [...CRITICAL_RPCS, ...extraRpc]) {
    const r = await client.query<{ ok: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = 'public' AND p.proname = $1
       ) AS ok`,
      [fn],
    );
    if (!r.rows[0]?.ok) rpcMissing.push(fn);
  }

  const rlsSample = await client.query<{ relname: string; rls: boolean }>(
    `SELECT c.relname, c.relrowsecurity AS rls
     FROM pg_class c
     JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind = 'r'
       AND c.relname = ANY($1::text[])`,
    [['series', 'profiles', 'receptions', 'dispatch_headers']],
  );

  const extensions = await client.query(`SELECT extname FROM pg_extension ORDER BY 1`);

  await client.end();

  const payload = {
    suite: 'dev-local-audit',
    ts: new Date().toISOString(),
    dbHost: '127.0.0.1:54322',
    migrationsOnDisk: diskMigs.length,
    migrationsApplied: applied.rows.length,
    migrationDrift: diskMigs.length !== applied.rows.length,
    latestApplied: applied.rows.slice(-5),
    publicTableCount: tables.rows.length,
    missingCriticalTables: missingTables,
    criticalTableCounts: tableCounts,
    missingCriticalRpcs: rpcMissing,
    rlsSample: rlsSample.rows,
    extensions: extensions.rows.map((r: { extname: string }) => r.extname),
    verdict:
      missingTables.length === 0 &&
      rpcMissing.length === 0 &&
      !dbUrl.includes('supabase.com') &&
      applied.rows.length === diskMigs.length
        ? 'SCHEMA_OK'
        : 'SCHEMA_GAP',
  };

  mkdirSync(join(cwd, 'artifacts'), { recursive: true });
  writeFileSync(OUT, `${JSON.stringify(payload, null, 2)}\n`);
  console.log(JSON.stringify(payload, null, 2));
  if (payload.verdict !== 'SCHEMA_OK') process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});