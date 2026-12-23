import { describe, expect, it } from 'vitest';
import {
  explainManualLoteInvalid,
  isValidManualLoteCode,
  normalizeManualLoteCode,
} from './claroTscLabelCatalog';

describe('claroTscLabelCatalog', () => {
  it('normaliza lote manual', () => {
    expect(normalizeManualLoteCode(' rp20170601 ')).toBe('RP20170601');
  });

  it('valida formato de lote', () => {
    expect(isValidManualLoteCode('RP20170601')).toBe(true);
    expect(isValidManualLoteCode('')).toBe(false);
    expect(isValidManualLoteCode('!!')).toBe(false);
  });

  it('explica lote inválido', () => {
    expect(explainManualLoteInvalid('')).toMatch(/Escriba/);
    expect(explainManualLoteInvalid('RP20170601')).toBeNull();
  });
});