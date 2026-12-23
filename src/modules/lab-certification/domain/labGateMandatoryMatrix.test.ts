import { describe, expect, it } from 'vitest';
import type { OntRun } from '@/modules/ont-runs/domain/types';
import type { EquipmentSerialContext, IngressCycleContext } from './lab-certification.types';
import { LAB_GATE_CERTIFICATION_TECHNOLOGY_IDS } from './labGateTechnologyScope';
import { validateLabGateFromRuns } from './lab-certification.policy';
import { toEquipmentSerialContext } from './equipmentSerialAliases';
import { createLabGateMandatoryPolicyForTests, createDefaultLabGateRuntimePolicy } from './labGateRuntimePolicy';

const MANDATORY_POLICY = createLabGateMandatoryPolicyForTests();
const DEFAULT_POLICY = createDefaultLabGateRuntimePolicy();

const CYCLE_IN_SCOPE: IngressCycleContext = {
  cycleStartAt: '2026-12-01T10:00:00.000Z',
  confidence: 'high',
  source: 'erp_audit_logs',
};

const CYCLE_LEGACY: IngressCycleContext = {
  cycleStartAt: '2026-06-01T10:00:00.000Z',
  confidence: 'high',
  source: 'warehouse_movements',
};

const TECH_IPTV = '6b304962-e74c-4346-a767-3167f55812e1';
const TECH_STB = '0e01afbc-8cdf-4065-b518-f234079613aa';
const TECH_DTH = '66fb667e-6350-41f5-bc37-90a0f03be577';

function equipment(
  technologyId: string | null,
  technologyName?: string,
): EquipmentSerialContext {
  return toEquipmentSerialContext({
    id: 'eq-1',
    serial_number: 'SN-MATRIX',
    ingress_count: 1,
    models: technologyId
      ? {
          technology_id: technologyId,
          technologies: { id: technologyId, name: technologyName ?? '—' },
        }
      : null,
  });
}

function passRun(serial = 'SN-MATRIX'): OntRun {
  return {
    id: '1',
    runId: 'RUN-PASS',
    kind: 'certification',
    station: 'LAB-002',
    operator: 'op',
    verdict: 'PASS',
    model: 'X',
    deviceType: 'ont',
    serial,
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
    recordedAt: '2026-12-02T12:00:00.000Z',
    reportJson: {
      dut: { serial },
      certificate_sheet: { rows: [{}, {}, {}, {}, {}, {}] },
    },
  };
}

describe('matriz obligatoriedad por tecnología (Fase 1.3)', () => {
  const eligibleCases = [
    { label: 'ONT', id: LAB_GATE_CERTIFICATION_TECHNOLOGY_IDS.ONT_GPON, name: 'ONT' },
    { label: 'EMTA 3.0', id: LAB_GATE_CERTIFICATION_TECHNOLOGY_IDS.EMTA_DOCSIS_3_0, name: 'EMTA 3.0' },
    { label: 'EMTA 3.1', id: LAB_GATE_CERTIFICATION_TECHNOLOGY_IDS.EMTA_DOCSIS_3_1, name: 'EMTA 3.1' },
  ] as const;

  for (const { label, id, name } of eligibleCases) {
    it(`${label} sin certificación → MISSING (obligatorio)`, () => {
      const eq = equipment(id, name);
      const r = validateLabGateFromRuns('INITIAL_DIAGNOSTIC', eq, CYCLE_IN_SCOPE, [], MANDATORY_POLICY);
      expect(r.state).toBe('MISSING');
      expect(r.gateMandatory).toBe(true);
      expect(r.policyCompliant).toBe(false);
    });

    it(`${label} con PASS vigente → cumple`, () => {
      const eq = equipment(id, name);
      const r = validateLabGateFromRuns('INITIAL_DIAGNOSTIC', eq, CYCLE_IN_SCOPE, [passRun()], MANDATORY_POLICY);
      expect(r.state).toBe('PASS');
      expect(r.policyCompliant).toBe(true);
      expect(r.labVerdict).toBe('PASS');
    });

    it(`${label} ciclo anterior al corte → legado`, () => {
      const eq = equipment(id, name);
      const r = validateLabGateFromRuns('INITIAL_DIAGNOSTIC', eq, CYCLE_LEGACY, [passRun()]);
      expect(r.state).toBe('NOT_APPLICABLE_LEGACY_CYCLE');
      expect(r.labVerdict).toBeUndefined();
    });
  }

  const outOfScope = [
    { label: 'IPTV', id: TECH_IPTV },
    { label: 'STB', id: TECH_STB },
    { label: 'DTH', id: TECH_DTH },
  ];

  for (const { label, id } of outOfScope) {
    it(`${label} sin certificación → fuera de alcance (no rechazo por lab)`, () => {
      const r = validateLabGateFromRuns(
        'INITIAL_DIAGNOSTIC',
        equipment(id, label),
        CYCLE_IN_SCOPE,
        [],
        DEFAULT_POLICY,
      );
      expect(r.state).toBe('NOT_APPLICABLE_TECHNOLOGY');
      expect(r.policyCompliant).toBe(true);
      expect(r.gateMandatory).toBe(false);
      expect(r.labVerdict).toBeUndefined();
    });
  }

  it('tecnología desconocida → REQUIRES_REVIEW', () => {
    const r = validateLabGateFromRuns('INITIAL_DIAGNOSTIC', equipment(null), CYCLE_IN_SCOPE, [], DEFAULT_POLICY);
    expect(r.state).toBe('REQUIRES_REVIEW');
    expect(r.policyCompliant).toBe(false);
    expect(r.labVerdict).toBeUndefined();
  });

  it('reingreso posterior al corte en equipo antiguo (ONT) → obligatorio', () => {
    const eq = equipment(
      LAB_GATE_CERTIFICATION_TECHNOLOGY_IDS.ONT_GPON,
      'ONT',
    );
    const reentry: IngressCycleContext = {
      cycleStartAt: '2026-12-20T08:00:00.000Z',
      confidence: 'high',
      source: 'warehouse_movements+audit',
    };
    const r = validateLabGateFromRuns('INITIAL_DIAGNOSTIC', eq, reentry, [], MANDATORY_POLICY);
    expect(r.gateMandatory).toBe(true);
    expect(r.state).toBe('MISSING');
  });

  it('lote mixto: ONT obligatorio vs IPTV exento en la misma evaluación', () => {
    const ont = validateLabGateFromRuns(
      'INITIAL_DIAGNOSTIC',
      equipment(LAB_GATE_CERTIFICATION_TECHNOLOGY_IDS.ONT_GPON, 'ONT'),
      CYCLE_IN_SCOPE,
      [],
      MANDATORY_POLICY,
    );
    const iptv = validateLabGateFromRuns(
      'INITIAL_DIAGNOSTIC',
      equipment(TECH_IPTV, 'IPTV'),
      CYCLE_IN_SCOPE,
      [],
      DEFAULT_POLICY,
    );
    expect(ont.state).toBe('MISSING');
    expect(iptv.state).toBe('NOT_APPLICABLE_TECHNOLOGY');
  });
});