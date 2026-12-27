/**
 * Spot-check SAP: Material SAP / Texto breve en XLSX CENAM vs series.material y modelo.
 *
 * Uso:
 *   npx tsx scripts/qa/cenam-sap-field-spotcheck.mts path/to/CENAM.xlsx
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import * as XLSX from 'xlsx';
import { createReportingCertServiceClient } from './lib/reporting-qa-auth.mts';

const file = process.argv[2];
if (!file) {
  console.error('Uso: cenam-sap-field-spotcheck.mts <xlsx>');
  process.exit(2);
}

function findCol(headers: string[], needles: string[]): number {
  const lower = headers.map((h) => h.toLowerCase());
  for (const n of needles) {
    const i = lower.findIndex((h) => h.includes(n.toLowerCase()));
    if (i >= 0) return i;
  }
  return -1;
}

async function main() {
  const buf = readFileSync(file);
  const wb = XLSX.read(buf, { type: 'buffer' });
  const sheetName =
    wb.SheetNames.find((n) => /ingreso/i.test(n)) ?? wb.SheetNames[0] ?? '';
  const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[sheetName], {
    header: 1,
    defval: '',
  }) as unknown[][];
  const headers = (rows[0] ?? []).map((c) => String(c ?? '').trim());
  const colSerie = findCol(headers, ['serie', 'serial']);
  const colMaterial = findCol(headers, ['material sap', 'material_sap', 'material']);
  const colBrief = findCol(headers, ['texto breve', 'brief']);

  const samples: { serial: string; xlsxMaterial: string; xlsxBrief: string }[] = [];
  for (let i = 1; i < rows.length && samples.length < 25; i++) {
    const row = rows[i] ?? [];
    const serial = String(row[colSerie] ?? '').trim();
    if (!serial) continue;
    samples.push({
      serial,
      xlsxMaterial: String(row[colMaterial] ?? '').trim(),
      xlsxBrief: String(row[colBrief] ?? '').trim(),
    });
  }

  const sb = createReportingCertServiceClient();
  const serials = samples.map((s) => s.serial);
  const { data: seriesRows, error } = await sb
    .from('series')
    .select('serial_number, material, model_id')
    .in('serial_number', serials);
  if (error) throw new Error(error.message);

  const modelIds = [...new Set((seriesRows ?? []).map((r) => r.model_id).filter(Boolean))];
  const { data: models } = await sb.from('models').select('id, name').in('id', modelIds);
  const modelName = new Map((models ?? []).map((m) => [String(m.id), String(m.name ?? '')]));

  const bySerial = new Map((seriesRows ?? []).map((r) => [String(r.serial_number), r]));
  const mismatches: { serial: string; field: string; xlsx: string; db: string }[] = [];

  for (const s of samples) {
    const db = bySerial.get(s.serial);
    if (!db) continue;
    const dbMaterial = String(db.material ?? '').trim();
    const dbBrief = modelName.get(String(db.model_id ?? '')) ?? '';
    if (s.xlsxMaterial && dbMaterial && s.xlsxMaterial !== dbMaterial) {
      mismatches.push({ serial: s.serial, field: 'Material SAP', xlsx: s.xlsxMaterial, db: dbMaterial });
    }
    if (s.xlsxBrief && dbBrief && !s.xlsxBrief.toLowerCase().includes(dbBrief.toLowerCase().slice(0, 8))) {
      mismatches.push({ serial: s.serial, field: 'Texto breve', xlsx: s.xlsxBrief, db: dbBrief });
    }
  }

  const summary = {
    file,
    sheet: sheetName,
    samples: samples.length,
    mismatches,
    dictamen: mismatches.length === 0 ? 'CENAM_SAP_SPOTCHECK_PASS' : 'CENAM_SAP_SPOTCHECK_REVIEW',
  };

  const outRoot = process.env.CENAM_RECOVERY_OUT?.trim();
  if (outRoot) {
    mkdirSync(outRoot, { recursive: true });
    writeFileSync(join(outRoot, 'cenam-sap-spotcheck.json'), JSON.stringify(summary, null, 2));
  }

  console.log(JSON.stringify(summary));
  if (mismatches.length > 5) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});