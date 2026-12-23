import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EquipmentSerialContext, IngressCycleContext } from './lab-certification.types';
import {
  evaluateLabGateTemporalApplicability,
  labGateEffectiveFromUtcInstant,
  readLabGateEffectiveFromDate,
} from './labGateEffectiveFrom';
import { validateLabGateFromRuns } from './lab-certification.policy';
import type { OntRun } from '@/modules/ont-runs/domain/types';
import { LAB_GATE_CERTIFICATION_TECHNOLOGY_IDS } from './labGateTechnologyScope';
import { createLabGateMandatoryPolicyForTests } from './labGateRuntimePolicy';

const equipment: EquipmentSerialContext = {
  seriesId: 'uuid',
  serviceOrderId: 'os',
  ingressCount: 1,
  aliases: ['SN-A'],
  primarySerial: 'SN-A',
  technologyId: LAB_GATE_CERTIFICATION_TECHNOLOGY_IDS.ONT_GPON,
  technologyName: 'ONT',
};

function runAt(recordedAt: string): OntRun {
  return {
    id: '1',
    runId: 'R1',
    kind: 'certification',
    station: 'LAB',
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
    recordedAt,
    reportJson: {
      dut: { serial: 'SN-A' },
      certificate_sheet: { rows: [{}, {}, {}, {}, {}, {}] },
    },
  };
}

describe('lab_gate_effective_from', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('valor por defecto 2026-11-29 sin env', () => {
    expect(readLabGateEffectiveFromDate()).toBe('2026-11-29');
    expect(labGateEffectiveFromUtcInstant()).toBe('2026-11-29T06:00:00.000Z');
  });

  it('permite override centralizado vía env', () => {
    vi.stubEnv('LAB_GATE_EFFECTIVE_FROM', '2027-01-01');
    expect(readLabGateEffectiveFromDate()).toBe('2027-01-01');
    expect(labGateEffectiveFromUtcInstant()).toBe('2027-01-01T06:00:00.000Z');
  });
});

describe('evaluateLabGateTemporalApplicability', () => {
  it('ingreso anterior al corte → ciclo legado', () => {
    const cycle: IngressCycleContext = {
      cycleStartAt: '2026-11-28T18:00:00.000Z',
      confidence: 'high',
      source: 'erp_audit_logs',
    };
    expect(evaluateLabGateTemporalApplicability(cycle)).toBe('NOT_APPLICABLE_LEGACY_CYCLE');
  });

  it('ingreso en el corte (00:00 GT = 06:00Z) → aplica obligatoriedad', () => {
    const cycle: IngressCycleContext = {
      cycleStartAt: '2026-11-29T06:00:00.000Z',
      confidence: 'high',
      source: 'warehouse_movements',
    };
    expect(evaluateLabGateTemporalApplicability(cycle)).toBe('APPLICABLE');
  });

  it('ingreso posterior al corte → aplica obligatoriedad', () => {
    const cycle: IngressCycleContext = {
      cycleStartAt: '2026-12-01T12:00:00.000Z',
      confidence: 'high',
      source: 'erp_audit_logs',
    };
    expect(evaluateLabGateTemporalApplicability(cycle)).toBe('APPLICABLE');
  });

  it('equipo antiguo con nuevo ciclo posterior al corte → aplica', () => {
    const cycle: IngressCycleContext = {
      cycleStartAt: '2026-12-15T08:00:00.000Z',
      confidence: 'high',
      source: 'warehouse_movements+audit',
    };
    expect(evaluateLabGateTemporalApplicability(cycle)).toBe('APPLICABLE');
  });

  it('sin fecha confiable (low) → requiere revisión, no exención automática', () => {
    const cycle: IngressCycleContext = { cycleStartAt: '2025-01-01T00:00:00Z', confidence: 'low' };
    expect(evaluateLabGateTemporalApplicability(cycle)).toBe('REQUIRES_REVIEW');
  });

  it('solo fallback series.created_at → requiere revisión (no evadir gate por creación de activo)', () => {
    const cycle: IngressCycleContext = {
      cycleStartAt: '2020-01-01T00:00:00Z',
      confidence: 'high',
      source: 'series.created_at',
    };
    expect(evaluateLabGateTemporalApplicability(cycle)).toBe('REQUIRES_REVIEW');
  });
});

describe('validateLabGateFromRuns — temporal', () => {
  it('ciclo legado no se interpreta como PASS aunque exista corrida', () => {
    const cycle: IngressCycleContext = {
      cycleStartAt: '2026-06-01T10:00:00.000Z',
      confidence: 'high',
      source: 'erp_audit_logs',
    };
    const r = validateLabGateFromRuns('INITIAL_DIAGNOSTIC', equipment, cycle, [runAt('2026-06-02T10:00:00Z')]);
    expect(r.state).toBe('NOT_APPLICABLE_LEGACY_CYCLE');
    expect(r.policyCompliant).toBe(true);
    expect(r.gateMandatory).toBe(false);
    expect(r.labVerdict).toBeUndefined();
    expect(r.runId).toBeUndefined();
  });

  it('ciclo posterior con MISSING sigue exigiendo corrida', () => {
    const cycle: IngressCycleContext = {
      cycleStartAt: '2026-11-30T10:00:00.000Z',
      confidence: 'high',
      source: 'erp_audit_logs',
    };
    const r = validateLabGateFromRuns(
      'INITIAL_DIAGNOSTIC',
      equipment,
      cycle,
      [],
      createLabGateMandatoryPolicyForTests(),
    );
    expect(r.state).toBe('MISSING');
    expect(r.gateMandatory).toBe(true);
    expect(r.policyCompliant).toBe(false);
  });
});