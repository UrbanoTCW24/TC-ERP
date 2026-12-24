/**
 * DEV local — setup idempotente (sin db reset). Prepara .env.development.local + usuario admin.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  assertEffectiveDevIsLocal,
  assertLocalDevConfig,
  dockerAvailable,
  ensureLocalSupabaseStarted,
  LOCAL_API_URL,
  readLocalSupabaseStatus,
  writeDevelopmentLocalEnv,
} from '../src/lib/dev-env/localDevStack.ts';
import { applyDevLocalLoginEnvFromFile } from '../src/lib/dev-env/provisionLocalDevLoginUser.ts';
import { fetchIsolatedHealth } from '../src/lib/dev-env/isolatedStack.ts';

const cwd = process.cwd();
const started = Date.now();

async function main() {
  if (!dockerAvailable()) {
    console.error(
      'Docker no responde. Abra Docker Desktop, espere a que WSL (docker-desktop) esté listo y repita: npm run dev:setup',
    );
    process.exit(1);
  }

  assertLocalDevConfig(join(cwd, 'supabase'));
  ensureLocalSupabaseStarted(cwd);

  const healthy = await fetchIsolatedHealth(LOCAL_API_URL, 8_000);
  if (!healthy) {
    throw new Error(`Supabase local no responde en ${LOCAL_API_URL}/auth/v1/health`);
  }

  const status = readLocalSupabaseStatus(cwd);
  const envPath = writeDevelopmentLocalEnv(cwd, status);
  assertEffectiveDevIsLocal(cwd);

  const seedRef = spawnSync('npx', ['--yes', 'tsx', join(cwd, 'scripts', 'dev-local-seed-reference.mts')], {
    cwd,
    stdio: 'inherit',
    shell: true,
  });
  if (seedRef.status !== 0) {
    console.warn('Aviso: seed de referencia falló (catálogos pueden estar vacíos).');
  }

  applyDevLocalLoginEnvFromFile(cwd);

  const provision = spawnSync('npx', ['--yes', 'tsx', join(cwd, 'scripts', 'provision-local-dev-login.mts')], {
    cwd,
    stdio: 'inherit',
    shell: true,
  });
  if (provision.status !== 0) process.exit(provision.status ?? 1);

  mkdirSync(join(cwd, 'artifacts'), { recursive: true });
  const evidence = {
    suite: 'dev-local-setup',
    verdict: 'PASS' as const,
    durationMs: Date.now() - started,
    supabaseApi: LOCAL_API_URL,
    envFile: envPath,
    credentialsFile: join(cwd, '.local', 'dev-login.credentials'),
    extraCredentialsFile: join(cwd, '.local', 'dev-login-extra.credentials'),
    prodGuard: 'effective URL local-only (no cloud)',
    ts: new Date().toISOString(),
  };
  writeFileSync(join(cwd, 'artifacts', 'dev-local-setup.json'), `${JSON.stringify(evidence, null, 2)}\n`);

  const audit = spawnSync('npx', ['--yes', 'tsx', join(cwd, 'scripts', 'dev-local-audit.mts')], {
    cwd,
    stdio: 'inherit',
    shell: true,
  });
  if (audit.status !== 0) {
    console.warn(
      '\n*** Auditoría: esquema/migraciones incompletos. Ver artifacts/dev-local-audit.json y docs/audits/DEV-LOCAL-RECOVERY-P0.md',
    );
  }

  const mergeVars = spawnSync('npx', ['--yes', 'tsx', join(cwd, 'scripts', 'merge-dev-local-env-vars.mts')], {
    cwd,
    stdio: 'inherit',
    shell: true,
  });
  if (mergeVars.status !== 0) {
    console.warn('Aviso: no se pudieron fusionar DEV_LOCAL_* en .env.development.local');
  }

  console.log('\nTC-ERP dev local listo. Ejecute: npm run dev → http://127.0.0.1:3000');
  console.log(`Credenciales: .local/dev-login.credentials y .local/dev-login-extra.credentials (no se imprimen en consola).`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
});