/**
 * Arranque `npm run dev` (:3000).
 * Cloud vía `.env.local`. Local opt-in: `npm run dev:local`.
 * No inicia una segunda instancia si el puerto ya está ocupado.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  isCloudDevTarget,
  parseEnvFile,
  resolveDevSupabaseUrl,
} from '../src/lib/dev-env/resolveDevSupabaseEnv';
import {
  DEV_PORT,
  DEV_URL,
  clearPidRecord,
  inspectDevPort,
  killOwnedDevProcess,
  shouldSpawnDetachedDevProcess,
  waitForPortFree,
  writePidRecord,
} from '../src/lib/dev-env/devServerProcess';

const scriptsDir = dirname(fileURLToPath(import.meta.url));
const root = dirname(scriptsDir);
const localMode =
  process.env.TC_ERP_DEV_TARGET === 'local' || process.argv.includes('--local');

function applyEnvFile(path: string, override: boolean) {
  const data = parseEnvFile(path);
  for (const [key, val] of Object.entries(data)) {
    if (!val) continue;
    if (override || !process.env[key]?.trim()) process.env[key] = val;
  }
}

function applyRuntimeEnv() {
  if (localMode) {
    const localEnvPath = existsSync(join(root, '.env.supabase-local'))
      ? join(root, '.env.supabase-local')
      : join(root, '.env.development.local');
    if (!existsSync(localEnvPath)) {
      console.error('Modo local: falta .env.supabase-local. Ejecute npm run dev:setup');
      process.exit(2);
    }
    applyEnvFile(localEnvPath, true);
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
    if (!url.includes(':54321')) {
      console.error(`Modo local: URL debe ser 54321 (got ${url || 'vacía'})`);
      process.exit(2);
    }
    console.log('TC-ERP dev: Supabase local http://127.0.0.1:54321 (opt-in)');
    return;
  }

  applyEnvFile(join(root, '.env.local'), true);
  const resolved = resolveDevSupabaseUrl(root, { ignoreDevelopmentLocal: true });
  let host = resolved.effectiveUrl;
  try {
    host = new URL(resolved.effectiveUrl).origin;
  } catch {
    /* keep */
  }
  if (!resolved.effectiveUrl) {
    console.error('Falta NEXT_PUBLIC_SUPABASE_URL en .env.local');
    process.exit(2);
  }
  if (isCloudDevTarget(resolved.effectiveTarget)) {
    process.env.TC_ERP_ALLOW_PROD_SUPABASE_LOCAL = '1';
    process.env.TC_ERP_LOCAL_PROD_DEV = '1';
    process.env.TC_ERP_DISABLE_LOCAL_INTERNAL_CRON = '1';
    process.env.NEXT_PUBLIC_TC_ERP_RUNTIME_PROFILE = 'prod-local';
    process.env.CRON_SECRET = process.env.CRON_SECRET || 'local-prod-dev-cron-disabled';
    console.log('');
    console.log('TC-ERP PRODUCCIÓN — LOCAL');
    console.log(`  Next: ${DEV_URL}`);
    console.log(`  Supabase: ${host}`);
    console.log('  Datos reales. Crons internos locales deshabilitados. Use su usuario habitual.');
    console.log('  Supabase local (opcional): npm run dev:local');
    console.log('');
  } else {
    console.log(`TC-ERP dev: ${host} (OK)`);
  }
}

async function assertPortAvailable(): Promise<boolean> {
  const inspection = await inspectDevPort(root, DEV_PORT);
  if (inspection.kind === 'free') return true;

  const pid = inspection.pids[0];
  if (inspection.kind === 'tc-erp') {
    console.log('');
    console.log('TC-ERP ya está en ejecución. No se inicia otra instancia.');
    console.log(`  URL: ${DEV_URL}`);
    console.log(`  PID: ${pid}`);
    console.log('  Detener: npm run dev:stop    Reiniciar: npm run dev:restart');
    console.log('');
    process.exitCode = 0;
    return false;
  }

  console.error('');
  console.error(`El puerto ${DEV_PORT} está ocupado por otra aplicación.`);
  console.error(`  PID: ${pid}`);
  const cmd = inspection.commandLines[pid ?? 0];
  if (cmd) console.error(`  Proceso: ${cmd.slice(0, 240)}`);
  console.error('  No se cerró ningún proceso ajeno. Libere el puerto y reintente.');
  console.error('');
  process.exitCode = 2;
  return false;
}

function nextBin(): string {
  return join(root, 'node_modules', 'next', 'dist', 'bin', 'next');
}

export async function startDevServer() {
  applyRuntimeEnv();
  const portFree = await assertPortAvailable();
  if (!portFree) return;

  const detached = shouldSpawnDetachedDevProcess();
  const child: ChildProcess = spawn(
    process.execPath,
    [nextBin(), 'dev', '--webpack', '-p', String(DEV_PORT)],
    {
      cwd: root,
      stdio: 'inherit',
      env: process.env,
      windowsHide: false,
      detached,
    },
  );

  if (!child.pid) {
    console.error('No se pudo iniciar Next.js');
    process.exit(1);
  }

  writePidRecord(root, {
    pid: child.pid,
    processGroupId: detached ? child.pid : undefined,
    port: DEV_PORT,
    startedAt: new Date().toISOString(),
    cwd: root,
  });

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`\nTC-ERP: deteniendo instancia (${signal}) PID ${child.pid}…`);
    if (child.pid) killOwnedDevProcess(child.pid, detached ? child.pid : undefined);
    clearPidRecord(root);
    await waitForPortFree(DEV_PORT, 12_000);
    process.exit(0);
  };

  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });
  process.on('SIGHUP', () => {
    void shutdown('SIGHUP');
  });

  child.on('exit', (code, signal) => {
    if (shuttingDown) return;
    clearPidRecord(root);
    if (signal) process.exit(1);
    process.exit(code ?? 1);
  });
}

function isDirectRun(): boolean {
  const arg = (process.argv[1] ?? '').replace(/\\/g, '/').toLowerCase();
  return /(^|\/)dev\.mts$/.test(arg);
}

if (isDirectRun()) {
  startDevServer().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
