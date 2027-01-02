import { describe, expect, it } from 'vitest';
import {
  analyzeSapSerialConsistency,
  assertSapSerialIndexConsistency,
  buildSapSerialIndex,
} from './parseSapUploadFile';

function row(serial: string, lote: string, material = '1005749') {
  return {
    Material: material,
    'Texto breve de material': 'QA',
    'Número de serie': serial,
    Centro: 'G985',
    Almacén: 'G000',
    Lote: lote,
    'Status del sistema': 'ALMA',
    'Lote de stock': lote,
  };
}

describe('analyzeSapSerialConsistency / soft-fail', () => {
  it('T01: archivo válido sin conflictos', () => {
    const report = analyzeSapSerialConsistency([
      row('AAA001', 'VALORADO'),
      row('AAA002', 'NOVALORAD'),
    ]);
    expect(report.conflictCount).toBe(0);
    expect(report.duplicateExactRows).toBe(0);
    const index = buildSapSerialIndex([row('AAA001', 'VALORADO'), row('AAA002', 'NOVALORAD')]);
    expect(index.serials).toHaveLength(2);
    expect(index.conflictSerials).toHaveLength(0);
  });

  it('T02: duplicados equivalentes sin error', () => {
    const report = assertSapSerialIndexConsistency([
      row('ABC123', 'VALORADO'),
      row('ABC123', 'VALORADO'),
    ]);
    expect(report.duplicateExactRows).toBe(1);
    expect(report.conflictCount).toBe(0);
    const index = buildSapSerialIndex([row('ABC123', 'VALORADO'), row('ABC123', 'VALORADO')]);
    expect(index.serials).toHaveLength(1);
    expect(index.equivalentDuplicateRows).toBe(1);
    expect(report.equivalentDuplicateVariants).toHaveLength(2);
  });

  it('T03: diferencia de material → CONFLICTO_MATERIAL; no throw', () => {
    const rows = [row('ABC123', 'VALORADO', '1005749'), row('ABC123', 'VALORADO', '1005750')];
    const report = analyzeSapSerialConsistency(rows);
    expect(report.conflictCount).toBe(1);
    expect(report.conflictVariants.every((v) => v.inconsistencyType === 'CONFLICTO_MATERIAL')).toBe(
      true
    );
    expect(report.conflictSerials).toContain('ABC123');
    const index = buildSapSerialIndex([...rows, row('OTHER99', 'VALORADO')]);
    expect(index.serials).toEqual(['OTHER99']);
    expect(index.conflictSerials).toContain('ABC123');
  });

  it('T04: diferencia de valoración → CONFLICTO_VALORACION; no throw', () => {
    const rows = [row('ABC123', 'VALORADO'), row('ABC123', 'NOVALORAD')];
    const report = analyzeSapSerialConsistency(rows);
    expect(report.conflictCount).toBe(1);
    expect(
      report.conflictVariants.every((v) => v.inconsistencyType === 'CONFLICTO_VALORACION')
    ).toBe(true);
    expect(() => assertSapSerialIndexConsistency(rows)).not.toThrow();
  });

  it('T05: ambos campos → CONFLICTO_MATERIAL_VALORACION', () => {
    const rows = [row('ABC123', 'VALORADO', '1005749'), row('ABC123', 'NOVALORAD', '1005750')];
    const report = analyzeSapSerialConsistency(rows);
    expect(report.conflictCount).toBe(1);
    expect(
      report.conflictVariants.every((v) => v.inconsistencyType === 'CONFLICTO_MATERIAL_VALORACION')
    ).toBe(true);
    expect(report.conflictVariants).toHaveLength(2);
  });

  it('conserva variantes originales (excel_row_number)', () => {
    const rows = [row('ABC123', 'VALORADO'), row('ABC123', 'NOVALORAD')];
    const report = analyzeSapSerialConsistency(rows);
    expect(report.conflictVariants.map((v) => v.excelRowNumber).sort()).toEqual([2, 3]);
  });

  it('registra LONGITUD_INVALIDA y la excluye del índice de staging', () => {
    const longSerial = '0'.repeat(83);
    const rows = [row('AAA001', 'VALORADO'), row(longSerial, 'VALORADO')];
    const report = analyzeSapSerialConsistency(rows);
    expect(report.invalidLengthVariants).toHaveLength(1);
    expect(report.invalidLengthVariants[0]?.inconsistencyType).toBe('LONGITUD_INVALIDA');
    expect(report.invalidLengthVariants[0]?.serialRaw).toBe(longSerial);
    expect(report.invalidLengthVariants[0]?.excelRowNumber).toBe(3);
    expect(report.conflictCount).toBe(0);
    const index = buildSapSerialIndex(rows);
    expect(index.serials).toEqual(['AAA001']);
    expect(index.invalidLengthVariants).toHaveLength(1);
  });
});
