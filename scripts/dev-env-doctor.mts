/**
 * DEV-ENV-001 — diagnóstico de ambiente local (sin imprimir secretos).
 */
import { execSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import net from 'node:net';
import {
  devStartAllowed,
  resolveDevSupabaseUrl,
  type SupabaseTarget,
} from '../src/lib/dev-env/resolveDevSupabaseEnv.ts';

const cwd = process.cwd();
const workdir = join(cwd, '.supabase-isolated-work', 'supabase');

type Check = { id: string; ok: boolean; detail: string };

const checks: Check[] = [];

function record(id: string, ok: boolean, detail: string) {
  checks.push({ id, ok, detail });
  const tag = ok ? 'OK' : 'FAIL';
  console.log(`[${tag}] ${id}: ${detail}`);
}

function tryDocker(): boolean {
  try {
    execSync('docker info', { stdio: 'pipe', timeout: 15_000 });
    return true;
  } catch {
    return false;
  }
}

function probePort(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const s = net.createConnection({ host: '127.0.0.1', port, timeout: 2000 }, () => {
      s.destroy();
      resolve(true);
    });
    s.on('error', () => resolve(false));
    s.on('timeout', () => {
      s.destroy();
      resolve(false);
    });
  });
}

function isolatedStatusJson(): Record<string, unknown> | null {
  try {
    const raw = execSync(`npx supabase status --workdir "${workdir}" -o json`, {
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
      timeout: 60_000,
    });
    const start = raw.indexOf('{');
    const end = raw.lastIndexOf('}');
    if (start < 0 || end <= start) return null;
    return JSON.parse(raw.slice(start, end + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function targetLabel(t: SupabaseTarget): string {
  switch (t) {
    case 'local-default':
      return 'Supabase local (54321/54322)';
    case 'isolated-verify':
      return 'Supabase aislado QA (54331/54332)';
    case 'cloud-prod':
      return 'Supabase cloud (producción conocida)';
    case 'cloud-unknown':
      return 'Supabase cloud (remoto)';
    default:
      return 'sin URL';
  }
}

async function main() {
  const docker = tryDocker();
  record('DOCKER', docker, docker ? 'Docker Engine responde' : 'Docker no disponible (¿Docker Desktop apagado?)');

  const env = resolveDevSupabaseUrl(cwd);
  for (const s of env.sources) {
    record(
      `ENV-${s.file}`,
      true,
      `NEXT_PUBLIC_SUPABASE_URL → ${targetLabel(s.target)} (${redactUrl(s.url)})`,
    );
  }
  const devOk = devStartAllowed(env.effectiveTarget);
  record(
    'ENV-EFFECTIVE-DEV',
    devOk,
    devOk
      ? `npm run dev permitido: ${targetLabel(env.effectiveTarget)}`
      : `npm run dev bloqueado: ${targetLabel(env.effectiveTarget)}. Use npm run dev:isolated o .env.development.local (ver .env.development.local.example)`,
  );

  const qaCred = join(cwd, '.local', 'qa-isolated-login.credentials');
  record(
    'QA-CREDENTIALS',
    existsSync(qaCred),
    existsSync(qaCred) ? '.local/qa-isolated-login.credentials presente' : 'Falta provision-isolated-qa-login',
  );

  const ports = [
    [3000, 'Next default / prod-local'],
    [3001, 'Next dev:isolated'],
    [3002, 'Next dev:cac-isolated'],
    [54331, 'Supabase API aislado'],
    [54332, 'Postgres aislado'],
    [54321, 'Supabase API local'],
    [54322, 'Postgres local'],
  ] as const;

  for (const [port, label] of ports) {
    const open = await probePort(port);
    record(`PORT-${port}`, true, open ? `en uso (${label})` : `libre (${label})`);
  }

  if (docker) {
    const st = isolatedStatusJson();
    if (st && typeof st.API_URL === 'string') {
      record('SUPABASE-ISOLATED', true, `API ${String(st.API_URL)}`);
    } else {
      record(
        'SUPABASE-ISOLATED',
        false,
        'Stack aislado no levantado. Ejecute: npm run supabase:isolated:reset',
      );
    }
  } else {
    record('SUPABASE-ISOLATED', false, 'Omitido (sin Docker)');
  }

  const failed = checks.filter((c) => !c.ok);
  console.log('');
  if (failed.length === 0) {
    console.log('DEV-ENV doctor: PASS');
    process.exit(0);
  }
  console.log(`DEV-ENV doctor: ${failed.length} check(s) con FAIL`);
  console.log('');
  console.log('Acciones habituales:');
  console.log('  1. Encender Docker Desktop');
  console.log('  2. npm run supabase:isolated:reset');
  console.log('  3. npm run qa:isolated:provision-login  (si falta QA)');
  console.log('  4. UI QA: npm run dev:isolated  (:3001)');
  console.log('  5. Pruebas PX-OBS sin UI: npm run test:qa:px-obs-001:cert');
  process.exit(failed.some((f) => f.id.startsWith('ENV-EFFECTIVE') || f.id === 'SUPABASE-ISOLATED') ? 2 : 1);
}

function redactUrl(url: string): string {
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.host}`;
  } catch {
    return url.slice(0, 40);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});