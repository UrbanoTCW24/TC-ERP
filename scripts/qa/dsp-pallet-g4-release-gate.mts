/**
 * G4 — certificación integral (G1 PG + policy unit + G3 API, sin repetir perf G2).
 */
import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const parent = join(root, '..', 'TC-ERP');
const OUT = join(root, 'artifacts', 'tc-erp-dsp-pallet-001-g4.json');

type Step = { id: string; ok: boolean; detail?: string };

function run(cmd: string, cwd: string) {
  return execSync(cmd, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function main() {
  const steps: Step[] = [];

  try {
    run(
      `npx vitest run --root "${root}" --config vitest.pg.config.ts src/modules/despacho/pallet/dispatchPalletG1.pg.test.ts --testTimeout=180000`,
      parent,
    );
    steps.push({ id: 'g4-g1-pg-10', ok: true });
  } catch (e) {
    steps.push({
      id: 'g4-g1-pg-10',
      ok: false,
      detail: e instanceof Error ? e.message : String(e),
    });
  }

  try {
    run(`npx vitest run --root "${root}" src/modules/despacho/pallet/dispatchPalletPolicy.test.ts --project node`, parent);
    steps.push({ id: 'g4-policy-unit', ok: true });
  } catch (e) {
    steps.push({
      id: 'g4-policy-unit',
      ok: false,
      detail: e instanceof Error ? e.message : String(e),
    });
  }

  try {
    run('npx --yes tsx scripts/qa/dsp-pallet-g3-cert.mts', root);
    steps.push({ id: 'g4-g3-cert', ok: true });
  } catch (e) {
    steps.push({
      id: 'g4-g3-cert',
      ok: false,
      detail: e instanceof Error ? e.message : String(e),
    });
  }

  const g3 = JSON.parse(readFileSync(join(root, 'artifacts', 'tc-erp-dsp-pallet-001-g3.json'), 'utf8')) as {
    dictamen?: string;
  };
  steps.push({ id: 'g4-g3-artifact', ok: g3.dictamen === 'G3_PASS' });

  const fail = steps.filter((s) => !s.ok);
  const report = {
    at: new Date().toISOString(),
    gate: 'G4',
    dictamen: fail.length === 0 ? 'G4_PASS' : 'G4_FAIL',
    commit: execSync('git rev-parse HEAD', { cwd: root, encoding: 'utf8' }).trim(),
    g2_frozen: 'f2fa16e7',
    steps,
  };
  mkdirSync(join(root, 'artifacts'), { recursive: true });
  writeFileSync(OUT, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  if (fail.length) process.exit(1);
}

main();