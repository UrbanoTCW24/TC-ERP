import { describe, expect, it } from 'vitest';
import type { OntRun } from './types';
import { resolveOntRunBrandModel } from './resolveOntRunBrandModel';

function ontRun(partial: Partial<OntRun> & Pick<OntRun, 'id' | 'runId' | 'serial'>): OntRun {
  return {
    kind: 'ont',
    station: '',
    operator: '',
    verdict: '',
    model: '',
    deviceType: 'ONT',
    mac: '',
    softwareVersion: '',
    hardwareVersion: '',
    txOpticalPower: '',
    rxOpticalPower: '',
    workingVoltage: '',
    biasCurrent: '',
    workingTemperature: '',
    wlanStatus: '',
    wlanChannel: '',
    ssid24: '',
    ssid50: '',
    wifiPassword24: '',
    wifiPassword50: '',
    throughput: [],
    recordedAt: '',
    reportJson: null,
    ...partial,
  };
}

describe('resolveOntRunBrandModel', () => {
  it('normaliza marca a mayúsculas', () => {
    const run = ontRun({
      id: '1',
      runId: 'TC-1',
      serial: 'SN',
      reportJson: { dut: { brand: 'Huawei' } },
    });
    expect(resolveOntRunBrandModel(run).brand).toBe('HUAWEI');
  });

  it('inferencia por modelo en mayúsculas', () => {
    const run = ontRun({
      id: '2',
      runId: 'TC-2',
      serial: 'SN',
      kind: 'emta',
      deviceType: 'EMTA',
      model: 'CG-3000',
      reportJson: {},
    });
    expect(resolveOntRunBrandModel(run).brand).toBe('HISTRON');
  });

  it('unifica HITRON y HISTRON como HISTRON', () => {
    const base = ontRun({
      id: '3',
      runId: 'TC-3',
      serial: 'SN',
      kind: 'emta',
      deviceType: 'EMTA',
      model: 'CG-3000',
      reportJson: {},
    });
    expect(
      resolveOntRunBrandModel({ ...base, reportJson: { dut: { brand: 'HITRON' } } }).brand
    ).toBe('HISTRON');
    expect(
      resolveOntRunBrandModel({ ...base, reportJson: { dut: { brand: 'Histron' } } }).brand
    ).toBe('HISTRON');
  });
});