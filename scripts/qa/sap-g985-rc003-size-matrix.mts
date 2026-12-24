/**
 * RC-003 — una escritura XLSX por objetivo MiB (filas G985 válidas, escala lineal desde referencia E2E).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { estimateXlsxUncompressedBytes, writeG985Xlsx } from './sap-g985-g985-xlsx-size.ts';

/** Referencia medida MVP-ETL-001 E2E (149159 filas). */
const REF_ROWS = 149_159;
const REF_BYTES = 16_867_056;

const TARGETS_MIB = [10, 20, 30, 40, 48, 49];

function rowsForTargetBytes(targetBytes: number): number {
  return Math.max(1_000, Math.floor((REF_ROWS * targetBytes) / REF_BYTES));
}

async function main() {
  const dir = join(tmpdir(), 'sap-g985-size-matrix');
  mkdirSync(dir, { recursive: true });
  const samples = TARGETS_MIB.map((mib) => {
    const targetBytes = mib * 1024 * 1024;
    const rows = rowsForTargetBytes(targetBytes);
    const path = join(dir, `g985-${mib}mib.xlsx`);
    const fileBytes = writeG985Xlsx(path, rows);
    return {
      targetMiB: mib,
      targetBytes,
      rows,
      fileBytes,
      fileMiB: Math.round((fileBytes / 1024 / 1024) * 100) / 100,
      estimatedUncompressedBytes: estimateXlsxUncompressedBytes(rows),
    };
  });
  const capRows = rowsForTargetBytes(50 * 1024 * 1024 - 50_000);
  const capBytes = writeG985Xlsx(join(dir, 'g985-50mib-cap.xlsx'), capRows);
  const evidence = {
    at: new Date().toISOString(),
    reference: { rows: REF_ROWS, fileBytes: REF_BYTES },
    note: 'Una pasada de escritura por muestra; filas escaladas linealmente desde referencia real.',
    samples,
    bucketCap50MiB: {
      rows: capRows,
      fileBytes: capBytes,
      fileMiB: Math.round((capBytes / 1024 / 1024) * 100) / 100,
      estimatedUncompressedBytes: estimateXlsxUncompressedBytes(capRows),
    },
  };
  const out = join(process.cwd(), 'artifacts', 'sap-g985-rc003-size-matrix.json');
  mkdirSync(join(process.cwd(), 'artifacts'), { recursive: true });
  writeFileSync(out, JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify(evidence, null, 2));
}

void main();