import { describe, expect, it } from 'vitest';
import {
  filterOntAnexoFlows,
  filterOntMainParamRows,
  filterOntPage1Params,
  shouldRenderOntPhysicalTable,
} from './ontAnexoDeduplication';

describe('ontAnexoDeduplication', () => {
  const sampleFlows = [
    { case_id: 'SIM-FWD-LAN2-LAN4', kind: 'simultaneous', mbps_avg: 943.07, verdict: 'PASS' },
    { case_id: 'QOS-LAN1', kind: 'qos', verdict: 'PASS' },
    { case_id: 'WIFI-5', kind: 'wifi', source: 'WIFI5', destination: 'LAN2', mbps_avg: 211.67, verdict: 'PASS' },
  ];

  it('con tabla de puertos: solo Wi‑Fi en iPerf (sin SIM ni QOS vacío)', () => {
    const kept = filterOntAnexoFlows(sampleFlows, { hasPortsTable: true });
    expect(kept).toHaveLength(1);
    expect(kept[0]?.case_id).toBe('WIFI-5');
  });

  it('sin puertos: conserva SIM con lectura', () => {
    const kept = filterOntAnexoFlows(sampleFlows, { hasPortsTable: false });
    expect(kept.some((f) => f.case_id === 'SIM-FWD-LAN2-LAN4')).toBe(true);
    expect(kept.some((f) => f.case_id === 'QOS-LAN1')).toBe(false);
  });

  it('hoja 1 sin filas QOS LAN si hay puertos en report', () => {
    const rows = filterOntMainParamRows(
      [
        { section: 'WI-FI', name: 'Lectura 5.0 GHz', read: '211 Mbps', expected: '—', state: 'LECTURA' },
        { section: 'QOS', name: 'LAN 1', read: '943 Mbps', expected: '—', state: 'CUMPLE' },
      ],
      { ports: [{ logical_name: 'LAN1' }] }
    );
    expect(rows.some((r) => r.name === 'LAN 1')).toBe(false);
    expect(rows.some((r) => r.section === 'WI-FI')).toBe(true);
  });

  it('hoja 1 sin óptica ni lectura Wi‑Fi si van en anexo', () => {
    const rows = filterOntPage1Params(
      [
        { section: 'ÓPTICA GPON', name: 'Potencia RX', read: '-16 dBm', expected: '—', state: 'CUMPLE' },
        { section: 'WI-FI', name: 'Lectura 2.4 GHz', read: '80 Mbps', expected: '—', state: 'LECTURA' },
        { section: 'WI-FI', name: 'SSID 2.4 GHz', read: 'MYSSID', expected: '—', state: 'LECTURA' },
      ],
      { ports: [{ logical_name: 'LAN1' }] },
      { optical_chart: '<svg></svg>' }
    );
    expect(rows.some((r) => r.section === 'ÓPTICA GPON')).toBe(false);
    expect(rows.some((r) => r.name.startsWith('Lectura'))).toBe(false);
    expect(rows.some((r) => r.name.includes('SSID'))).toBe(true);
  });

  it('omite tabla física cuando solo replica LAN de ports', () => {
    const physical = [
      { name: 'LAN1', read: '943.05 Mbps RX', expected: 'Perfil estación', state: 'PASS' },
    ];
    expect(
      shouldRenderOntPhysicalTable(physical, {
        ports: [{ logical_name: 'LAN1' }],
      })
    ).toBe(false);
  });
});