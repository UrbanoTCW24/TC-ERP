/**
 * RC-003 — tres importaciones E2E consecutivas sin reiniciar Next; memoria y PG conexiones.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { config as loadDotenv } from 'dotenv';
import { Client } from 'pg';
import { execSync } from 'node:child_process';
import os from 'node:os';

const isolatedEnv = join(process.cwd(), '.env.isolated.qa');
if (existsSync(isolatedEnv)) loadDotenv({ path: isolatedEnv, override: true });

const dbUrl = 'postgresql://postgres:postgres@127.0.0.1:54332/postgres';
const ROWS = Number(process.env.RC003_STABILITY_ROWS ?? '50000');

function sampleMem() {
  const mu = process.memoryUsage();
  const total = os.totalmem();
  const free = os.freemem();
  return {
    heapUsedMb: Math.round((mu.heapUsed / 1024 / 1024) * 10) / 10,
    rssMb: Math.round((mu.rss / 1024 / 1024) * 10) / 10,
    systemFreeMb: Math.round((free / 1024 / 1024) * 10) / 10,
    systemUsedPct: Math.round((1 - free / total) * 1000) / 10,
  };
}

async function pgStats(): Promise<{ active: number; idle: number }> {
  const pg = new Client({ connectionString: dbUrl });
  await pg.connect();
  const { rows } = await pg.query<{ state: string; n: string }>(
    `SELECT state, count(*)::text AS n FROM pg_stat_activity WHERE datname = current_database() GROUP BY state`
  );
  await pg.end();
  let active = 0;
  let idle = 0;
  for (const r of rows) {
    const n = Number(r.n);
    if (r.state === 'active') active = n;
    if (r.state === 'idle') idle += n;
  }
  return { active, idle };
}

async function main() {
  const runs: Record<string, unknown>[] = [];
  const memBefore = sampleMem();
  const pgBefore = await pgStats();
  for (let i = 1; i <= 3; i++) {
    const t0 = Date.now();
    const memPre = sampleMem();
    const pgPre = await pgStats();
    execSync(`npx tsx scripts/qa/sap-g985-mvp-etl-001-e2e.mts`, {
      stdio: 'inherit',
      env: { ...process.env, MVP_ETL_ROW_COUNT: String(ROWS), MVP_ETL_MATCH_SEED: '50' },
      cwd: process.cwd(),
    });
    runs.push({
      run: i,
      rowCount: ROWS,
      durationMs: Date.now() - t0,
      memPre,
      memPost: sampleMem(),
      pgPre,
      pgPost: await pgStats(),
    });
  }
  const evidence = {
    at: new Date().toISOString(),
    rowCountPerRun: ROWS,
    memBefore,
    memAfter: sampleMem(),
    pgBefore,
    pgAfter: await pgStats(),
    runs,
    note: 'RSS Next no incluido; reiniciar dev:isolated antes si el gate anterior colgó :3001',
  };
  const out = join(process.cwd(), 'artifacts', 'sap-g985-rc003-next-stability.json');
  mkdirSync(join(process.cwd(), 'artifacts'), { recursive: true });
  writeFileSync(out, JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify(evidence, null, 2));
}

void main().catch((e) => {
  console.error(e);
  process.exit(1);
});