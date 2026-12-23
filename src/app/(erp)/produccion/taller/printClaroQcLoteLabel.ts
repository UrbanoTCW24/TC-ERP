/**
 * Etiqueta de Lote Claro (TSC) — Control de Calidad.
 * Referencia física: CM MAC | ST-CLARO-RP/RC + código de barras con serie SAP.
 */

import { isSapValidatedSeriesStatus, orderSeriesForSapDisplay } from '@/app/(erp)/bodega/inventario/_components/inventorySeriesOrder';
import {
  resolveWorkshopTreatment,
  type WorkshopTreatment,
} from '@/modules/workshop/domain/workshopTreatment';
import { claroLogoPrintHtml } from '@/lib/brand/claroLogoPrintHtml';
import { tcClaroLoteHeaderPrintHtml } from '@/lib/brand/tcClaroLoteHeaderPrintHtml';

export type ClaroQcLoteLabelInput = {
  sn?: string;
  all_sns?: string[];
  series_sap_by_sn?: Record<string, string | null>;
  passed_repair?: boolean;
  passed_reacond?: boolean;
  current_repairs?: string[];
  pending_repair_ids?: string[];
  current_reacondicionado?: string[];
  reparacionLabel?: string;
  reacondicionadoLabel?: string;
};

type PrintCallbacks = {
  onEmpty?: () => void;
  onMissingTreatment?: () => void;
  onMissingSapSerial?: () => void;
  onBarcodeError?: () => void;
};

const escapeHtml = (s: string) =>
  String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

function normalizeMac(raw: string): string {
  return raw.replace(/[:\-\s]/g, '').toUpperCase();
}

/** MAC de etiqueta: con separadores o 12 dígitos (evita confundir series SAP hex como C42795C22710). */
function isCableMacToken(raw: string): boolean {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return false;
  if (/[:\-]/.test(trimmed)) {
    const hex = normalizeMac(trimmed);
    return /^[0-9A-Fa-f]{12}$/.test(hex);
  }
  return /^[0-9]{12}$/.test(trimmed.replace(/\s+/g, ''));
}

function hasQueueRepairLabel(label: string | undefined): boolean {
  const text = String(label || '').trim();
  if (!text || text === '—') return false;
  return !/^sin reparación registrada$/i.test(text);
}

function hasQueueReacondLabel(label: string | undefined): boolean {
  const text = String(label || '').trim();
  if (!text || text === '—') return false;
  return !/^sin reacondicionado registrado$/i.test(text);
}

export function resolveClaroLoteTreatment(input: {
  passed_repair?: boolean;
  passed_reacond?: boolean;
  /** Reparaciones ya guardadas en la OS (IDs catálogo). */
  current_repairs?: string[];
  /** Selección pendiente en el drawer (p. ej. QC editable). */
  pending_repair_ids?: string[];
  current_reacondicionado?: string[];
  reparacionLabel?: string;
  reacondicionadoLabel?: string;
}): WorkshopTreatment | null {
  const hasAddedRepair =
    Boolean(input.passed_repair) ||
    (Array.isArray(input.current_repairs) && input.current_repairs.length > 0) ||
    (Array.isArray(input.pending_repair_ids) && input.pending_repair_ids.length > 0) ||
    hasQueueRepairLabel(input.reparacionLabel);
  const passedReacond =
    Boolean(input.passed_reacond) ||
    (Array.isArray(input.current_reacondicionado) && input.current_reacondicionado.length > 0) ||
    hasQueueReacondLabel(input.reacondicionadoLabel);
  return resolveWorkshopTreatment({
    hasAddedRepair,
    passedReacondicionado: passedReacond,
  });
}

export type ClaroQcLoteQueueRow = Pick<
  ClaroQcLoteLabelInput,
  | 'sn'
  | 'all_sns'
  | 'series_sap_by_sn'
  | 'passed_repair'
  | 'passed_reacond'
  | 'current_repairs'
  | 'current_reacondicionado'
> & {
  reparacionLabel?: string;
  reacondicionadoLabel?: string;
  id?: string;
};

export function claroQcLoteInputFromQueueRow(row: ClaroQcLoteQueueRow): ClaroQcLoteLabelInput {
  return {
    sn: String(row.sn || ''),
    all_sns: Array.isArray(row.all_sns) ? row.all_sns.map((s) => String(s || '')) : [],
    series_sap_by_sn: row.series_sap_by_sn,
    passed_repair: Boolean(row.passed_repair),
    passed_reacond: Boolean(row.passed_reacond),
    current_repairs: row.current_repairs,
    current_reacondicionado: row.current_reacondicionado,
    reparacionLabel: row.reparacionLabel,
    reacondicionadoLabel: row.reacondicionadoLabel,
  };
}

