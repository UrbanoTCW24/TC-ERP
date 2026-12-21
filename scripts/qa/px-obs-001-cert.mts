/**
 * PX-OBS-001 GATE 8 + DEV-ENV — certificación consolidada (stack aislado 54331 únicamente).
 *
 * Env:
 *   TC_ERP_CERT_SKIP_RESET=1     — no reset aunque falte health (falla si no está listo)
 *   TC_ERP_CERT_FORCE_RESET=1    — reset siempre (un solo reset)
 *   TC_ERP_CERT_FORCE_PROVISION=1 — reprovisionar QA tras arranque
 */
import { execSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  assertIsolatedConfig,
  dockerAvailable,
  fetchIsolatedHealth,
  ISOLATED_API_URL,
  waitForIsolatedHealth,
} from '../../src/lib/dev-env/isolatedStack.ts';
import { devStartAllowed, resolveDevSupabaseUrl } from '../../src/lib/dev-env/resolveDevSupabaseEnv.ts';

const cwd = process.cwd();
const started = Date.now();
const outPath = join(cwd, 'artifacts', 'px-obs-001-cert.json');
const qaCred = join(cwd, '.local', 'qa-isolated-login.credentials');

type Step = { id: string; ok: boolean; ms: number; detail: string };

const steps: Step[] = [];

function step(id: string, ok: boolean, detail: string, t0: number) {
  steps.push({ id, ok, ms: Date.now() - t0, detail });
  console.log(`[${ok ? 'OK' : 'FAIL'}] ${id} (${steps.at(-1)!.ms}ms) — ${detail}`);
  if (!ok) {
    flushVerdict('FAIL');
    process.exit(1);
  }
}

function dockerContainerCount(): number | null {
  try {
    const raw = execSync('docker ps -q', { encoding: 'utf8', timeout: 30_000 }).trim();
    if (!raw) return 0;
    return raw.split(/\r?\n/).filter(Boolean).length;
  } catch {
    return null;
  }
}

function runNpm(script: string, extraArgs: string[] = []): void {
  const res = spawnSync('npm', ['run', script, ...extraArgs], {
    cwd,
    stdio: 'inherit',
    shell: true,
  });
  if (res.status !== 0) {
    step(`npm:${script}`, false, `exit ${res.status ?? 1}`, Date.now());
  }
}

