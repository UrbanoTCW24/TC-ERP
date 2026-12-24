/**
 * Datos de referencia para DEV local (002_seed_reference_data.sql). Idempotente donde el SQL lo permite.
 * No toca producción. No ejecuta reset.
 */
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import { parseEnvFile } from '../src/lib/dev-env/resolveDevSupabaseEnv.ts';

async function main() {
  const cwd = process.cwd();
  const localName = existsSync(join(cwd, '.env.supabase-local'))
    ? '.env.supabase-local'
    : '.env.development.local';
  const devFile = parseEnvFile(join(cwd, localName));
  const dbUrl = devFile.DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
  if (dbUrl.includes('supabase.com')) throw new Error('Refusing cloud DATABASE_URL');

  const seedPath = join(cwd, 'supabase', '002_seed_reference_data.sql');
  if (!existsSync(seedPath)) throw new Error('Missing supabase/002_seed_reference_data.sql');

  const client = new pg.Client({ connectionString: dbUrl });
  await client.connect();
  const before = await client.query<{ b: string; m: string }>(
    `SELECT (SELECT count(*)::text FROM public.brands) AS b, (SELECT count(*)::text FROM public.models) AS m`,
  );
  const b0 = Number(before.rows[0]?.b ?? 0);
  const m0 = Number(before.rows[0]?.m ?? 0);
  if (b0 > 0 && m0 > 0) {
    console.log(JSON.stringify({ pass: true, skipped: true, brands: b0, models: m0 }));
    await client.end();
    return;
  }

  const sql = readFileSync(seedPath, 'utf8');
  await client.query(sql);
  const after = await client.query<{ b: string; m: string }>(
    `SELECT (SELECT count(*)::text FROM public.brands) AS b, (SELECT count(*)::text FROM public.models) AS m`,
  );
  await client.end();
  console.log(
    JSON.stringify({
      pass: true,
      brands: Number(after.rows[0]?.b),
      models: Number(after.rows[0]?.m),
      source: '002_seed_reference_data.sql',
    }),
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});