export function canPrintClaroQcLoteFromQueueRow(row: ClaroQcLoteQueueRow): boolean {
  const input = claroQcLoteInputFromQueueRow(row);
  const treatment = resolveClaroLoteTreatment(input);
  const serial = resolveSapBarcodeSerial(input);
  return Boolean(treatment && serial);
}

export function explainClaroLotePrintBlock(input: {
  treatment: WorkshopTreatment | null;
  serial: string;
}): string | null {
  if (!input.serial) {
    return 'Falta serie para el código de barras. Verifique S1–S4 o integración SAP.';
  }
  if (!input.treatment) {
    return 'Registre al menos una reparación en «Reparaciones aplicadas» o confirme que el equipo pasó por Reacondicionado (lote ST-CLARO-RP / ST-CLARO-RC).';
  }
  return null;
}

export function formatClaroLoteStamp(treatment: WorkshopTreatment | null): string {
  if (treatment === 'RP') return 'ST-CLARO-RP';
  if (treatment === 'RC') return 'ST-CLARO-RC';
  return '';
}

export function resolveCmMacForClaroLabel(allSns: string[]): string {
  const macs = [...allSns]
    .map((s) => String(s || '').trim())
    .filter(isCableMacToken)
    .map(normalizeMac)
    .sort((a, b) => a.localeCompare(b));
  return macs[0] || '';
}

/** Serie para CODE128: prioriza slot Validado SAP; si no, primer serial no-MAC. */
export function resolveSapBarcodeSerial(input: ClaroQcLoteLabelInput): string {
  const sns = [...(input.all_sns || [])]
    .map((s) => String(s || '').trim().toUpperCase())
    .filter(Boolean);
  const fallback = String(input.sn || '').trim().toUpperCase();
  if (sns.length === 0 && fallback) sns.push(fallback);

  const sapMap = input.series_sap_by_sn ?? {};
  const ordered = orderSeriesForSapDisplay(
    sns.map((sn) => ({
      serial_number: sn,
      sap_status: sapMap[sn] ?? null,
      created_at: null,
    })),
    fallback,
  );

  const validatedSap = ordered
    .map((r) => String(r.serial_number || '').trim().toUpperCase())
    .filter((sn) => sn && isSapValidatedSeriesStatus(sapMap[sn]));
  if (validatedSap.length > 0) return validatedSap[0];

  const nonCableMac = ordered
    .map((r) => String(r.serial_number || '').trim().toUpperCase())
    .filter((sn) => sn && !isCableMacToken(sn));
  return nonCableMac[0] || ordered[0]?.serial_number?.toString().trim().toUpperCase() || fallback;
}

/** Etiqueta bajo el valor impreso en barcode: CM si es MAC de cable; SN si es serie GPON/SAP. */
export function resolveClaroBarcodeKind(barcodeSerial: string, cmMac: string): 'CM' | 'SN' {
  const bar = normalizeMac(barcodeSerial);
  const cm = normalizeMac(cmMac);
  if (cm && bar === cm) return 'CM';
  if (isCableMacToken(barcodeSerial)) return 'CM';
  return 'SN';
}

export function formatClaroLoteValueLine(kind: 'CM' | 'SN', value: string): string {
  const prefix = kind === 'CM' ? 'CM' : 'SERIE';
  return `${prefix}: ${value}`;
}

/** ~62×38 mm — formato habitual TSC / térmica. */
const LABEL_CSS = `
  @page { size: 62mm 38mm; margin: 0; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: 62mm;
    height: 38mm;
    background: #fff;
    color: #000;
    font-family: Arial, Helvetica, sans-serif;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .label {
    width: 62mm;
    height: 38mm;
    padding: 1.8mm 2.5mm 1.6mm;
    display: flex;
    flex-direction: column;
    justify-content: flex-start;
    gap: 0.5mm;
  }
  .brand-row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 2mm;
    flex-shrink: 0;
  }
  .logo-claro-wrap { height: 9mm; width: 9mm; flex-shrink: 0; }
  .logo-claro { height: 9mm; width: 9mm; display: block; object-fit: contain; }
  .tc-block {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    justify-content: center;
    gap: 0.4mm;
    flex-shrink: 0;
    max-width: 22mm;
  }
  .logo-tc {
    height: 4.8mm;
    width: auto;
    max-width: 11mm;
    display: block;
  }
  .lote-stamp {
    font-size: 7px;
    font-weight: 900;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    text-align: center;
    line-height: 1;
    white-space: nowrap;
  }
  .cm-mac-line {
    font-size: 6.5px;
    font-weight: 800;
    text-transform: uppercase;
    letter-spacing: 0.03em;
    text-align: center;
    line-height: 1.1;
    margin: 0;
  }
  .bc-area {
    flex: 0 0 auto;
    display: flex;
    flex-direction: column;
    align-items: stretch;
    justify-content: flex-start;
    gap: 0.5mm;
    margin-top: 0.2mm;
  }
  .bc {
    width: 100%;
    max-width: 56mm;
    height: 12mm;
    margin: 0 auto;
    display: block;
  }
  .bc-text {
    font-size: 11px;
    font-weight: 900;
    letter-spacing: 0.03em;
    text-align: center;
    line-height: 1.15;
    text-transform: uppercase;
  }
`;

