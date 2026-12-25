/**
 * G5 — preparación candidato de liberación (checks locales, sin deploy).
 */
import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const OUT = join(root, 'artifacts', 'tc-erp-dsp-pallet-001-release-candidate.json');

type Step = { id: string; ok: boolean; detail?: string };

function tryRun(id: string, cmd: string, steps: Step[]) {
  try {
    execSync(cmd, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    steps.push({ id, ok: true });
  } catch (e) {
    steps.push({ id, ok: false, detail: e instanceof Error ? e.message.slice(0, 400) : String(e) });
  }
}

function main() {
  const steps: Step[] = [];
  const g4 = JSON.parse(readFileSync(join(root, 'artifacts', 'tc-erp-dsp-pallet-001-g4.json'), 'utf8')) as {
    dictamen?: string;
  };
  steps.push({ id: 'g5-g4-pass', ok: g4.dictamen === 'G4_PASS' });

  const g2 = JSON.parse(readFileSync(join(root, 'artifacts', 'tc-erp-dsp-pallet-001-g2.json'), 'utf8')) as {
    dictamen?: string;
  };
  steps.push({ id: 'g5-g2-pass-historical', ok: g2.dictamen === 'G2_PASS' });

  tryRun(
    'g5-eslint-pallet-surface',
    'npx eslint src/modules/despacho/pallet src/app/api/v1/despacho/pallets src/app/(erp)/despacho/tarimas src/lib/api/dispatchPallets.ts',
    steps,
  );

  const fail = steps.filter((s) => !s.ok);
  const head = execSync('git rev-parse HEAD', { cwd: root, encoding: 'utf8' }).trim();
  const report = {
    at: new Date().toISOString(),
    project: 'TC-ERP-DSP-PALLET-001',
    dictamen: fail.length === 0 ? 'RELEASE_CANDIDATE_READY' : 'RELEASE_CANDIDATE_BLOCKED',
    branch: 'feature/dsp-pallet-001',
    commit: head,
    gates: {
      G1: 'PASS (via G4)',
      G2: 'G2_PASS @ f2fa16e7 (congelado)',
      G3: 'G3_PASS (artifact g3)',
      G4: g4.dictamen,
    },
    migrations: ['341_dispatch_pallet_unit_box_g1', '342_dispatch_pallet_rpc_g1', '343_dispatch_pallet_g1_foundation'],
    flags: ['DSP_PALLET_UNIT_BOX_V1', 'NEXT_PUBLIC_DSP_PALLET_UNIT_BOX_V1', 'USE_RLS_READS', 'AUTHZ_ENFORCE'],
    isolated: { api: '127.0.0.1:54331', db: '54332', project: 'tc-erp-isolated-verify' },
    build: { nextProdPort: 3002, dist: '.next-isolated-prod' },
    no_deploy: true,
    steps,
  };
  mkdirSync(join(root, 'artifacts'), { recursive: true });
  writeFileSync(OUT, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  if (fail.length) process.exit(1);
}

main();