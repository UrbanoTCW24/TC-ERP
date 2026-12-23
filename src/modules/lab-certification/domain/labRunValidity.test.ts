import { describe, expect, it } from 'vitest';
import type { OntRun } from '@/modules/ont-runs/domain/types';
import { classifyLabRunState } from './labRunValidity';
import { validateLabGateFromRuns } from './lab-certification.policy';
import type { EquipmentSerialContext, IngressCycleContext } from './lab-certification.types';
import { LAB_GATE_CERTIFICATION_TECHNOLOGY_IDS } from './labGateTechnologyScope';
import { createLabGateMandatoryPolicyForTests } from './labGateRuntimePolicy';

function baseRun(overrides: Partial<OntRun> = {}): OntRun {
  return {
    id: '1',
    runId: 'LAB-002-0001',
    kind: 'certification',
    station: 'LAB-002',
    operator: 'op',
    verdict: 'PASS',
    model: 'X',
    deviceType: 'ont',
    serial: 'SN-A',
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
    recordedAt: '2026-12-02T12:00:00Z',
    reportJson: {
      dut: { serial: 'SN-A' },
      certificate_sheet: { rows: [{}, {}, {}, {}, {}, {}] },
    },
    ...overrides,
  };
}

const equipment: EquipmentSerialContext = {
  seriesId: 'uuid',
  serviceOrderId: 'os',
  ingressCount: 1,
  aliases: ['SN-A'],
  primarySerial: 'SN-A',
  technologyId: LAB_GATE_CERTIFICATION_TECHNOLOGY_IDS.ONT_GPON,
  technologyName: 'ONT',
};

const cycle: IngressCycleContext = {
  cycleStartAt: '2026-12-01T00:00:00Z',
  confidence: 'high',
  source: 'erp_audit_logs',
};

describe('classifyLabRunState', () => {
  it('acepta FAIL con evidencia mínima', () => {
    const state = classifyLabRunState(baseRun({ verdict: 'FAIL' }), new Set(['SN-A']));
    expect(state).toBe('FAIL');
  });

  it('rechaza NOT_RUN', () => {
    expect(classifyLabRunState(baseRun({ verdict: 'NOT_RUN', reportJson: {} }), new Set(['SN-A']))).toBe(
      'NOT_RUN',
    );
  });

  it('trata SKIPPED como ABORTED', () => {
    expect(
      classifyLabRunState(
        baseRun({ verdict: 'SKIPPED', reportJson: { dut: { serial: 'SN-A' } } }),
        new Set(['SN-A']),
      ),
    ).toBe('ABORTED');
  });

  it('trata INCONCLUSIVE como ABORTED', () => {
    expect(classifyLabRunState(baseRun({ verdict: 'INCONCLUSIVE' }), new Set(['SN-A']))).toBe('ABORTED');
  });

  it('rechaza corrida de otro DUT', () => {
    expect(
      classifyLabRunState(
        baseRun({ serial: 'OTHER', reportJson: { dut: { serial: 'OTHER' } } }),
        new Set(['SN-A']),
      ),
    ).toBe('INVALID');
  });

  it('rechaza stub sin bytes suficientes', () => {
    expect(
      classifyLabRunState(
        baseRun({ reportJson: { dut: { serial: 'SN-A' } } }),
        new Set(['SN-A']),
      ),
    ).toBe('INCOMPLETE');
  });
});

describe('validateLabGateFromRuns', () => {
  it('PASS válido cumple política', () => {
    const r = validateLabGateFromRuns(
      'INITIAL_DIAGNOSTIC',
      equipment,
      cycle,
      [baseRun()],
      createLabGateMandatoryPolicyForTests(),
    );
    expect(r.policyCompliant).toBe(true);
    expect(r.labVerdict).toBe('PASS');
  });

  it('sin corrida → MISSING', () => {
    const r = validateLabGateFromRuns('INITIAL_DIAGNOSTIC', equipment, cycle, []);
    expect(r.state).toBe('MISSING');
    expect(r.policyCompliant).toBe(false);
  });

  it('vigencia UNKNOWN bloquea cumplimiento', () => {
    const r = validateLabGateFromRuns('INITIAL_DIAGNOSTIC', equipment, {
      cycleStartAt: null,
      confidence: 'low',
    }, [baseRun()]);
    expect(r.vigencyStatus).toBe('UNKNOWN');
    expect(r.policyCompliant).toBe(false);
  });
});