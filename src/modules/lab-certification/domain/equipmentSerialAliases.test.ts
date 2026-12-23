import { describe, expect, it } from 'vitest';
import { buildSerialAliasesFromSeriesRow, toEquipmentSerialContext } from './equipmentSerialAliases';
import { dedupeCanonicalSeriesIds } from '../application/validateLabGateBatch';

describe('equipmentSerialAliases', () => {
  it('agrega hermanas S1–S4 al mismo conjunto de aliases', () => {
    const aliases = buildSerialAliasesFromSeriesRow({
      id: 'a',
      serial_number: 'SN1',
      s2: 'SN2',
      s3: null,
      s4: 'sn4',
    });
    expect(aliases).toContain('SN1');
    expect(aliases).toContain('SN2');
    expect(aliases).toContain('SN4');
  });

  it('dedupeCanonicalSeriesIds colapsa hermanas de la misma OS', () => {
    const canonical = dedupeCanonicalSeriesIds([
      { id: 's1', service_order_id: 'os-1', serial_number: 'A' },
      { id: 's2', service_order_id: 'os-1', serial_number: 'B' },
      { id: 's3', service_order_id: 'os-2', serial_number: 'C' },
    ]);
    expect(canonical).toHaveLength(2);
    expect(canonical).toContain('s1');
    expect(canonical).toContain('s3');
  });
});