function flushVerdict(verdict: 'PASS' | 'FAIL' | 'FUNCTIONAL_BLOCKED') {
  mkdirSync(join(cwd, 'artifacts'), { recursive: true });
  const functionalPath = join(cwd, 'artifacts', 'px-obs-001-functional.json');
  const massivePath = join(cwd, 'artifacts', 'px-obs-001-massive.json');
  let functionalVerdict: string | null = null;
  let massiveVerdict: string | null = null;
  try {
    if (existsSync(functionalPath)) {
      functionalVerdict = (JSON.parse(readFileSync(functionalPath, 'utf8')) as { verdict?: string }).verdict ?? null;
    }
    if (existsSync(massivePath)) {
      massiveVerdict = (JSON.parse(readFileSync(massivePath, 'utf8')) as { verdict?: string }).verdict ?? null;
    }
  } catch {
    /* ignore parse */
  }
  const payload = {
    suite: 'px-obs-001-cert',
    verdict,
    gate8:
      verdict === 'PASS' && functionalVerdict === 'PASS' && massiveVerdict === 'PASS' ? 'PASS' : verdict,
    durationMs: Date.now() - started,
    dockerContainers: dockerContainerCount(),
    steps,
    artifacts: {
      functional: existsSync(functionalPath) ? functionalPath : null,
      massive: existsSync(massivePath) ? massivePath : null,
    },
    functionalVerdict,
    massiveVerdict,
    isolatedApi: ISOLATED_API_URL,
    ts: new Date().toISOString(),
  };
  writeFileSync(outPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  console.log(`\nDictamen consolidado → ${outPath} (${verdict})`);
}

async function main() {
  let t0 = Date.now();

  const docker = dockerAvailable();
  if (!docker) {
    steps.push({
      id: 'DOCKER',
      ok: false,
      ms: Date.now() - t0,
      detail:
        'Docker Engine no responde. Encienda Docker Desktop, espere WSL2 (distribución docker-desktop), luego npm run supabase:isolated:reset',
    });
    console.log(`[FAIL] DOCKER — ${steps[0].detail}`);
    flushVerdict('FUNCTIONAL_BLOCKED');
    process.exit(1);
  }
  step('DOCKER', true, 'Docker Engine responde', t0);

  t0 = Date.now();
  assertIsolatedConfig(join(cwd, 'supabase', 'isolated'));
  step('ISOLATED-CONFIG', true, 'supabase/isolated → tc-erp-isolated-verify / 54331 / 54332', t0);

  t0 = Date.now();
  const env = resolveDevSupabaseUrl(cwd);
  const devBlocked = !devStartAllowed(env.effectiveTarget);
  step(
    'ENV-AUDIT',
    true,
    devBlocked
      ? `npm run dev bloqueado (${env.effectiveTarget}) — esperado con .env.local prod; cert usa ${ISOLATED_API_URL}`
      : `npm run dev permitido (${env.effectiveTarget}); cert usa ${ISOLATED_API_URL}`,
    t0,
  );

  t0 = Date.now();
  const skipReset = process.env.TC_ERP_CERT_SKIP_RESET === '1';
  const forceReset = process.env.TC_ERP_CERT_FORCE_RESET === '1';
  let healthy = await fetchIsolatedHealth();
  let didReset = false;

  if (forceReset || (!healthy && !skipReset)) {
    console.log('Ejecutando reset único del stack aislado (54332)...');
    runNpm('supabase:isolated:reset');
    didReset = true;
    t0 = Date.now();
    await waitForIsolatedHealth({ timeoutMs: 300_000 });
    healthy = true;
    step('ISOLATED-RESET', true, 'reset + health OK en 54331', t0);
  } else if (!healthy && skipReset) {
    step('ISOLATED-HEALTH', false, 'sin health y TC_ERP_CERT_SKIP_RESET=1', t0);
  } else {
    step('ISOLATED-HEALTH', true, 'stack ya respondía; reset omitido', t0);
  }

  t0 = Date.now();
  const needProvision =
    process.env.TC_ERP_CERT_FORCE_PROVISION === '1' || didReset || !existsSync(qaCred);
  if (needProvision) {
    console.log('Provisionando usuario QA aislado (una vez)...');
    runNpm('qa:isolated:provision-login');
    step('QA-PROVISION', true, 'credenciales en .local/qa-isolated-login.credentials', t0);
  } else {
    step('QA-PROVISION', true, 'credenciales existentes; provision omitido', t0);
  }

  t0 = Date.now();
  runNpm('test:unit', [
    '--',
    'resolveDevSupabaseEnv.test.ts',
    'pxObsoleteSapValidation.test.ts',
    'pxRpcErrorMapping.test.ts',
    'pxPrediagBodegaGate.test.ts',
    'localDevGuard.auth02.test.ts',
  ]);
  step('UNIT-REGRESSION', true, 'dev-env + PX unit/regresión prediag', t0);

  t0 = Date.now();
  runNpm('test:qa:px-obs-001:functional');
  step('FUNCTIONAL', true, 'px-obs-001-functional.mts', t0);

  t0 = Date.now();
  runNpm('test:qa:px-obs-001:massive');
  step('MASSIVE', true, 'px-obs-001-massive.mts (GATE 8)', t0);

  flushVerdict('PASS');
}

main().catch((e) => {
  const msg = e instanceof Error ? e.message : String(e);
  steps.push({ id: 'UNHANDLED', ok: false, ms: 0, detail: msg });
  flushVerdict('FAIL');
  console.error(msg);
  process.exit(1);
});