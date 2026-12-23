import { describe, expect, it } from 'vitest';
import {
  collectCpeRowsFromRun,
  filterEmtaSheetRowsForPrint,
  normalizeEmtaParamRowsForPrint,
  prepareRunForCertificatePrint,
} from './enrichCertificateSheetForPrint';
import { filterEmtaPage1Params } from './emtaCertificateDeduplication';
import type { OntRun } from './types';

const baseRun: OntRun = {
  id: '1',
  runId: 'LAB-005-TC-0032',
  kind: 'GPON',
  station: 'LAB-005',
  operator: '2',
  verdict: 'PASS',
  model: 'HG8145X6-10',
  deviceType: 'ONT',
  serial: '485754432AEB98B0',
  mac: 'fc:12:2c:dc:9a:c9',
  softwareVersion: 'V5R022',
  hardwareVersion: '2C6D.A',
  txOpticalPower: '2.1 dBm',
  rxOpticalPower: '-18 dBm',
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
  recordedAt: '2026-10-14T18:08:14.804Z',
  reportJson: {
    title: 'PERFIL ONT',
    global_verdict: 'PASS',
    station: 'LAB-005',
    dut: { serial: '485754432AEB98B0', model: 'HG8145X6-10' },
    flows: [{ case_id: '1', kind: 'lan', verdict: 'PASS', mbps_avg: 940, jitter_ms: 0.09, packet_loss_pct: 0 }],
  },
};

describe('prepareRunForCertificatePrint', () => {
  it('genera certificate_sheet con secciones IDENTIFICACIÓN / QOS / ÓPTICA', () => {
    const rows = collectCpeRowsFromRun(baseRun);
    expect(rows.some((r) => r.section === 'IDENTIFICACIÓN')).toBe(true);
    expect(rows.some((r) => r.section === 'QOS' && r.name === 'Throughput')).toBe(true);
    expect(rows.some((r) => r.section === 'ÓPTICA GPON')).toBe(true);

    const prepared = prepareRunForCertificatePrint(baseRun);
    const sheet = prepared.reportJson?.certificate_sheet as Record<string, unknown>;
    expect(Array.isArray(sheet.cpe_rows)).toBe(true);
    expect((sheet.cpe_rows as unknown[]).length).toBeGreaterThan(5);
    expect(sheet.headline_cpe).toBe('CERTIFICADO');
  });

  it('EMTA enriquece DOCSIS desde dut cuando el sheet está vacío', () => {
    const emtaRun: OntRun = {
      ...baseRun,
      runId: 'LAB-005-TC-0010',
      kind: 'emta',
      deviceType: 'EMTA',
      model: 'CG-2200',
      serial: '',
      verdict: 'FAIL',
      reportJson: {
        global_verdict: 'FAIL',
        station: 'LAB-005',
        dut: {
          model: 'CG-2200',
          docsis_status: 'Operational',
          ds_power: '-2 dBmV',
          ds_rows: [{ channel: 1, frequency_mhz: 573, power_dbmv: -2 }],
        },
      },
    };
    const prepared = prepareRunForCertificatePrint(emtaRun);
    const sheet = prepared.reportJson?.certificate_sheet as Record<string, unknown>;
    const rows = sheet.rows as { section: string; name: string }[];
    expect(rows.some((r) => r.section === 'DOCSIS')).toBe(true);
    expect(Array.isArray(sheet.ds_rows)).toBe(true);
    expect((sheet.ds_rows as unknown[]).length).toBe(1);
  });

  it('EMTA: quita filas LECTURA duplicadas del enrich cuando hay sheet del certificador', () => {
    const filtered = filterEmtaSheetRowsForPrint([
      {
        section: 'RF / CABLEMODEM',
        name: 'Estado DOCSIS',
        read: 'Docsis 3.1 · Permitido',
        expected: 'uno de: operational',
        state: 'No',
      },
      {
        section: 'IDENTIFICACIÓN',
        name: 'Marca / Modelo',
        read: 'KAON CG-3000',
        expected: '—',
        state: 'LECTURA',
      },
    ]);
    expect(filtered).toHaveLength(1);
    expect(filtered[0].name).toBe('Estado DOCSIS');
  });

  it('EMTA: DOCSIS operacional con lectura operativa → PERMITIDO', () => {
    const fixed = normalizeEmtaParamRowsForPrint([
      {
        section: 'DOCSIS',
        name: 'DOCSIS Operacional',
        read: 'DOCSIS Operacional',
        expected: 'Permitido',
        state: 'No',
      },
    ]);
    expect(fixed[0].state).toBe('PERMITIDO');
  });

  it('EMTA: deduplica SN TRAZABILIDAD vs IDENTIFICACIÓN y quita bloque enrich', () => {
    const filtered = filterEmtaPage1Params(
      [
        { section: 'TRAZABILIDAD', name: 'SN', read: 'ABC', expected: '—', state: 'LECTURA' },
        { section: 'IDENTIFICACIÓN', name: 'SN', read: 'ABC', expected: '—', state: 'LECTURA' },
        { section: 'RF / CABLEMODEM', name: 'Estado DOCSIS', read: 'Permitido', expected: 'ok', state: 'PERMITIDO' },
        { section: 'DOCSIS', name: 'Estado DOCSIS', read: 'Permitido', expected: '—', state: 'LECTURA' },
      ],
      {},
      { ds_rows: [{ channel: 1 }] }
    );
    expect(filtered.filter((r) => r.name === 'SN')).toHaveLength(1);
    expect(filtered[0].section).toBe('TRAZABILIDAD');
    expect(filtered.some((r) => r.section === 'IDENTIFICACIÓN')).toBe(false);
    expect(filtered.some((r) => r.section === 'DOCSIS')).toBe(false);
  });

  it('EMTA: lectura NO_MEDIDO no debe quedar en No', () => {
    const fixed = normalizeEmtaParamRowsForPrint([
      {
        section: 'RF / CABLEMODEM',
        name: 'DS Uncorrectables_Delta',
        read: 'NO_MEDIDO',
        expected: '≤ 10',
        state: 'No',
      },
    ]);
    expect(fixed[0].state).toBe('NO_MEDIDO');
  });

  it('EMTA TC-0745: Estado DOCSIS · Permitido no debe quedar en No', () => {
    const fixed = normalizeEmtaParamRowsForPrint([
      {
        section: 'RF / CABLEMODEM',
        name: 'Estado DOCSIS',
        read: 'Docsis 3.1 · Permitido',
        expected: 'uno de: operational, online, operacional',
        state: 'No',
      },
    ]);
    expect(fixed[0].state).toBe('PERMITIDO');
  });
});
