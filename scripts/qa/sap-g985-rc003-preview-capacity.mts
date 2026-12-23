/**
 * RC003 — procesamiento real en Preview por tamaños progresivos hasta ~49 MiB.
 * Detiene al primer FAIL o si process excede SAP_G985_PREVIEW_CAPACITY_MAX_MS (default 540000).
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

type Sample = { targetMiB: number; rows: number; fileMiB: number };

const matrixPath = join(process.cwd(), 'artifacts', 'sap-g985-rc003-size-matrix.json');
const matrix = JSON.parse(readFileSync(matrixPath, 'utf8')) as {
  samples: Sample[];
  bucketCap50MiB: { rows: number; fileMiB: number };
};
const levels = [
  { label: 'contractual', rows: 149_159, targetMiB: 16 },
  ...matrix.samples.map((s) => ({ label: `${s.targetMiB}mib`, rows: s.rows, targetMiB: s.targetMiB })),
  { label: 'cap49', rows: matrix.bucketCap50MiB.rows, targetMiB: matrix.bucketCap50MiB.fileMiB },
];

const maxProcessMs = Number(process.env.SAP_G985_PREVIEW_CAPACITY_MAX_MS ?? '540000');
const outcomes: unknown[] = [];
let certifiedMax: { rows: number; fileMiB: number } = { rows: 149_159, fileMiB: 16 };

for (const level of levels) {
  const artifact = `sap-g985-rc003-preview-capacity-${level.label}.json`;
  const proc = spawnSync(
    process.platform === 'win32' ? 'npx.cmd' : 'npx',
    ['--yes', 'tsx', 'scripts/qa/sap-g985-mvp-etl-001-e2e.mts'],
    {
      env: {
        ...process.env,
        SAP_G985_PREVIEW_CERT: '1',
        MVP_ETL_ROW_COUNT: String(level.rows),
        SAP_G985_E2E_ARTIFACT: artifact,
      },
      stdio: 'inherit',
      cwd: process.cwd(),
      shell: process.platform === 'win32',
    }
  );
  let evidence: Record<string, unknown> = {};
  try {
    evidence = JSON.parse(readFileSync(join(process.cwd(), 'artifacts', artifact), 'utf8'));
  } catch {
    evidence = { dictamen: 'FAIL', note: 'sin artefacto' };
  }
  const processMs = Number((evidence.timingsMs as { process?: number })?.process ?? 0);
  const ok = proc.status === 0 && evidence.dictamen === 'FUNCTIONAL_PASS' && processMs <= maxProcessMs;
  outcomes.push({ ...level, exitCode: proc.status, processMs, dictamen: evidence.dictamen, ok });
  if (ok) {
    certifiedMax = { rows: level.rows, fileMiB: level.targetMiB };
  } else {
    break;
  }
}

const out = {
  at: new Date().toISOString(),
  gate: 'SAP-G985-RC003-PREVIEW-CAPACITY',
  dictamen: outcomes.every((o) => (o as { ok: boolean }).ok) ? 'CAPACITY_PASS' : 'CAPACITY_LIMIT',
  certifiedOperationalMax: certifiedMax,
  maxProcessMsBudget: maxProcessMs,
  outcomes,
};

mkdirSync(join(process.cwd(), 'artifacts'), { recursive: true });
writeFileSync(join(process.cwd(), 'artifacts', 'sap-g985-rc003-preview-capacity.json'), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
process.exitCode = outcomes.at(-1)?.ok === false && outcomes.some((o) => (o as { ok: boolean }).ok) ? 0 : outcomes.every((o) => (o as { ok: boolean }).ok) ? 0 : 1;