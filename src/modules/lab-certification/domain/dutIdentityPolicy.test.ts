import { describe, expect, it } from 'vitest';
import type { OntRun } from '@/modules/ont-runs/domain/types';
import { classifyLabRunState } from './labRunValidity';
import { dedupeCanonicalSeriesIds } from '../application/validateLabGateBatch';
import { buildSerialAliasesFromSeriesRow } from './equipmentSerialAliases';

describe('identidad DUT y dedupe OS', () => {
  it('hermanas S1–S4 comparten aliases → una evaluación lógica', () => {
    const aliases = buildSerialAliasesFromSeriesRow({
      id: '1',
      serial_number: 'GPON1',
      s2: 'MAC1',
      s3: null,
      s4: null,
    });
    expect(aliases).toHaveLength(2);
    const runForS2: OntRun = {
      id: 'r',
      runId: 'LAB-1',
      kind: '',
      station: '',
      operator: '',
      verdict: 'PASS',
      model: '',
      deviceType: '',
      serial: 'MAC1',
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
      recordedAt: '2026-03-01T00:00:00Z',
      reportJson: {
        dut: { serial: 'MAC1' },
        certificate_sheet: { rows: [{}, {}, {}, {}] },
      },
    };
    const aliasSet = new Set(aliases.map((a) => a.toUpperCase()));
    expect(classifyLabRunState(runForS2, aliasSet)).toBe('PASS');
  });

  it('dos filas misma OS → un canonical id', () => {
    const ids = dedupeCanonicalSeriesIds([
      { id: 'a', service_order_id: 'os-1', serial_number: 'X' },
      { id: 'b', service_order_id: 'os-1', serial_number: 'Y' },
    ]);
    expect(ids).toEqual(['a']);
  });

  it('dos OS distintas → dos canonical ids', () => {
    const ids = dedupeCanonicalSeriesIds([
      { id: 'a', service_order_id: 'os-1', serial_number: 'X' },
      { id: 'b', service_order_id: 'os-2', serial_number: 'Y' },
    ]);
    expect(ids).toHaveLength(2);
  });

  it('corrida de otro serial no autoriza (INVALID)', () => {
    const state = classifyLabRunState(
      {
        id: 'r',
        runId: 'L',
        kind: '',
        station: '',
        operator: '',
        verdict: 'PASS',
        model: '',
        deviceType: '',
        serial: 'OTHER',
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
        recordedAt: '2026-03-01T00:00:00Z',
        reportJson: { dut: { serial: 'OTHER' }, certificate_sheet: { rows: [{}, {}, {}, {}] } },
      },
      new Set(['MINE']),
    );
    expect(state).toBe('INVALID');
  });
});