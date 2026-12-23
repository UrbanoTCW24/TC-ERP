'use client';

import { notify } from '@/components/ui';
import type { OntRun } from '../domain/types';
import { renderCertifierReportHtml, escapeHtml } from './certifierReportHtml';
import { fetchOntRunByRunId } from './ontRunsApi';

function display(value: string): string {
  const v = value.trim();
  return v || '—';
}

function formatRecordedAt(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('es-GT', { dateStyle: 'medium', timeStyle: 'medium' });
}

/** Dispara el diálogo Guardar como PDF tras cargar el HTML en la ventana de impresión. */
export function withAutoPrintScript(html: string): string {
  if (/\bwindow\.print\s*\(/.test(html)) return html;
  const script = `<script>window.addEventListener('load',function(){setTimeout(function(){try{window.focus();window.print();}catch(_e){}},300);});</script>`;
  if (html.includes('</body>')) return html.replace('</body>', `${script}</body>`);
  return `${html}${script}`;
}

/**
 * Renderiza el certificado en un iframe oculto e invoca print() sobre ese documento.
 * Evita window.open('') (pestaña vacía en Cursor / webviews) y no depende de pop-ups.
 */
export function openCertificateHtmlInPrintFrame(html: string): boolean {
  if (typeof document === 'undefined') return false;

  const iframe = document.createElement('iframe');
  iframe.setAttribute('title', 'Certificado TC-ERP');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.cssText =
    'position:fixed;right:0;bottom:0;width:0;height:0;border:0;opacity:0;pointer-events:none;';
  document.body.appendChild(iframe);

  const win = iframe.contentWindow;
  if (!win) {
    iframe.remove();
    return false;
  }

  const scheduleCleanup = () => {
    window.setTimeout(() => {
      try {
        iframe.remove();
      } catch {
        /* already removed */
      }
    }, 180_000);
  };

  const triggerPrint = () => {
    window.setTimeout(() => {
      try {
        win.focus();
        win.print();
      } catch {
        notify.error('No se pudo abrir el diálogo de impresión');
      } finally {
        scheduleCleanup();
      }
    }, 450);
  };

  try {
    const doc = win.document;
    doc.open();
    doc.write(html);
    doc.close();
    if (doc.readyState === 'complete') triggerPrint();
    else win.addEventListener('load', triggerPrint, { once: true });
  } catch {
    iframe.remove();
    return false;
  }

  return true;
}

function renderLegacyFlatReport(run: OntRun): string {
  const verdict = run.verdict.toUpperCase();
  const verdictColor = verdict === 'PASS' ? '#059669' : verdict === 'FAIL' ? '#dc2626' : '#64748b';

  const throughputRows =
    run.throughput.length === 0
      ? `<tr><td colspan="5" style="padding:12px;text-align:center;color:#64748b;">Sin pruebas de throughput</td></tr>`
      : run.throughput
          .map(
            (row) => `<tr>
      <td style="padding:8px;border:1px solid #e2e8f0;">${escapeHtml(row.kind || '—')}</td>
      <td style="padding:8px;border:1px solid #e2e8f0;">${escapeHtml(row.source || '—')}</td>
      <td style="padding:8px;border:1px solid #e2e8f0;">${escapeHtml(row.destination || '—')}</td>
      <td style="padding:8px;border:1px solid #e2e8f0;text-align:right;font-family:monospace;">${row.mbps != null ? row.mbps.toFixed(2) : '—'}</td>
      <td style="padding:8px;border:1px solid #e2e8f0;text-align:center;font-weight:700;">${escapeHtml(row.verdict || '—')}</td>
    </tr>`
          )
          .join('');

  const field = (label: string, value: string) =>
    `<div style="background:#f8fafc;padding:10px;border-radius:8px;border:1px solid #e2e8f0;"><span style="font-size:9px;font-weight:900;color:#94a3b8;text-transform:uppercase;display:block;">${escapeHtml(label)}</span><span style="font-size:12px;font-weight:700;">${escapeHtml(display(value))}</span></div>`;

  return `<!DOCTYPE html><html><head><title>Informe ${escapeHtml(run.runId)}</title></head><body style="font-family:Inter,sans-serif;padding:32px;">
    <h1>Informe ont_runs (columnas planas)</h1>
    <p style="color:${verdictColor};font-weight:900;">${escapeHtml(verdict)} · ${escapeHtml(run.runId)}</p>
    <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin:16px 0;">
      ${field('Serie', run.serial)}${field('MAC', run.mac)}${field('Modelo', run.model)}
      ${field('TX óptico', run.txOpticalPower)}${field('RX óptico', run.rxOpticalPower)}${field('Temp', run.workingTemperature)}
    </div>
    <table style="width:100%;border-collapse:collapse;font-size:11px;"><thead><tr style="background:#181c3a;color:#fff;"><th>Tipo</th><th>Origen</th><th>Destino</th><th>Mbps</th><th>Veredicto</th></tr></thead><tbody>${throughputRows}</tbody></table>
    <p style="font-size:9px;color:#94a3b8;margin-top:24px;">Sin report_json — ${escapeHtml(formatRecordedAt(run.recordedAt))}</p>
  </body></html>`;
}

export type PrintOntRunReportOptions = {
  /** Sin toast de éxito (lotes). */
  quiet?: boolean;
};

/** Imprime / guarda PDF (diálogo del navegador → Guardar como PDF). */
export async function printOntRunReport(
  run: OntRun,
  options?: PrintOntRunReportOptions
): Promise<boolean> {
  let resolved = run;
  try {
    const fresh = await fetchOntRunByRunId(run.runId);
    if (fresh) resolved = fresh;
  } catch {
    if (!run.reportJson) {
      notify.warning('Certificado parcial', {
        description: 'No se pudo cargar report_json del servidor; se usa la fila visible.',
      });
    }
  }

  const html = renderCertifierReportHtml(resolved) || renderLegacyFlatReport(resolved);
  const ok = openCertificateHtmlInPrintFrame(html);
  if (!ok) {
    notify.error('No se pudo generar el certificado PDF', {
      description: 'Use Chrome o Edge en tc-erp.vercel.app (no el navegador embebido de Cursor).',
    });
    return false;
  }

  if (!options?.quiet) {
    notify.success('Certificado listo', {
      description: 'En el diálogo elija «Microsoft Print to PDF» / «Guardar como PDF» y guarde el archivo.',
    });
  }
  return true;
}