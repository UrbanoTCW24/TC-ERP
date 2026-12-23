import { describe, expect, it } from 'vitest';
import type { OntRun } from '@/modules/ont-runs/domain/types';
import { validateLabGateFromRuns } from '../domain/lab-certification.policy';
import { dedupeCanonicalSeriesIds } from './validateLabGateBatch';
import { toEquipmentSerialContext } from '../domain/equipmentSerialAliases';
import { LAB_GATE_CERTIFICATION_TECHNOLOGY_IDS } from '../domain/labGateTechnologyScope';
import { createLabGateMandatoryPolicyForTests } from '../domain/labGateRuntimePolicy';

describe('validateLabGateBatch helpers', () => {
  it('dos series de la misma OS producen un solo canonical id', () => {
    const ids = dedupeCanonicalSeriesIds([
      { id: 'uuid-a', service_order_id: 'os', serial_number: 'X' },
      { id: 'uuid-b', service_order_id: 'os', serial_number: 'Y' },
    ]);
    expect(ids).toEqual(['uuid-a']);
  });
});

describe('FAIL técnico con evidencia parcial', () => {
  it('permite FAIL sin labComplete si hay filas en certificate_sheet', () => {
    const run: OntRun = {
      id: '1',
      runId: 'LAB-002-9',
      kind: '',
      station: 'LAB',
      operator: '',
      verdict: 'FAIL',
      model: '',
      deviceType: 'ont',
      serial: 'MAC123',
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
      recordedAt: '2026-12-05T00:00:00Z',
      reportJson: {
        dut: { serial: 'MAC123' },
        certificate_sheet: { rows: [{}, {}, {}, {}] },
        flows: [{ id: 1 }],
      },
    };
    const equipment = toEquipmentSerialContext({
      id: 'eq',
      serial_number: 'MAC123',
      ingress_count: 1,
      models: {
        technology_id: LAB_GATE_CERTIFICATION_TECHNOLOGY_IDS.EMTA_DOCSIS_3_0,
        technologies: {
          id: LAB_GATE_CERTIFICATION_TECHNOLOGY_IDS.EMTA_DOCSIS_3_0,
          name: 'EMTA 3.0',
        },
      },
    });
    const r = validateLabGateFromRuns(
      'INITIAL_DIAGNOSTIC',
      equipment,
      { cycleStartAt: '2026-12-01T00:00:00Z', confidence: 'high', source: 'erp_audit_logs' },
      [run],
      createLabGateMandatoryPolicyForTests(),
    );
    expect(r.state).toBe('FAIL');
    expect(r.policyCompliant).toBe(true);
  });
});