/**
 * DEV-ENV-001 — arranque cross-platform de `npm run dev` (:3000, preflight sin prod cloud).
 */
import { execSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const scriptsDir = dirname(fileURLToPath(import.meta.url));
const root = dirname(scriptsDir);

const preflight = spawnSync(
  process.platform === 'win32' ? 'npx.cmd' : 'npx',
  ['--yes', 'tsx', join(scriptsDir, 'dev-preflight.mts')],
  { cwd: root, stdio: 'inherit', shell: true },
);
if (preflight.status !== 0) {
  process.exit(preflight.status ?? 2);
}

let docker = false;
try {
  execSync('docker info', { stdio: 'pipe', timeout: 15_000 });
  docker = true;
} catch {
  docker = false;
}

if (docker) {
  try {
    const raw = execSync('npx supabase status -o json', { cwd: root, encoding: 'utf8', timeout: 60_000 });
    if (!raw.includes('"API_URL"')) {
      console.log('Aviso: Supabase local (54321) no detectado. Si falla el login: npx supabase start');
    }
  } catch {
    console.log('Aviso: Supabase local (54321) no detectado. Si falla el login: npx supabase start');
  }
} else {
  console.log('Aviso: Docker no disponible; asegúrese de que Supabase local responda en 127.0.0.1:54321');
}

const next = spawnSync(
  process.platform === 'win32' ? 'npx.cmd' : 'npx',
  ['next', 'dev', '--webpack', '-p', '3000'],
  { cwd: root, stdio: 'inherit', shell: true },
);
process.exit(next.status ?? 1);