import { describe, expect, it } from 'vitest';
import { assertSapSerialIndexConsistency, buildSapSerialIndex } from './parseSapUploadFile';

function row(serial: string, lote: string) {
  return {
    Material: '1005749',
    'Texto breve de material': 'QA',
    'Número de serie': serial,
    Centro: 'G985',
    Almacén: 'G000',
    Lote: lote,
    'Status del sistema': 'ALMA',
    'Lote de stock': lote,
  };
}

describe('assertSapSerialIndexConsistency', () => {
  it('cuenta duplicados exactos sin error', () => {
    const report = assertSapSerialIndexConsistency([
      row('ABC123', 'VALORADO'),
      row('ABC123', 'VALORADO'),
    ]);
    expect(report.duplicateExactRows).toBe(1);
    const index = buildSapSerialIndex([row('ABC123', 'VALORADO'), row('ABC123', 'VALORADO')]);
    expect(index.serials).toHaveLength(1);
  });

  it('rechaza material/valoración distinta en la misma serie', () => {
    expect(() =>
      assertSapSerialIndexConsistency([row('ABC123', 'VALORADO'), row('ABC123', 'NOVALORAD')])
    ).toThrow(/contradictoria/i);
  });
});