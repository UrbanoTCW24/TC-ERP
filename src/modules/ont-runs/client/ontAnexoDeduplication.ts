import type { PhysicalRow, SheetRow } from './ontAnexoTypes';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function str(value: unknown): string {
  if (value == null) return '';
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

export function reportHasEthernetPorts(report: Record<string, unknown>): boolean {
  return Array.isArray(report.ports) && report.ports.some(isPlainObject);
}

export function isWifiFlow(flow: Record<string, unknown>): boolean {
  const kind = str(flow.kind).toLowerCase();
  const caseId = str(flow.case_id).toLowerCase();
  const route = `${str(flow.source)} ${str(flow.destination)}`.toLowerCase();
  return (
    kind === 'wifi' ||
    /wifi|wlan/.test(caseId) ||
    /wifi|wlan|2\.4|5\.0|5ghz/.test(route)
  );
}

export function flowMbps(flow: Record<string, unknown>): number | null {
  if (flow.mbps_avg == null) return null;
  const n = Number(flow.mbps_avg);
  return Number.isNaN(n) ? null : n;
}

/**
 * iPerf en anexo ONT: sin filas QOS vacías; sin SIM cruzadas si ya hay tabla de puertos
 * (mismos Mbps que RX LAN en certificación de puertos / física).
 */
export function filterOntAnexoFlows(
  flows: unknown[],
  options: { hasPortsTable: boolean }
): Record<string, unknown>[] {
  if (!Array.isArray(flows)) return [];
  return flows.filter(isPlainObject).filter((flow) => {
    const mbps = flowMbps(flow);
    if (isWifiFlow(flow)) return mbps != null;

    if (mbps == null) return false;

    const kind = str(flow.kind).toLowerCase();
    const caseId = str(flow.case_id).toLowerCase();

    if (options.hasPortsTable) {
      if (kind === 'simultaneous' || caseId.startsWith('sim-')) return false;
      if (kind === 'qos' && /^qos-/.test(caseId)) return false;
    }

    return true;
  });
}

/** En hoja 1, LAN 1–4 en QOS duplican puertos del anexo. */
export function filterOntMainParamRows(
  rows: SheetRow[],
  report: Record<string, unknown>
): SheetRow[] {
  if (!reportHasEthernetPorts(report)) return rows;
  return rows.filter((r) => {
    if (r.section !== 'QOS') return true;
    const name = r.name.toLowerCase();
    return !/^lan\s*\d/.test(name);
  });
}

function sheetHasOpticalChart(sheet: Record<string, unknown>, report: Record<string, unknown>): boolean {
  return Boolean(str(sheet.optical_chart) || str(report.optical_chart));
}

/**
 * Hoja 1 ONT: solo identidad + Wi‑Fi (SSID/clave) + QOS resumen.
 * Óptica y lecturas Wi‑Fi/LAN van en hoja 2 para caber en 2 páginas carta.
 */
export function filterOntPage1Params(
  rows: SheetRow[],
  report: Record<string, unknown>,
  sheet: Record<string, unknown>
): SheetRow[] {
  let out = filterOntMainParamRows(rows, report);
  const twoPageAnexo = sheetHasOpticalChart(sheet, report) || reportHasEthernetPorts(report);

  if (twoPageAnexo && sheetHasOpticalChart(sheet, report)) {
    out = out.filter((r) => r.section !== 'ÓPTICA GPON');
  }

  if (twoPageAnexo && reportHasEthernetPorts(report)) {
    out = out.filter((r) => !(r.section === 'WI-FI' && /^lectura/i.test(r.name)));
  }

  return out;
}

/** physical_rows generados desde ports coinciden con la tabla de puertos del anexo. */
export function shouldRenderOntPhysicalTable(
  physicalRows: PhysicalRow[],
  report: Record<string, unknown>
): boolean {
  if (physicalRows.length === 0) return false;
  if (!reportHasEthernetPorts(report)) return true;
  const onlyLan = physicalRows.every((r) => /^lan\s*\d/i.test(r.name));
  return !onlyLan;
}