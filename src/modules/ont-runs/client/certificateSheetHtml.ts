import type { OntRun } from '../domain/types';
import { tcTechcorpLogoPrintHtml } from '@/lib/brand/tcTechcorpLogoPrintHtml';
import { renderOntCertificateAnexoFromReport } from './certificateAnexoHtml';
import {
  filterEmtaSheetRowsForPrint,
  normalizeEmtaParamRowsForPrint,
} from '../domain/enrichCertificateSheetForPrint';
import { filterEmtaPage1Params } from '../domain/emtaCertificateDeduplication';
import {
  filterOntPage1Params,
  shouldRenderOntPhysicalTable,
} from './ontAnexoDeduplication';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

type SheetRow = {
  section: string;
  name: string;
  read: string;
  expected: string;
  state: string;
};

type PhysicalRow = {
  name: string;
  read: string;
  expected: string;
  state: string;
};

type RfChannelRow = {
  channel?: string;
  state?: string;
  modulation?: string;
  identity?: string;
  power?: string;
  snr?: string;
  correctable?: string;
  uncorrectable?: string;
};

type CertificateSheet = Record<string, unknown>;

type SheetProfile = 'emta' | 'ont';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function str(value: unknown): string {
  if (value == null) return '';
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

function resolveSheetProfile(run: OntRun, sheet: CertificateSheet): SheetProfile {
  if (sheet.emta === true) return 'emta';
  if (sheet.ont === true) return 'ont';
  const kind = (run.kind || str(sheet.dut_profile)).toLowerCase();
  if (kind.includes('emta') || kind.includes('docsis')) return 'emta';
  if (kind.includes('ont') || kind.includes('gpon')) return 'ont';
  const deviceType = (run.deviceType || '').toLowerCase();
  if (deviceType.includes('ont') || deviceType.includes('gpon') || /^hg|^eg|^f670/i.test(run.model || '')) {
    return 'ont';
  }
  if (Array.isArray(sheet.cpe_rows) && sheet.cpe_rows.length > 0) return 'ont';
  return 'emta';
}

function parseRows(raw: unknown): SheetRow[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(isPlainObject)
    .map((r) => ({
      section: str(r.section),
      name: str(r.name),
      read: str(r.read) || '—',
      expected: str(r.expected) || '—',
      state: str(r.state) || '—',
    }))
    .filter((r) => r.name);
}

function parsePhysicalRows(raw: unknown): PhysicalRow[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(isPlainObject)
    .map((r) => ({
      name: str(r.name),
      read: str(r.read) || '—',
      expected: str(r.expected) || '—',
      state: str(r.state) || '—',
    }))
    .filter((r) => r.name);
}

function parseRfRows(raw: unknown): RfChannelRow[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(isPlainObject) as RfChannelRow[];
}

function complyClass(state: string): string {
  const s = state.toLowerCase();
  if (s === 'sí' || s === 'si' || s === 'cumple' || s === 'pass' || s === 'permitido') return 'comply-yes';
  if (s === 'no' || s === 'fail' || s === 'reprobado') return 'comply-no';
  if (s === 'lectura') return 'comply-read';
  return 'comply-na';
}

function physicalClass(state: string): string {
  const s = state.toUpperCase();
  if (s === 'PASS') return 'result-pass';
  if (s === 'FAIL') return 'result-fail';
  if (s === 'NO_MEDIDO' || s === 'N/A') return 'result-na';
  return 'result-neutral';
}

function headlineClass(headline: string, approved: boolean): string {
  const h = headline.toUpperCase();
  if (approved || h.includes('APROB') || h.includes('CERTIFIC')) return 'headline-pass';
  if (h.includes('REPROB') || h.includes('NO CERT')) return 'headline-fail';
  return 'headline-neutral';
}

function computeTallyFromRows(rows: SheetRow[]): string {
  let yes = 0;
  let no = 0;
  let na = 0;
  for (const row of rows) {
    const c = complyClass(row.state);
    if (c === 'comply-yes') yes += 1;
    else if (c === 'comply-no') no += 1;
    else na += 1;
  }
  return `${yes} Sí · ${no} No · ${na} N/A · total ${rows.length}`;
}

/** Recalcula conteo desde filas mostradas; si hay No, lista el parámetro (no usar emta_tally del certificador). */
function formatParamTallyLabel(rows: SheetRow[]): string {
  if (rows.length === 0) return '';
  const line = computeTallyFromRows(rows);
  const failures = rows.filter((r) => complyClass(r.state) === 'comply-no');
  if (failures.length === 0) return line;
  const detail = failures
    .map((r) => (r.section ? `${r.section} · ${r.name}` : r.name))
    .slice(0, 3)
    .join(' | ');
  const suffix = failures.length > 3 ? ` | +${failures.length - 3} más` : '';
  return `${line} — No: ${detail}${suffix}`;
}

const SHEET_STYLES = `
  * { box-sizing: border-box; }
  @page { size: letter; margin: 0.35in 0.45in; }
  @page ont-sheet { size: letter; margin: 0.25in 0.38in; }
  body { margin: 0; font-family: Inter, Arial, sans-serif; color: #0f172a; font-size: 9px; line-height: 1.28; background: #fff; }
  .page { max-width: 100%; }
  .cert-main, .cert-anexo { padding: 0; max-width: 100%; }
  .cert-anexo { page-break-before: always; break-before: page; margin-top: 0; }
  .cert-main-emta {
    page: ont-sheet;
    page-break-after: always;
    break-after: page;
  }
  .cert-main-emta .masthead { margin-bottom: 4px; padding-bottom: 4px; }
  .cert-main-emta .result-block { margin: 2px 0 4px; }
  .cert-main-emta .section-title { margin: 4px 0 2px; }
  .cert-main-emta .lab-strip { margin-bottom: 4px; padding-bottom: 2px; }
  .cert-main-emta .brand-logo { height: 28px; }
  .cert-main-emta .headline { font-size: 17px; }
  .cert-main-emta .stamp { width: 44px; height: 44px; font-size: 12px; }
  .cert-main-emta table.params tbody td { padding: 1px 2px; font-size: 6.5px; line-height: 1.08; }
  .cert-main-emta table.params thead th { padding: 2px 2px; font-size: 6px; line-height: 1.08; }
  .cert-main-emta table.params tbody tr.section-row td { padding-top: 3px; padding-bottom: 1px; font-size: 6.5px; }
  .cert-main-emta .tally { margin-bottom: 2px; font-size: 6.5px; }
  .cert-anexo-emta {
    page: ont-sheet;
    page-break-before: auto;
    break-before: auto;
    margin-top: 0;
  }
  .cert-anexo-emta-channels { page-break-after: auto; break-after: auto; }
  .cert-main-emta + .cert-anexo-emta,
  .cert-main-ont + .cert-anexo-ont { page-break-before: auto; break-before: auto; }
  .cert-anexo-emta-spectrum {
    page: ont-sheet;
    page-break-before: always;
    break-before: page;
    display: block;
    min-height: 0;
  }
  .cert-anexo-emta-spectrum .anexo-body-rf { gap: 4px; }
  .cert-anexo-emta-spectrum .anexo-signatures {
    margin-top: 10px;
    padding-top: 8px;
    padding-bottom: 2px;
  }
  .cert-anexo-emta-spectrum .signature-pad { height: 0.38in; }
  .cert-anexo-emta-spectrum .chart-block {
    page-break-inside: auto;
    break-inside: auto;
    margin: 2px 0;
    padding: 2px 4px;
  }
  .cert-anexo-emta-unified .chart-block .rf-meter,
  .cert-anexo-emta-unified .chart-block svg,
  .cert-anexo-emta-unified .chart-block img,
  .cert-anexo-emta-spectrum .chart-block .rf-meter,
  .cert-anexo-emta-spectrum .chart-block svg,
  .cert-anexo-emta-spectrum .chart-block img {
    max-height: 1.65in !important;
    width: 100%;
    height: auto;
    object-fit: contain;
  }
  .cert-anexo-emta-channels table.rf-anexo {
    font-size: 5.5px;
  }
  .cert-anexo-emta-channels table.rf-anexo tbody td { padding: 1px 1px; line-height: 1.05; }
  .cert-anexo-emta-channels table.rf-anexo thead th { padding: 1px 1px; font-size: 5px; line-height: 1.05; }
  .cert-anexo-emta-channels .rf-band { margin: 3px 0 1px; font-size: 6px; padding-bottom: 1px; }
  .cert-anexo-emta-channels .section-title { margin: 4px 0 2px; }
  .cert-anexo-emta-channels .anexo-head { margin-bottom: 4px; }
  .cert-anexo-emta-spectrum table.params.emta-physical-dense tbody td { padding: 1px 3px; font-size: 6.5px; line-height: 1.1; }
  .cert-anexo-emta-spectrum table.params.emta-physical-dense thead th { padding: 2px 3px; font-size: 6px; }
  .cert-anexo-emta-spectrum .section-title { margin: 4px 0 2px; }
  .cert-anexo-emta-spectrum .doc-footer { margin-top: 4px; padding-top: 4px; font-size: 5.5px; }
  .cert-anexo-emta-spectrum .legend-note { font-size: 5px; line-height: 1.15; margin-top: 2px; }
  .cert-main-ont { page: ont-sheet; page-break-after: always; break-after: page; }
  .cert-anexo-ont {
    page: ont-sheet;
    display: flex;
    flex-direction: column;
    min-height: 10.2in;
  }
  .cert-anexo-ont .anexo-body {
    flex: 0 1 auto;
    display: flex;
    flex-direction: column;
    gap: 8px;
    min-height: 0;
  }
  .cert-anexo-ont .chart-block { margin: 0; padding: 6px 8px; page-break-inside: avoid; break-inside: avoid-page; overflow: visible; }
  .cert-anexo-ont .chart-block-optic {
    flex: 0 0 auto;
    min-height: 0;
    max-height: none;
    margin-bottom: 2px;
  }
  .cert-anexo-ont .chart-block-optic .optic {
    display: flex;
    flex-direction: column;
    gap: 10px;
    max-height: none !important;
    height: auto !important;
    overflow: visible !important;
    position: relative;
  }
  .cert-anexo-ont .chart-block-optic .optic .chips { margin-bottom: 4px; flex-shrink: 0; }
  .cert-anexo-ont .chart-block-optic .optic .rf-meter,
  .cert-anexo-ont .chart-block-optic .optic [class*="meter"] {
    position: relative !important;
    inset: auto !important;
    top: auto !important;
    left: auto !important;
    right: auto !important;
    bottom: auto !important;
    z-index: 0 !important;
    width: 100% !important;
    max-width: 100%;
    max-height: 2.85in !important;
    height: auto !important;
    margin: 4px 0 6px;
    display: block;
  }
  .cert-anexo-ont .chart-block-optic svg,
  .cert-anexo-ont .chart-block-optic img {
    max-height: 2.85in !important;
    width: 100%;
    height: auto;
    object-fit: contain;
  }
  .cert-anexo-ont .chart-block h3,
  .cert-anexo-ont .chart-block-optic .section-title,
  .cert-anexo-ont .chart-block-optic h3 {
    margin: 4px 0 6px;
    font-size: 8px;
    page-break-after: avoid;
  }
  .cert-anexo-ont .chip { padding: 4px 6px; min-width: 64px; }
  .cert-anexo-ont table.params.anexo-flows,
  .cert-anexo-ont table.anexo-combined { margin-bottom: 0; flex: 0 0 auto; }
  .cert-anexo-ont table.anexo-combined tbody td { padding: 5px 6px; font-size: 8.5px; line-height: 1.35; }
  .cert-anexo-ont .anexo-body > .section-title { margin-top: 2px; }
  .anexo-signatures {
    display: flex;
    justify-content: space-between;
    gap: 48px;
    margin-top: auto;
    padding: 14px 16px 6px;
    page-break-inside: avoid;
    break-inside: avoid-page;
  }
  .signature-slot { flex: 1; min-width: 0; max-width: 48%; }
  .signature-pad {
    height: 0.5in;
    border-bottom: 1px solid #334155;
    margin-bottom: 5px;
  }
  .signature-label {
    margin: 0;
    font-size: 7.5px;
    font-weight: 800;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    color: #475569;
    text-align: center;
  }
  .cert-anexo-ont .doc-footer { margin-top: 6px; padding-top: 8px; flex-shrink: 0; }
  .cert-main-ont table.params { margin-bottom: 2px; }
  .comply-read { color: #1d4ed8; font-weight: 800; }
  .lab-strip { display: flex; justify-content: space-between; align-items: center; font-size: 7px; color: #64748b; padding-bottom: 4px; margin-bottom: 6px; border-bottom: 1px solid #e2e8f0; }
  .lab-strip .lab-url { color: #94a3b8; max-width: 48%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .masthead { display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; padding-bottom: 6px; border-bottom: 1px solid #e2e8f0; margin-bottom: 8px; page-break-inside: avoid; break-inside: avoid-page; }
  .brand-block { flex: 1; min-width: 0; }
  .brand-bar { display: flex; align-items: center; gap: 8px; margin-bottom: 2px; }
  .brand-logo { height: 34px; width: auto; flex-shrink: 0; display: block; }
  .brand-name { font-size: 18px; font-weight: 900; letter-spacing: 0.02em; color: #2e3165; text-transform: uppercase; line-height: 1; }
  .brand-subtitle { margin: 0; font-size: 7.5px; font-weight: 800; letter-spacing: 0.04em; text-transform: uppercase; color: #334155; max-width: 480px; line-height: 1.25; }
  .brand-web { margin: 2px 0 0; font-size: 8px; font-weight: 700; color: #2563eb; }
  .meta-block { text-align: right; min-width: 140px; }
  .meta-block .line { margin: 0 0 2px; font-size: 8.5px; }
  .meta-block .line strong { font-weight: 900; }
  .meta-block .date { margin-top: 4px; font-size: 8.5px; font-weight: 700; color: #475569; text-transform: capitalize; }
  .anexo-head { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; margin-bottom: 6px; width: 100%; }
  .anexo-head h1 { margin: 0; font-size: 12px; font-weight: 900; color: #1e3a8a; letter-spacing: 0; white-space: nowrap; }
  .anexo-head p { margin: 0; font-size: 8px; font-weight: 800; color: #334155; }
  .result-block { display: flex; justify-content: space-between; align-items: center; gap: 10px; margin: 4px 0 8px; page-break-inside: avoid; break-inside: avoid-page; }
  .result-block h2 { margin: 0 0 3px; font-size: 8px; font-weight: 900; letter-spacing: 0.06em; text-transform: uppercase; }
  .headline { font-size: 20px; font-weight: 900; letter-spacing: -0.02em; line-height: 1.05; }
  .headline-pass { color: #16a34a; }
  .headline-fail { color: #dc2626; }
  .headline-neutral { color: #475569; }
  .summary-line { margin-top: 4px; font-size: 7.5px; color: #64748b; font-weight: 600; max-width: 520px; line-height: 1.3; }
  .stamp { width: 52px; height: 52px; border-radius: 50%; border: 3px solid #16a34a; display: flex; align-items: center; justify-content: center; font-size: 14px; font-weight: 900; color: #16a34a; flex-shrink: 0; }
  .stamp.fail { border-color: #dc2626; color: #dc2626; }
  .section-title { margin: 8px 0 4px; font-size: 8px; font-weight: 900; letter-spacing: 0.05em; text-transform: uppercase; color: #0f172a; page-break-after: avoid; }
  .tally { margin-bottom: 4px; font-size: 7.5px; font-weight: 700; color: #64748b; }
  table.params { width: 100%; border-collapse: collapse; margin-bottom: 4px; page-break-inside: auto; }
  table.params thead { display: table-header-group; }
  table.params tbody tr { page-break-inside: auto; break-inside: auto; }
  table.params thead th { text-align: left; font-size: 7.5px; font-weight: 900; text-transform: uppercase; letter-spacing: 0.04em; color: #1e3a8a; padding: 4px 4px; border-bottom: 1px solid #cbd5e1; }
  table.params tbody td { padding: 3px 4px; border-bottom: 1px solid #e2e8f0; vertical-align: top; font-size: 8px; line-height: 1.2; }
  table.params tbody tr.section-row td { padding-top: 5px; padding-bottom: 2px; border-bottom: none; font-size: 7.5px; font-weight: 900; letter-spacing: 0.06em; text-transform: uppercase; color: #1e3a8a; }
  table.params.params-dense tbody td { padding: 2px 3px; font-size: 7px; }
  table.params.params-dense thead th { padding: 3px 3px; font-size: 7px; }
  table.params td.param { font-weight: 700; color: #334155; width: 32%; }
  table.params td.read { width: 28%; }
  table.params td.expected { color: #475569; width: 28%; }
  table.params td.comply { width: 12%; font-weight: 900; text-align: right; }
  .comply-yes { color: #16a34a; }
  .comply-no { color: #dc2626; }
  .comply-na { color: #64748b; }
  table.rf-anexo { width: 100%; border-collapse: collapse; margin: 4px 0 6px; font-size: 6.5px; table-layout: fixed; page-break-inside: auto; break-inside: auto; }
  table.rf-anexo.rf-dense { font-size: 6px; }
  table.rf-anexo.rf-dense tbody td { padding: 2px 2px; }
  table.rf-anexo thead { display: table-header-group; }
  table.rf-anexo thead th { text-align: left; font-size: 6px; font-weight: 900; text-transform: uppercase; letter-spacing: 0.02em; color: #1e3a8a; padding: 3px 2px; border-bottom: 1px solid #1e3a8a; vertical-align: bottom; line-height: 1.15; }
  table.rf-anexo tbody td { padding: 2px 2px; border-bottom: 1px solid #eef2f7; vertical-align: top; line-height: 1.15; word-wrap: break-word; }
  table.rf-anexo td.rf-num, table.rf-anexo th.rf-num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
  table.rf-anexo td.rf-chan { width: 6%; white-space: nowrap; }
  table.rf-anexo td.rf-freq { font-size: 6px; }
  .rf-band { margin: 6px 0 2px; font-size: 7px; font-weight: 900; text-transform: uppercase; letter-spacing: 0.05em; color: #1e3a8a; border-bottom: 1px solid #93c5fd; padding-bottom: 2px; page-break-after: avoid; }
  .rf-empty { margin: 4px 0 8px; padding: 6px 8px; border: 1px dashed #cbd5e1; border-radius: 6px; font-size: 8px; color: #64748b; line-height: 1.35; background: #f8fafc; }
  table.rf-anexo tbody tr.total-row td { font-weight: 900; border-top: 1px solid #cbd5e1; padding-top: 3px; }
  .result-pass { color: #16a34a; font-weight: 900; }
  .result-fail { color: #dc2626; font-weight: 900; }
  .result-na { color: #64748b; font-weight: 800; }
  .result-neutral { color: #475569; font-weight: 800; }
  .chart-block { margin: 6px 0 8px; page-break-inside: auto; border: 1px solid #e2e8f0; border-radius: 6px; padding: 6px; }
  .chart-block .optic { margin: 0; }
  .chart-block h3 { margin: 0 0 6px; font-size: 8px; font-weight: 900; letter-spacing: 0.05em; text-transform: uppercase; }
  .optic-top { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 6px; margin-bottom: 4px; }
  .optic-top .legend { margin: 0; font-size: 7px; color: #64748b; }
  .swatch { display: inline-block; width: 8px; height: 8px; border-radius: 2px; margin-right: 3px; vertical-align: middle; }
  .meter-ds { background: #38bdf8; }
  .meter-us { background: #4ade80; }
  .meter-bad { background: #fb7185; }
  .rx { background: #38bdf8; }
  .tx { background: #fbbf24; }
  .chips { display: flex; flex-wrap: wrap; gap: 4px; }
  .chip { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 4px 6px; min-width: 72px; }
  .chip small { display: block; font-size: 6px; font-weight: 800; text-transform: uppercase; color: #94a3b8; margin-bottom: 1px; }
  .chip b { font-size: 8px; font-weight: 900; }
  .optic-note { font-size: 7px; color: #64748b; margin: 4px 0 0; }
  .rf-meter, .chart-block svg, .chart-block img { max-width: 100%; height: auto; display: block; margin-top: 4px; max-height: 36vh; object-fit: contain; }
  .page-tag { margin-top: 6px; text-align: right; font-size: 7px; font-weight: 800; color: #94a3b8; text-transform: uppercase; }
  .doc-footer { margin-top: 8px; padding-top: 6px; border-top: 1px solid #e2e8f0; font-size: 6.5px; color: #94a3b8; line-height: 1.35; text-align: center; }
  .doc-footer .legend-note { margin-top: 4px; font-size: 6px; color: #cbd5e1; line-height: 1.3; }
  @media print {
    .cert-anexo-ont { page-break-before: always; break-before: page; }
    .cert-main-ont + .cert-anexo-ont { page-break-before: auto; break-before: auto; }
    .cert-anexo-emta.cert-anexo,
    .cert-anexo-emta-channels.cert-anexo {
      page-break-before: auto;
      break-before: auto;
    }
    .cert-anexo-emta-spectrum.cert-anexo {
      page-break-before: always;
      break-before: page;
    }
    .cert-main-emta + .cert-anexo-emta-channels {
      page-break-before: always;
      break-before: page;
    }
    .lab-strip .lab-url, .page-tag { display: none; }
    .stamp, .headline-pass, .comply-yes, table.rf-anexo thead th { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .cert-anexo-ont .chart-block-optic .optic [style*="position:absolute"],
    .cert-anexo-ont .chart-block-optic .optic [style*="position: absolute"] {
      position: relative !important;
    }
    .cert-anexo-ont .chart-block-optic .rf-meter,
    .cert-anexo-ont .chart-block-optic .optic {
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
  }
`;

function renderBrandBlock(subtitle: string, maskId: string): string {
  return `
    <div class="brand-block">
      ${tcTechcorpLogoPrintHtml(maskId)}
      <p class="brand-subtitle">${escapeHtml(subtitle)}</p>
      <p class="brand-web">www.techcorpca.com</p>
    </div>`;
}

const EMTA_PHYSICAL_LEGEND =
  'Leyenda: Verde · DS ≥ 16, RX −10 … 10 dBmV, US TX 30–61 dBmV · Ámbar · DS 5–15 o un solo canal US · Rojo · DS ≤ 4, TX < 30 dBmV o MER < 28 dB · FEC ausente = NO_MEDIDO';

function renderLabStrip(order: string): string {
  return `<div class="lab-strip"><span>${escapeHtml(order)} — TECHCORP LAB</span><span class="lab-url">http://127.0.0.1:8080/cert/${escapeHtml(order)}</span></div>`;
}

function renderParamsTable(rows: SheetRow[], tallyLabel: string, options?: { dense?: boolean }): string {
  if (rows.length === 0) return '';

  const denseClass = options?.dense || rows.length > 26 ? ' params-dense' : '';

  let lastSection = '';
  const body = rows
    .map((row) => {
      const sectionHeader =
        row.section && row.section !== lastSection
          ? (() => {
              lastSection = row.section;
              return `<tr class="section-row"><td colspan="4">${escapeHtml(row.section)}</td></tr>`;
            })()
          : '';
      return `${sectionHeader}<tr>
        <td class="param">${escapeHtml(row.name)}</td>
        <td class="read">${escapeHtml(row.read)}</td>
        <td class="expected">${escapeHtml(row.expected)}</td>
        <td class="comply ${complyClass(row.state)}">${escapeHtml(row.state)}</td>
      </tr>`;
    })
    .join('');

  return `
    <div class="section-title">Parámetros · leído vs esperado</div>
    <div class="tally">${escapeHtml(tallyLabel)}</div>
    <table class="params${denseClass}">
      <thead><tr><th>Parámetro</th><th>Leído</th><th>Esperado</th><th>Cumple</th></tr></thead>
      <tbody>${body}</tbody>
    </table>`;
}

const RF_TABLE_HEAD = `
  <colgroup>
    <col style="width:5%" />
    <col style="width:11%" />
    <col style="width:10%" />
    <col style="width:22%" />
    <col style="width:11%" />
    <col style="width:8%" />
    <col style="width:16%" />
    <col style="width:17%" />
  </colgroup>
  <thead><tr>
    <th>Canal</th><th>Estado</th><th>Modulación</th><th>ID / Frecuencia</th>
    <th class="rf-num">Potencia</th><th class="rf-num">SNR</th>
    <th class="rf-num">Corregibles</th><th class="rf-num">Incorregibles</th>
  </tr></thead>`;

function rfDataRows(rows: RfChannelRow[]): { html: string; sumCorr: number; sumUnc: number } {
  if (rows.length === 0) return { html: '', sumCorr: 0, sumUnc: 0 };
  let sumCorrect = 0;
  let sumUncorrect = 0;
  const html = rows
    .map((row) => {
      const corr = Number(String(row.correctable ?? '0').replace(/,/g, ''));
      const unc = Number(String(row.uncorrectable ?? '0').replace(/,/g, ''));
      if (!Number.isNaN(corr)) sumCorrect += corr;
      if (!Number.isNaN(unc)) sumUncorrect += unc;
      const snr = str(row.snr);
      const snrCell = snr === '—' || snr === '' ? '—' : snr;
      return `<tr>
        <td class="rf-chan">${escapeHtml(str(row.channel))}</td>
        <td>${escapeHtml(str(row.state))}</td>
        <td>${escapeHtml(str(row.modulation))}</td>
        <td class="rf-freq">${escapeHtml(str(row.identity))}</td>
        <td class="rf-num">${escapeHtml(str(row.power))}</td>
        <td class="rf-num">${escapeHtml(snrCell)}</td>
        <td class="rf-num">${escapeHtml(str(row.correctable))}</td>
        <td class="rf-num">${escapeHtml(str(row.uncorrectable))}</td>
      </tr>`;
    })
    .join('');
  return { html, sumCorr: sumCorrect, sumUnc: sumUncorrect };
}

function emtaRfDenseClass(dsRows: RfChannelRow[], usRows: RfChannelRow[]): string {
  return dsRows.length + usRows.length > 8 ? ' rf-dense' : '';
}

function renderEmtaRfDsBlock(dsRows: RfChannelRow[], rfDense: string): string {
  if (dsRows.length === 0) return '';
  const ds = rfDataRows(dsRows);
  const dsTotal = `<tr class="total-row"><td colspan="6"><strong>Total</strong></td><td class="rf-num"><strong>${ds.sumCorr.toLocaleString('es-GT')}</strong></td><td class="rf-num"><strong>${ds.sumUnc.toLocaleString('es-GT')}</strong></td></tr>`;
  return `
    <div class="rf-band">Downstream (DS)</div>
    <table class="rf-anexo${rfDense}">
      ${RF_TABLE_HEAD}
      <tbody>${ds.html}${dsTotal}</tbody>
    </table>`;
}

function renderEmtaRfUsBlock(usRows: RfChannelRow[], rfDense: string): string {
  if (usRows.length === 0) return '';
  const us = rfDataRows(usRows);
  return `
    <div class="rf-band">Upstream (US)</div>
    <table class="rf-anexo${rfDense}">
      ${RF_TABLE_HEAD}
      <tbody>${us.html}</tbody>
    </table>`;
}

function renderEmtaRfAnexoTable(dsRows: RfChannelRow[], usRows: RfChannelRow[]): string {
  if (dsRows.length === 0 && usRows.length === 0) return '';
  const rfDense = emtaRfDenseClass(dsRows, usRows);
  return `<div class="section-title">Detalle de canales RF</div>${renderEmtaRfDsBlock(dsRows, rfDense)}${renderEmtaRfUsBlock(usRows, rfDense)}`;
}

/** Hoja 2: solo DS (o solo US si no hay DS) para no desbordar a una 4.ª hoja. */
function renderEmtaRfAnexoPage2(dsRows: RfChannelRow[], usRows: RfChannelRow[]): string {
  if (dsRows.length === 0 && usRows.length === 0) {
    return renderEmtaRfAnexoSection(dsRows, usRows);
  }
  const rfDense = emtaRfDenseClass(dsRows, usRows);
  const body =
    dsRows.length > 0
      ? renderEmtaRfDsBlock(dsRows, rfDense)
      : renderEmtaRfUsBlock(usRows, rfDense);
  return `<div class="section-title">Detalle de canales RF</div>${body}`;
}

/** Hoja 3: US (si DS fue hoja 2) antes del espectro. */
function renderEmtaRfAnexoPage3Us(dsRows: RfChannelRow[], usRows: RfChannelRow[]): string {
  if (dsRows.length === 0 || usRows.length === 0) return '';
  const rfDense = emtaRfDenseClass(dsRows, usRows);
  return renderEmtaRfUsBlock(usRows, rfDense);
}

function renderEmtaRfAnexoSection(dsRows: RfChannelRow[], usRows: RfChannelRow[]): string {
  if (dsRows.length > 0 || usRows.length > 0) {
    return renderEmtaRfAnexoTable(dsRows, usRows);
  }
  return `
    <div class="section-title">Detalle de canales RF</div>
    <div class="rf-empty">
      Esta corrida no incluye filas <strong>ds_rows</strong> / <strong>us_rows</strong> en el certificador
      (DOCSIS no operacional, prueba incompleta o RF no capturado). El PDF no puede inventar canales DS/US.
      Para ver el anexo completo, abra una corrida con RF medido (por ejemplo <strong>TC-0016</strong>).
    </div>`;
}

function rfChartHasSpectrum(html: string): boolean {
  if (!html.trim()) return false;
  if (html.includes('rf-meter') || html.includes('<svg')) return true;
  if (/sin canales de rf|sin lectura de espectro/i.test(html)) return false;
  return html.length > 400;
}

function embedRfChartHtml(raw: unknown): string {
  const html = str(raw);
  if (!rfChartHasSpectrum(html)) return '';
  return `<div class="chart-block">${html}</div>`;
}

function emtaNeedsAnexoPage(
  dsRows: RfChannelRow[],
  usRows: RfChannelRow[],
  rfChartRaw: unknown,
  physicalRows: PhysicalRow[]
): boolean {
  if (dsRows.length > 0 || usRows.length > 0) return true;
  if (rfChartHasSpectrum(str(rfChartRaw))) return true;
  return physicalRows.length > 0;
}

function resolveRfChannelRows(
  sheet: CertificateSheet,
  report: Record<string, unknown> | undefined
): { dsRows: RfChannelRow[]; usRows: RfChannelRow[] } {
  let dsRows = parseRfRows(sheet.ds_rows);
  let usRows = parseRfRows(sheet.us_rows);
  const dut = report && isPlainObject(report.dut) ? report.dut : undefined;
  if (dsRows.length === 0 && dut) dsRows = parseRfRows(dut.ds_rows);
  if (usRows.length === 0 && dut) usRows = parseRfRows(dut.us_rows);
  return { dsRows, usRows };
}

function renderPhysicalTable(rows: PhysicalRow[], options?: { emtaCompact?: boolean }): string {
  if (rows.length === 0) return '';
  const tableClass = options?.emtaCompact ? 'params params-dense emta-physical-dense' : 'params';
  const body = rows
    .map(
      (row) => `<tr>
        <td class="param">${escapeHtml(row.name)}</td>
        <td class="read">${escapeHtml(row.read)}</td>
        <td class="expected">${escapeHtml(row.expected)}</td>
        <td class="comply ${physicalClass(row.state)}">${escapeHtml(row.state)}</td>
      </tr>`
    )
    .join('');
  return `
    <div class="section-title">Desglose de certificación física</div>
    <table class="${tableClass.trim()}">
      <thead><tr><th>Prueba</th><th>Leído</th><th>Criterio</th><th>Resultado</th></tr></thead>
      <tbody>${body}</tbody>
    </table>`;
}

function embedChartHtml(raw: unknown): string {
  const html = str(raw);
  if (!html) return '';
  const opticClass = /\boptic\b|NIVELES\s+ÓPTICOS|rf-meter/i.test(html) ? ' chart-block-optic' : '';
  return `<div class="chart-block${opticClass}">${html}</div>`;
}

function renderCertificateSignatureBlock(): string {
  return `
    <div class="anexo-signatures" aria-label="Firmas de revisión y aprobación">
      <div class="signature-slot">
        <div class="signature-pad"></div>
        <p class="signature-label">Revisado por</p>
      </div>
      <div class="signature-slot">
        <div class="signature-pad"></div>
        <p class="signature-label">Aprobado por</p>
      </div>
    </div>`;
}

function buildEmtaSummaryLine(sheet: CertificateSheet, pageCount: number): string {
  const measured = str(sheet.global_measured) || str(sheet.summary);
  const parts = [str(sheet.short_stamp), sheet.record_id ? `ID ${str(sheet.record_id)}` : '', measured].filter(Boolean);
  return `${parts.join(' · ')} · Hoja 1/${pageCount}`;
}

function renderEmtaCertificate(run: OntRun, sheet: CertificateSheet, report: Record<string, unknown>): string {
  const order = str(sheet.order) || run.runId;
  const serial = str(sheet.serial) || run.serial;
  const longDate = str(sheet.long_date);
  const headline = str(sheet.headline) || (sheet.approved ? 'APROBADO' : 'REPROBADO');
  const approved = sheet.approved === true;
  const stamp = str(sheet.stamp) || (approved ? 'OK!' : '—');
  const headlineCls = headlineClass(headline, approved);

  const sheetRecord = sheet as unknown as Record<string, unknown>;
  const paramRows = normalizeEmtaParamRowsForPrint(
    filterEmtaPage1Params(filterEmtaSheetRowsForPrint(parseRows(sheet.rows)), report, sheetRecord)
  );
  const tally = paramRows.length > 0 ? formatParamTallyLabel(paramRows) : str(sheet.emta_tally);

  const { dsRows, usRows } = resolveRfChannelRows(sheet, report);
  const physicalRowsAll = parsePhysicalRows(sheet.physical_rows);
  const physicalRows = shouldRenderOntPhysicalTable(physicalRowsAll, report)
    ? physicalRowsAll
    : [];
  const rfChart = embedRfChartHtml(sheet.rf_chart);

  const hasAnexo = emtaNeedsAnexoPage(dsRows, usRows, sheet.rf_chart, physicalRows);
  const pageCount = hasAnexo ? 3 : 1;
  const summaryLine = buildEmtaSummaryLine(sheet, pageCount);

  const page1 = `
    <div class="cert-main cert-main-emta">
      ${renderLabStrip(order)}
      <header class="masthead">
        ${renderBrandBlock('Reporte técnico de certificación CPE — EMTA / DOCSIS', 'tc-cert-emta-main')}
        <div class="meta-block">
          <p class="line"><strong>Orden:</strong> ${escapeHtml(order)}</p>
          <p class="line"><strong>SN:</strong> ${escapeHtml(serial)}</p>
          <p class="date">${escapeHtml(longDate)}</p>
        </div>
      </header>
      <section class="result-block">
        <div>
          <h2>Resultado de certificación</h2>
          <div class="headline ${headlineCls}">${escapeHtml(headline)}</div>
          <p class="summary-line">${escapeHtml(summaryLine)}</p>
        </div>
        <div class="stamp ${approved ? '' : 'fail'}">${escapeHtml(stamp)}</div>
      </section>
      ${renderParamsTable(paramRows, tally, { dense: true })}
      ${
        paramRows.length <= 3 && !hasAnexo
          ? `<p class="disclaimer" style="margin-top:12px;font-size:9px;color:#64748b;">Sync incompleto desde estación <strong>${escapeHtml(run.station || '—')}</strong>: faltan <code>certificate_sheet.rows</code> con criterios esperados y bloques RF (<code>ds_rows</code>/<code>us_rows</code>). El ERP no puede inventar canales DOCSIS — actualice el certificador al mismo build que LAB-002 y re-envíe la corrida.</p>`
          : ''
      }
      <div class="page-tag">Hoja 1/${pageCount}</div>
    </div>`;

  const page2 = hasAnexo
    ? `
    <div class="cert-anexo cert-anexo-emta cert-anexo-emta-channels">
      <div class="anexo-head">
        <h1>TECHCORP — Anexo RF</h1>
        <p>Orden: ${escapeHtml(order)} · Hoja 2/${pageCount} · Carta</p>
      </div>
      ${renderEmtaRfAnexoPage2(dsRows, usRows)}
      <footer class="doc-footer">
        TECHCORP · Hoja 2/${pageCount} · Carta · www.techcorpca.com
      </footer>
    </div>`
    : '';

  const page3 = hasAnexo
    ? `
    <div class="cert-anexo cert-anexo-emta cert-anexo-emta-spectrum">
      <div class="anexo-head">
        <h1>TECHCORP — Anexo RF</h1>
        <p>Orden: ${escapeHtml(order)} · Hoja 3/${pageCount} · Carta</p>
      </div>
      <div class="anexo-body-rf">
        ${renderEmtaRfAnexoPage3Us(dsRows, usRows)}
        ${rfChart}
        ${renderPhysicalTable(physicalRows, { emtaCompact: true })}
      </div>
      ${renderCertificateSignatureBlock()}
      <footer class="doc-footer">
        TECHCORP · Hoja 3/${pageCount} · Carta · www.techcorpca.com
        <div class="legend-note">${escapeHtml(EMTA_PHYSICAL_LEGEND)}</div>
      </footer>
    </div>`
    : '';

  return page1 + page2 + page3;
}

function ontCpeParamRows(sheet: CertificateSheet): SheetRow[] {
  const cpe = parseRows(sheet.cpe_rows);
  if (cpe.length > 0) return cpe;
  return parseRows(sheet.rows);
}

function renderOntCertificate(run: OntRun, sheet: CertificateSheet, report: Record<string, unknown>): string {
  const order = str(sheet.order) || run.runId;
  const serial = str(sheet.serial) || run.serial;
  const longDate = str(sheet.long_date);
  const headline = str(sheet.headline_cpe) || str(sheet.headline) || (sheet.approved ? 'CERTIFICADO' : 'NO CERTIFICADO');
  const approved = sheet.approved === true;
  const stamp = str(sheet.stamp) || (approved ? 'OK!' : '—');
  const headlineCls = headlineClass(headline, approved);

  const paramRowsRaw = ontCpeParamRows(sheet);
  const paramRows = filterOntPage1Params(paramRowsRaw, report, sheet);
  const tally = paramRows.length > 0 ? formatParamTallyLabel(paramRows) : str(sheet.tally);

  const physicalRows = parsePhysicalRows(sheet.physical_rows);
  const physicalForPrint = shouldRenderOntPhysicalTable(physicalRows, report) ? physicalRows : [];
  const opticalChart = embedChartHtml(sheet.optical_chart);
  const reportAnexo = renderOntCertificateAnexoFromReport(report);
  const hasAnexo = Boolean(opticalChart || physicalForPrint.length > 0 || reportAnexo.trim());

  const summaryParts = [str(sheet.short_stamp), str(sheet.summary)].filter(Boolean).join(' · ');

  const page1 = `
    <div class="cert-main cert-main-ont">
      ${renderLabStrip(order)}
      <header class="masthead">
        ${renderBrandBlock('Reporte técnico de certificación CPE — ONT / GPON', 'tc-cert-ont-main')}
        <div class="meta-block">
          <p class="line"><strong>Orden:</strong> ${escapeHtml(order)}</p>
          <p class="line"><strong>SN:</strong> ${escapeHtml(serial)}</p>
          <p class="date">${escapeHtml(longDate)}</p>
        </div>
      </header>
      <section class="result-block">
        <div>
          <h2>Resultado de certificación</h2>
          <div class="headline ${headlineCls}">${escapeHtml(headline)}</div>
          <p class="summary-line">${escapeHtml(summaryParts)}${summaryParts ? ' · ' : ''}Hoja 1/${hasAnexo ? '2' : '1'}</p>
        </div>
        <div class="stamp ${approved ? '' : 'fail'}">${escapeHtml(stamp)}</div>
      </section>
      ${renderParamsTable(paramRows, tally, { dense: true })}
      <div class="page-tag">Hoja 1/${hasAnexo ? '2' : '1'}</div>
    </div>`;

  const page2 = hasAnexo
    ? `
    <div class="cert-anexo cert-anexo-ont">
      <div class="anexo-head">
        <h1>TECHCORP — Anexo óptico</h1>
        <p>Orden: ${escapeHtml(order)} · Hoja 2/2 · Carta</p>
      </div>
      <div class="anexo-body">
        ${opticalChart}
        ${reportAnexo}
        ${renderPhysicalTable(physicalForPrint)}
      </div>
      ${renderCertificateSignatureBlock()}
      <footer class="doc-footer">
        TECHCORP · Hoja 2/2 · Carta · www.techcorpca.com
      </footer>
    </div>`
    : '';

  return page1 + page2;
}

/** HTML alineado al certificado del lab (EMTA ≠ ONT) cuando existe certificate_sheet. */
export function renderCertificateSheetHtml(run: OntRun): string {
  const report = run.reportJson;
  if (!report || !isPlainObject(report)) return '';
  const sheet = report.certificate_sheet;
  if (!sheet || !isPlainObject(sheet)) return '';

  const profile = resolveSheetProfile(run, sheet);
  const ontRows = ontCpeParamRows(sheet);
  const hasContent =
    (profile === 'emta' && Array.isArray(sheet.rows) && sheet.rows.length > 0) ||
    (profile === 'ont' && ontRows.length > 0) ||
    (Array.isArray(sheet.physical_rows) && sheet.physical_rows.length > 0) ||
    str(sheet.rf_chart) ||
    str(sheet.optical_chart) ||
    (Array.isArray(sheet.ds_rows) && sheet.ds_rows.length > 0);

  if (!hasContent) return '';

  const body =
    profile === 'ont'
      ? renderOntCertificate(run, sheet, report)
      : renderEmtaCertificate(run, sheet, report);

  return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"/>
    <title>${escapeHtml(str(sheet.order) || run.runId)} — TECHCORP LAB</title>
    <style>${SHEET_STYLES}</style></head><body><div class="page">${body}</div></body></html>`;
}
