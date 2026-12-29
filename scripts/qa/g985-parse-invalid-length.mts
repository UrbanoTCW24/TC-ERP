import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { parseSapUploadBuffer } from '../../src/lib/sap/parseSapUploadFile';

const filePath =
  process.env.G985_FILE ?? 'C:/Users/Usuario01/Downloads/G985 09.11.26.XLSX';

async function main() {
  const st = statSync(filePath);
  const buf = readFileSync(filePath);
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const parsed = await parseSapUploadBuffer(ab, 'G985 09.11.26.XLSX');
  const invalid = parsed.invalidLengthVariants.map((v) => ({
    excelRow: v.excelRowNumber,
    length: v.serialRaw.length,
    serialPrefix: v.serialRaw.slice(0, 12),
    type: v.inconsistencyType,
  }));
  const stagedLong = parsed.serials.filter((sn) => sn.length > 80);
  const out = {
    at: new Date().toISOString(),
    file: filePath,
    bytes: st.size,
    hash: parsed.hash,
    rowCount: parsed.rowCount,
    validSerials: parsed.serials.length,
    conflictCount: parsed.conflictCount,
    invalidLengthCount: parsed.invalidLengthVariants.length,
    invalidLengthVariants: invalid,
    stagedLongCount: stagedLong.length,
  };
  mkdirSync('artifacts/g985-intelligent-import', { recursive: true });
  writeFileSync(
    'artifacts/g985-intelligent-import/invalid-length-parse.json',
    JSON.stringify(out, null, 2)
  );
  console.log(JSON.stringify(out, null, 2));
  if (out.invalidLengthCount !== 4 || out.validSerials !== 149143 || out.stagedLongCount !== 0) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