async function runPrintDocument(title: string, bodyHtml: string, onBarcodeError?: () => void) {
  const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(title)}</title>
  <style>${LABEL_CSS}</style>
</head>
<body>
${bodyHtml}
</body>
</html>`;

  const iframeId = 'tc-erp-claro-lote-print-frame';
  let iframe = document.getElementById(iframeId) as HTMLIFrameElement | null;
  if (iframe) iframe.remove();

  iframe = document.createElement('iframe');
  iframe.id = iframeId;
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.cssText =
    'position:fixed;right:0;bottom:0;width:0;height:0;border:0;opacity:0;pointer-events:none';
  document.body.appendChild(iframe);

  const doc = iframe.contentDocument || iframe.contentWindow?.document;
  if (!doc) {
    onBarcodeError?.();
    return;
  }

  doc.open();
  doc.write(html);
  doc.close();

  const win = iframe.contentWindow;
  if (!win) return;

  await new Promise((r) => setTimeout(r, 220));
  win.focus();
  win.print();

  setTimeout(() => iframe?.remove(), 60_000);
}

export async function printClaroQcLoteLabel(
  input: ClaroQcLoteLabelInput,
  callbacks?: PrintCallbacks,
): Promise<void> {
  const { onEmpty, onMissingTreatment, onMissingSapSerial, onBarcodeError } = callbacks || {};

  const treatment = resolveClaroLoteTreatment(input);
  const stamp = formatClaroLoteStamp(treatment);
  if (!stamp) {
    onMissingTreatment?.();
    return;
  }

  const sns = (input.all_sns || []).map((s) => String(s || '').trim()).filter(Boolean);
  const cmMac = resolveCmMacForClaroLabel(sns);
  const barcodeSerial = resolveSapBarcodeSerial(input).replace(/\s+/g, '');

  if (!barcodeSerial) {
    onEmpty?.();
    return;
  }

  const sapMap = input.series_sap_by_sn ?? {};
  if (!isSapValidatedSeriesStatus(sapMap[barcodeSerial])) {
    onMissingSapSerial?.();
  }

  let JsBarcode: { default: (el: SVGElement, value: string, opts: Record<string, unknown>) => void };
  try {
    JsBarcode = await import('jsbarcode');
  } catch {
    onBarcodeError?.();
    return;
  }

  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  try {
    JsBarcode.default(svg, barcodeSerial, {
      format: 'CODE128',
      displayValue: false,
      margin: 0,
      width: 1.5,
      height: 38,
      background: '#ffffff',
      lineColor: '#000000',
    });
  } catch {
    onBarcodeError?.();
    return;
  }
  svg.setAttribute('class', 'bc');
  svg.removeAttribute('width');
  svg.removeAttribute('height');

  const barcodeKind = resolveClaroBarcodeKind(barcodeSerial, cmMac);
  const valueLine = formatClaroLoteValueLine(barcodeKind, barcodeSerial);
  const maskId = `tc-claro-lote-${Date.now()}`;
  const cmMacLine =
    cmMac && barcodeKind === 'SN'
      ? `<div class="cm-mac-line">CM MAC ${escapeHtml(cmMac)}</div>`
      : '';

  const body = `
  <div class="label">
    <div class="brand-row">
      ${claroLogoPrintHtml(`claro-sphere-${maskId}`)}
      ${tcClaroLoteHeaderPrintHtml(stamp, maskId)}
    </div>
    ${cmMacLine}
    <div class="bc-area">
      ${svg.outerHTML}
      <div class="bc-text">${escapeHtml(valueLine)}</div>
    </div>
  </div>`;

  await preloadClaroLogoForPrint();
  await runPrintDocument(`Claro ${stamp} ${barcodeSerial}`, body, onBarcodeError);
}

const CLARO_LOGO_PRINT_SRC = '/brand/claro-logo-circle.png';

function preloadClaroLogoForPrint(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve();
    img.onerror = () => resolve();
    img.src = CLARO_LOGO_PRINT_SRC;
  });
}