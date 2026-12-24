/**
 * RC003-PREVIEW-CERT — tres importaciones consecutivas 149 159 filas contra Preview + Supabase QA.
 * Requiere: SAP_G985_PREVIEW_CERT=1, LAB_GATE_E2E_BASE_URL, QA_SUPABASE_*, QA_DATABASE_URL.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const runs = [1, 2, 3];
const results: unknown[] = [];

for (const n of runs) {
  const artifact = `sap-g985-rc003-preview-e2e-run-${n}.json`;
  const env = { ...process.env, SAP_G985_PREVIEW_CERT: '1', SAP_G985_E2E_ARTIFACT: artifact };
  const proc = spawnSync(
    process.platform === 'win32' ? 'npx.cmd' : 'npx',
    ['--yes', 'tsx', 'scripts/qa/sap-g985-mvp-etl-001-e2e.mts'],
    { env, stdio: 'inherit', cwd: process.cwd(), shell: process.platform === 'win32' }
  );
  const path = join(process.cwd(), 'artifacts', artifact);
  const row = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : { dictamen: 'FAIL', exitCode: proc.status };
  results.push({ run: n, artifact, exitCode: proc.status, evidence: row });
  if (proc.status !== 0) break;
}

const pass = results.length === 3 && results.every((r) => (r as { exitCode: number }).exitCode === 0);
const out = {
  at: new Date().toISOString(),
  gate: 'SAP-G985-RC003-PREVIEW-E2E-TRIPLE',
  dictamen: pass ? 'FUNCTIONAL_PASS' : 'FAIL',
  runs: results,
};
mkdirSync(join(process.cwd(), 'artifacts'), { recursive: true });
writeFileSync(join(process.cwd(), 'artifacts', 'sap-g985-rc003-preview-e2e-triple.json'), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
process.exitCode = pass ? 0 : 1;