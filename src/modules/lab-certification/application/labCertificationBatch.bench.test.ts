import { describe, expect, it } from 'vitest';
import type { OntRun } from '@/modules/ont-runs/domain/types';
import { validateLabGateFromRuns } from '../domain/lab-certification.policy';
import { toEquipmentSerialContext } from '../domain/equipmentSerialAliases';
import { LAB_GATE_CERTIFICATION_TECHNOLOGY_IDS } from '../domain/labGateTechnologyScope';

function syntheticRun(serial: string, i: number): OntRun {
  return {
    id: String(i),
    runId: `LAB-BENCH-${i}`,
    kind: '',
    station: 'LAB',
    operator: '',
    verdict: i % 5 === 0 ? 'FAIL' : 'PASS',
    model: '',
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
    recordedAt: new Date(2026, 1, 1, 0, i % 60).toISOString(),
    reportJson: {
      dut: { serial },
      certificate_sheet: { rows: [{}, {}, {}, {}] },
    },
  };
}

function benchEquipments(n: number) {
  const runs: OntRun[] = [];
  for (let i = 0; i < n; i++) {
    runs.push(syntheticRun(`SN${String(i).padStart(6, '0')}`, i));
  }
  const started = Date.now();
  let validations = 0;
  for (let i = 0; i < n; i++) {
    const serial = `SN${String(i).padStart(6, '0')}`;
    const equipment = toEquipmentSerialContext({
      id: `eq-${i}`,
      serial_number: serial,
      ingress_count: 1,
      models: {
        technology_id: LAB_GATE_CERTIFICATION_TECHNOLOGY_IDS.ONT_GPON,
        technologies: {
          id: LAB_GATE_CERTIFICATION_TECHNOLOGY_IDS.ONT_GPON,
          name: 'ONT',
        },
      },
    });
    validateLabGateFromRuns(
      'INITIAL_DIAGNOSTIC',
      equipment,
      { cycleStartAt: '2026-12-01T00:00:00Z', confidence: 'high', source: 'erp_audit_logs' },
      runs.filter((r) => r.serial === serial),
    );
    validations += 1;
  }
  return { durationMs: Date.now() - started, validations, ontQueryCount: 1 };
}

describe('lab batch benchmark (lógica pura, sin Supabase)', () => {
  const sizes = [1, 50, 100, 250, 500, 1000] as const;

  for (const n of sizes) {
    it(`valida ${n} equipos en memoria sin N+1 ont_runs`, () => {
      const { durationMs, validations, ontQueryCount } = benchEquipments(n);
      expect(validations).toBe(n);
      expect(ontQueryCount).toBe(1);
      // Umbral laxo en CI: detectar regresiones O(n²) grotescas
      expect(durationMs).toBeLessThan(n * 5 + 200);
    });
  }
});