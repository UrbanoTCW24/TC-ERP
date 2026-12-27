/**
 * Spot-check SAP CENAM: serie, material, texto breve, valoración, tecnología, fechas.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import * as XLSX from 'xlsx';
import { withQaPg } from './lib/qa-pg.mts';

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

function cell(row: unknown[], col: number): string {
  if (col < 0) return '';
  return String(row[col] ?? '').trim();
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
  const colSerie = findCol(headers, ['sn', 'serie', 'serial', 'no. de serie']);
  const colMaterialSap = findCol(headers, ['material sap', 'material_sap']);
  const colMaterialFinal =
    colMaterialSap >= 0 ? colMaterialSap : findCol(headers, ['material']);
  const colBrief = findCol(headers, ['texto breve', 'brief', 'descripción sap']);
  const colTech = findCol(headers, ['tecnolog']);
  const colFecha = findCol(headers, ['fecha de ingreso', 'fecha']);

  const samples: {
    serial: string;
    xlsxMaterial: string;
    xlsxBrief: string;
    xlsxTech: string;
    xlsxFecha: string;
  }[] = [];
  for (let i = 1; i < rows.length && samples.length < 30; i++) {
    const row = rows[i] ?? [];
    const serial = cell(row, colSerie);
    if (!serial || serial === 'SIN SERIE') continue;
    samples.push({
      serial,
      xlsxMaterial: cell(row, colMaterialFinal),
      xlsxBrief: cell(row, colBrief),
      xlsxTech: cell(row, colTech),
      xlsxFecha: cell(row, colFecha),
    });
  }

  if (samples.length === 0) {
    const summary = {
      file,
      sheet: sheetName,
      headers,
      colSerie,
      samples: 0,
      dictamen: 'CENAM_SAP_SPOTCHECK_FAIL_NO_SAMPLES',
    };
    console.log(JSON.stringify(summary));
    process.exit(1);
  }

  const serials = samples.map((s) => s.serial);
  const dbRows = await withQaPg(async (client) => {
    const res = await client.query<{
      serial_number: string;
      material: string | null;
      valuation: string | null;
      model_id: string | null;
    }>(
      `SELECT s.serial_number, s.material, s.valuation, s.model_id
       FROM public.series s WHERE s.serial_number = ANY($1::text[])`,
      [serials],
    );
    return res.rows;
  });

  const modelIds = [...new Set(dbRows.map((r) => r.model_id).filter(Boolean))] as string[];
  const modelMeta = await withQaPg(async (client) => {
    if (!modelIds.length) return [] as { id: string; name: string; tech: string | null }[];
    const res = await client.query<{ id: string; name: string; tech: string | null }>(
      `SELECT m.id::text, m.name, t.name AS tech
       FROM public.models m
       LEFT JOIN public.technologies t ON t.id = m.technology_id
       WHERE m.id = ANY($1::uuid[])`,
      [modelIds],
    );
    return res.rows;
  });
  const modelName = new Map(modelMeta.map((m) => [m.id, m.name]));
  const modelTech = new Map(modelMeta.map((m) => [m.id, m.tech ?? '']));

  const bySerial = new Map(dbRows.map((r) => [String(r.serial_number), r]));
  const mismatches: { serial: string; field: string; xlsx: string; db: string }[] = [];

  for (const s of samples) {
    const db = bySerial.get(s.serial);
    if (!db) {
      mismatches.push({ serial: s.serial, field: 'serie', xlsx: s.serial, db: 'NOT_FOUND' });
      continue;
    }
    const dbMaterial = String(db.material ?? '').trim();
    const mid = String(db.model_id ?? '');
    const dbBrief = modelName.get(mid) ?? '';
    const dbTech = modelTech.get(mid) ?? '';
  if (s.xlsxMaterial && dbMaterial && s.xlsxMaterial !== dbMaterial) {
      mismatches.push({ serial: s.serial, field: 'Material SAP', xlsx: s.xlsxMaterial, db: dbMaterial });
    }
    const valuation = String(db.valuation ?? '').trim();
    if (valuation && /^(valorado|novalorado)/i.test(valuation) && s.xlsxBrief === valuation) {
      mismatches.push({
        serial: s.serial,
        field: 'Texto breve (no debe ser valoración)',
        xlsx: s.xlsxBrief,
        db: dbBrief,
      });
    } else if (s.xlsxBrief && dbBrief && !s.xlsxBrief.toUpperCase().includes(dbBrief.toUpperCase().slice(0, 6))) {
      mismatches.push({ serial: s.serial, field: 'Texto breve', xlsx: s.xlsxBrief, db: dbBrief });
    }
    if (s.xlsxTech && dbTech && !s.xlsxTech.toUpperCase().includes(dbTech.toUpperCase().slice(0, 4))) {
      mismatches.push({ serial: s.serial, field: 'Tecnología', xlsx: s.xlsxTech, db: dbTech });
    }
    if (!s.xlsxFecha) {
      mismatches.push({ serial: s.serial, field: 'Fecha ingreso', xlsx: '', db: 'expected' });
    }
  }

  const summary = {
    file,
    sheet: sheetName,
    headers,
    samples: samples.length,
    mismatches: mismatches.slice(0, 20),
    mismatchCount: mismatches.length,
    dictamen:
      mismatches.length === 0 ? 'CENAM_SAP_SPOTCHECK_PASS' : 'CENAM_SAP_SPOTCHECK_REVIEW',
  };

  const outRoot = process.env.CENAM_RECOVERY_OUT?.trim();
  if (outRoot) {
    mkdirSync(outRoot, { recursive: true });
    writeFileSync(join(outRoot, 'cenam-sap-spotcheck.json'), JSON.stringify(summary, null, 2));
  }

  console.log(JSON.stringify(summary));
  if (samples.length === 0 || mismatches.length > 8) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});