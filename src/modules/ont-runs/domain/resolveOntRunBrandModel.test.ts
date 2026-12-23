import { describe, expect, it } from 'vitest';
import type { OntRun } from './types';
import { resolveOntRunBrandModel } from './resolveOntRunBrandModel';

describe('resolveOntRunBrandModel', () => {
  it('normaliza marca a mayúsculas', () => {
    const run: OntRun = {
      id: '1',
      runId: 'TC-1',
      serial: 'SN',
      kind: 'ont',
      deviceType: 'ONT',
      model: '',
      station: '',
      syncedAt: null,
      reportJson: { dut: { brand: 'Huawei' } },
    };
    expect(resolveOntRunBrandModel(run).brand).toBe('HUAWEI');
  });

  it('inferencia por modelo en mayúsculas', () => {
    const run: OntRun = {
      id: '2',
      runId: 'TC-2',
      serial: 'SN',
      kind: 'emta',
      deviceType: 'EMTA',
      model: 'CG-3000',
      station: '',
      syncedAt: null,
      reportJson: {},
    };
    expect(resolveOntRunBrandModel(run).brand).toBe('HISTRON');
  });

  it('unifica HITRON y HISTRON como HISTRON', () => {
    const base: OntRun = {
      id: '3',
      runId: 'TC-3',
      serial: 'SN',
      kind: 'emta',
      deviceType: 'EMTA',
      model: 'CG-3000',
      station: '',
      syncedAt: null,
      reportJson: {},
    };
    expect(
      resolveOntRunBrandModel({ ...base, reportJson: { dut: { brand: 'HITRON' } } }).brand
    ).toBe('HISTRON');
    expect(
      resolveOntRunBrandModel({ ...base, reportJson: { dut: { brand: 'Histron' } } }).brand
    ).toBe('HISTRON');
  });
});