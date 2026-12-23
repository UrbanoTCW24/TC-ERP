import { describe, expect, it } from 'vitest';
import { renderOntCertificateAnexoFromReport } from './certificateAnexoHtml';

describe('renderOntCertificateAnexoFromReport', () => {
  it('anexo ONT: Wi‑Fi + puertos LAN sin duplicar SIM ni física', () => {
    const html = renderOntCertificateAnexoFromReport({
      flows: [
        { case_id: 'SIM-FWD-LAN2-LAN4', kind: 'simultaneous', mbps_avg: 943.07, verdict: 'PASS' },
        { case_id: 'WIFI-5', kind: 'wifi', source: 'WIFI5', destination: 'LAN2', mbps_avg: 211.67, verdict: 'PASS' },
        { case_id: 'WIFI-2.4', kind: 'wifi', source: 'WIFI2.4', destination: 'LAN2', mbps_avg: 80.26, verdict: 'PASS' },
      ],
      ports: [
        { logical_name: 'LAN1', verdict: 'PASS', rx_mbps: 943.05, physical_verdict: 'PASS', link: { speed_mbps: 1000 } },
        { logical_name: 'LAN2', verdict: 'PASS', rx_mbps: 943.16, physical_verdict: 'PASS', link: { speed_mbps: 1000 } },
      ],
    });
    expect(html).toContain('Tráfico Wi‑Fi');
    expect(html).toContain('211.67');
    expect(html).toContain('LECTURA');
    expect(html).toContain('Tráfico Wi‑Fi y puertos LAN');
    expect(html).toContain('943.05');
    expect(html).toContain('anexo-combined');
    expect(html).not.toContain('SIM-FWD');
  });
});