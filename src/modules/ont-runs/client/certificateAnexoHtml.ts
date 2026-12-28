import {
  filterOntAnexoFlows,
  isWifiFlow,
  reportHasEthernetPorts,
} from './ontAnexoDeduplication';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function str(value: unknown): string {
  if (value == null) return '—';
  if (typeof value === 'string') return value.trim() || '—';
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '—';
}

function flowStatusForPrint(flow: Record<string, unknown>): string {
  return isWifiFlow(flow) ? 'LECTURA' : str(flow.verdict);
}

function renderCombinedAnexoTable(
  flows: Record<string, unknown>[],
  ports: Record<string, unknown>[]
): string {
  const wifiBody = flows
    .map(
      (flow) => `<tr>
        <td>Wi‑Fi</td>
        <td>${escapeHtml(str(flow.case_id))}</td>
        <td class="rf-num">${flow.mbps_avg != null ? Number(flow.mbps_avg).toFixed(2) : '—'}</td>
        <td class="comply-read">${escapeHtml(flowStatusForPrint(flow))}</td>
      </tr>`
    )
    .join('');

  const portBody = ports
    .map((port) => {
      const link = isPlainObject(port.link) ? port.link : {};
      return `<tr>
        <td>Ethernet</td>
        <td>${escapeHtml(str(port.logical_name))} · ${escapeHtml(str(link.speed_mbps))} Mbps</td>
        <td class="rf-num">${port.rx_mbps != null ? Number(port.rx_mbps).toFixed(2) : '—'}</td>
        <td>${escapeHtml(str(port.verdict))} / ${escapeHtml(str(port.physical_verdict))}</td>
      </tr>`;
    })
    .join('');

  return `
    <div class="section-title">Tráfico Wi‑Fi y puertos LAN</div>
    <table class="params params-dense anexo-combined">
      <thead><tr><th>Área</th><th>Prueba</th><th>Lectura (Mbps)</th><th>Estado</th></tr></thead>
      <tbody>${wifiBody}${portBody}</tbody>
    </table>`;
}

/** Anexo hoja 2 — óptico + tráfico/puertos compacto (2 hojas carta). */
export function renderOntCertificateAnexoFromReport(report: Record<string, unknown>): string {
  const hasPortsTable = reportHasEthernetPorts(report);
  const flowsForPrint = filterOntAnexoFlows(
    Array.isArray(report.flows) ? report.flows : [],
    { hasPortsTable },
  );
  const ports = Array.isArray(report.ports)
    ? report.ports.filter(isPlainObject)
    : [];

  if (flowsForPrint.length > 0 && ports.length > 0) {
    return renderCombinedAnexoTable(flowsForPrint, ports);
  }

  let html = '';
  if (flowsForPrint.length > 0) {
    const body = flowsForPrint
      .map(
        (flow) => `<tr>
          <td>${escapeHtml(str(flow.case_id))}</td>
          <td>${escapeHtml(str(flow.kind))}</td>
          <td>${escapeHtml(str(flow.source))} → ${escapeHtml(str(flow.destination))}</td>
          <td class="rf-num">${flow.mbps_avg != null ? Number(flow.mbps_avg).toFixed(2) : '—'}</td>
          <td class="comply-read">${escapeHtml(flowStatusForPrint(flow))}</td>
        </tr>`
      )
      .join('');
    html += `
      <div class="section-title">Tráfico Wi‑Fi (iPerf3)</div>
      <table class="params params-dense anexo-flows"><thead><tr><th>Caso</th><th>Tipo</th><th>Ruta</th><th>Lectura (Mbps)</th><th>Estado</th></tr></thead><tbody>${body}</tbody></table>`;
  }

  if (ports.length > 0) {
    const body = ports
      .map((port) => {
        const link = isPlainObject(port.link) ? port.link : {};
        return `<tr>
          <td>${escapeHtml(str(port.logical_name))}</td>
          <td>${escapeHtml(str(port.verdict))}</td>
          <td>${escapeHtml(str(link.speed_mbps))} Mbps</td>
          <td class="rf-num">${port.rx_mbps != null ? Number(port.rx_mbps).toFixed(2) : '—'}</td>
          <td>${escapeHtml(str(port.physical_verdict))}</td>
        </tr>`;
      })
      .join('');
    html += `
      <div class="section-title">Puertos Ethernet (LAN)</div>
      <table class="params params-dense"><thead><tr><th>Puerto</th><th>Veredicto</th><th>Enlace</th><th>RX Mbps</th><th>Físico</th></tr></thead><tbody>${body}</tbody></table>`;
  }

  return html;
}