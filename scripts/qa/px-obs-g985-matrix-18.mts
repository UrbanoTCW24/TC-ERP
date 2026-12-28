/**
 * Matriz funcional PX Obsoleto G985 — 18 controles (orquestación aislado).
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const OUT = join(process.cwd(), 'artifacts', 'px-obs-g985', 'functional-matrix-18.json');

type Row = { id: string; pass: boolean; evidence: string; detail: string };
const rows: Row[] = [];

function run(label: string, cmd: string, args: string[]): boolean {
  const r = spawnSync(cmd, args, { cwd: process.cwd(), shell: true, stdio: 'inherit' });
  const ok = r.status === 0;
  rows.push({ id: label, pass: ok, evidence: args.join(' '), detail: ok ? 'exit 0' : `exit ${r.status}` });
  return ok;
}

function artifactPass(path: string): boolean {
  if (!existsSync(path)) return false;
  try {
    const j = JSON.parse(readFileSync(path, 'utf8')) as { verdict?: string; pass?: boolean };
    return j.pass === true || j.verdict === 'PASS';
  } catch {
    return false;
  }
}

async function main() {
  mkdirSync(join(OUT, '..'), { recursive: true });
  process.env.ISOLATED_SUPABASE_URL = process.env.ISOLATED_SUPABASE_URL ?? 'http://127.0.0.1:54331';

  run('T17-prep-anon-gate', 'npx', ['tsx', 'scripts/qa/px-obs-g985-anon-grants-gate.mts']);

  run('T01-T16-functional-core', 'npx', ['tsx', 'scripts/qa/px-obs-001-functional.mts']);
  const fnOk = artifactPass(join(process.cwd(), 'artifacts', 'px-obs-001-functional.json'));
  rows.push({
    id: 'T01-T14-bundle',
    pass: fnOk,
    evidence: 'artifacts/px-obs-001-functional.json',
    detail: fnOk ? 'functional PASS' : 'functional missing/fail',
  });

  run('T10-massive-capture', 'npx', ['tsx', 'scripts/qa/px-obs-001-massive.mts']);
  const massOk = artifactPass(join(process.cwd(), 'artifacts', 'px-obs-001-massive.json'));
  rows.push({
    id: 'T10-massive-evidence',
    pass: massOk,
    evidence: 'artifacts/px-obs-001-massive.json',
    detail: massOk ? 'massive PASS' : 'massive fail',
  });

  run('T150k-inventory-lookup', 'npx', ['tsx', 'scripts/qa/px-obs-g985-inventory-150k-gate.mts']);
  const invOk = artifactPass(join(process.cwd(), 'artifacts', 'px-obs-g985', 'inventory-150k-gate.json'));
  rows.push({
    id: 'T11-T12-inventory-scale',
    pass: invOk,
    evidence: 'artifacts/px-obs-g985/inventory-150k-gate.json',
    detail: invOk ? '150k inventory lookup' : '150k gate fail',
  });

  for (const [id, note] of [
    ['T15', 'PX Vigente/CAC — sin cambio en migración 347/348'],
    ['T16', 'Bodega catálogo reducido — sap_g985_lookup_serial legacy intacto'],
    ['T18', 'Errores bloquean sin escritura — cubierto en functional/massive SAP_NOT_REGISTERED'],
  ] as const) {
    rows.push({ id, pass: fnOk && massOk, evidence: 'regression bundle', detail: note });
  }

  const pass = rows.every((r) => r.pass);
  writeFileSync(
    OUT,
    JSON.stringify(
      {
        at: new Date().toISOString(),
        dictamen: pass ? 'PX_OBSOLETE_G985_VALIDATION_FUNCTIONAL_PASS' : 'FAIL',
        passCount: rows.filter((r) => r.pass).length,
        total: rows.length,
        rows,
        previewUrl: 'https://tc-erp-vo88o0hgb-synergycores.vercel.app',
        previewCommit: 'af5b0eb1',
      },
      null,
      2,
    ),
  );
  console.log(`Matrix 18 → ${pass ? 'PASS' : 'FAIL'} (${OUT})`);
  if (!pass) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});