import { describe, expect, it } from 'vitest';
import type { OntRun } from '@/modules/ont-runs/domain/types';
import { compareRunsByRecordedAtDesc, pickLabRunForGate } from './pickLabRunForGate';

function run(partial: Partial<OntRun> & { runId: string; recordedAt: string; verdict: string; serial: string }): OntRun {
  return {
    id: partial.runId,
    runId: partial.runId,
    kind: '',
    station: 'LAB-002',
    operator: '',
    verdict: partial.verdict,
    model: '',
    deviceType: 'HG8145X6-10',
    serial: partial.serial,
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
    recordedAt: partial.recordedAt,
    reportJson: partial.reportJson ?? {
      dut: { serial: partial.serial },
      certificate_sheet: { rows: [{}, {}, {}, {}, {}, {}] },
    },
  };
}

describe('pickLabRunForGate', () => {
  const aliasSet = new Set(['SN001']);

  it('prefiere FAIL reciente sobre PASS histórico en el mismo ciclo', () => {
    const passOld = run({
      runId: 'R-OLD',
      recordedAt: '2026-01-01T10:00:00Z',
      verdict: 'PASS',
      serial: 'SN001',
    });
    const failNew = run({
      runId: 'R-NEW',
      recordedAt: '2026-01-02T10:00:00Z',
      verdict: 'FAIL',
      serial: 'SN001',
    });
    const picked = pickLabRunForGate([passOld, failNew], {
      gate: 'INITIAL_DIAGNOSTIC',
      aliasSet,
      cycleStartAt: '2025-12-01T00:00:00Z',
      cycleConfidence: 'high',
    });
    expect(picked.run?.runId).toBe('R-NEW');
    expect(picked.state).toBe('FAIL');
  });

  it('marca STALE cuando solo hay corrida anterior al ciclo', () => {
    const old = run({
      runId: 'R-OLD',
      recordedAt: '2025-06-01T10:00:00Z',
      verdict: 'PASS',
      serial: 'SN001',
    });
    const picked = pickLabRunForGate([old], {
      gate: 'INITIAL_DIAGNOSTIC',
      aliasSet,
      cycleStartAt: '2026-01-01T00:00:00Z',
      cycleConfidence: 'high',
    });
    expect(picked.stale).toBe(true);
    expect(picked.state).toBe('STALE');
  });

  it('ordena por recorded_at descendente', () => {
    const a = run({ runId: 'A', recordedAt: '2026-01-01T00:00:00Z', verdict: 'PASS', serial: 'SN001' });
    const b = run({ runId: 'B', recordedAt: '2026-02-01T00:00:00Z', verdict: 'PASS', serial: 'SN001' });
    expect(compareRunsByRecordedAtDesc(a, b)).toBeGreaterThan(0);
  });
});