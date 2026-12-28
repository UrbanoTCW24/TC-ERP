import { describe, expect, it } from 'vitest';
import { buildObsoletoCatalogItems } from './parseSapObsoletoCatalogFile';

describe('parseSapObsoletoCatalogFile', () => {
  it('acepta filas solo con columna Serie', () => {
    const items = buildObsoletoCatalogItems([
      { Serie: 'ABC123' } as never,
      { Serie: 'DEF456' } as never,
    ]);
    expect(items).toHaveLength(2);
    expect(items.map((i) => i.serial)).toEqual(['ABC123', 'DEF456']);
  });

  it('deduplica series', () => {
    const items = buildObsoletoCatalogItems([
      { 'Número de serie': 'X1', Material: 'M1' } as never,
      { 'Número de serie': 'X1', Material: 'M2' } as never,
    ]);
    expect(items).toHaveLength(1);
    expect(items[0]?.material).toBe('M1');
  });
});