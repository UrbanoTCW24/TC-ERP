/**
 * Etiqueta TSC lote manual — referencia física: ST-CLARO + barcode + código de lote.
 */

import { normalizeManualLoteCode, isValidManualLoteCode } from './claroTscLabelCatalog';
import {
  delayBetweenThermalPrints,
  escapeHtmlForPrint,
  runClaroTscPrintDocument,
} from './claroTscPrintFrame';

type PrintCallbacks = {
  onInvalid?: (message: string) => void;
  onBarcodeError?: () => void;
};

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
    padding: 4mm 3mm 3mm;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: space-between;
    gap: 2mm;
  }
  .head {
    font-size: 13px;
    font-weight: 900;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    text-align: center;
    line-height: 1.1;
  }
  .bc-area {
    flex: 1;
    width: 100%;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 1.5mm;
  }
  .bc {
    width: 100%;
    max-width: 56mm;
    height: 14mm;
    display: block;
  }
  .lote {
    font-size: 12px;
    font-weight: 900;
    letter-spacing: 0.05em;
    text-align: center;
    text-transform: uppercase;
    line-height: 1.15;
  }
`;

export async function printClaroManualBatchLabel(
  rawLoteCode: string,
  callbacks?: PrintCallbacks,
): Promise<boolean> {
  const { onInvalid, onBarcodeError } = callbacks || {};
  const loteCode = normalizeManualLoteCode(rawLoteCode);
  if (!isValidManualLoteCode(loteCode)) {
    onInvalid?.('Código de lote inválido.');
    return false;
  }

  let JsBarcode: { default: (el: SVGElement, value: string, opts: Record<string, unknown>) => void };
  try {
    JsBarcode = await import('jsbarcode');
  } catch {
    onBarcodeError?.();
    return false;
  }

  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  try {
    JsBarcode.default(svg, loteCode, {
      format: 'CODE128',
      displayValue: false,
      margin: 0,
      width: 1.6,
      height: 42,
      background: '#ffffff',
      lineColor: '#000000',
    });
  } catch {
    onBarcodeError?.();
    return false;
  }
  svg.setAttribute('class', 'bc');
  svg.removeAttribute('width');
  svg.removeAttribute('height');

  const body = `
  <div class="label">
    <div class="head">ST-CLARO</div>
    <div class="bc-area">
      ${svg.outerHTML}
      <div class="lote">${escapeHtmlForPrint(loteCode)}</div>
    </div>
  </div>`;

  await runClaroTscPrintDocument(
    'tc-erp-claro-manual-batch-print-frame',
    `ST-CLARO ${loteCode}`,
    LABEL_CSS,
    body,
    onBarcodeError,
  );
  return true;
}

export async function printClaroManualBatchLabels(
  rawLoteCode: string,
  copies: number,
  callbacks?: PrintCallbacks,
): Promise<number> {
  const count = Math.max(0, Math.floor(copies));
  let printed = 0;
  for (let i = 0; i < count; i += 1) {
    const ok = await printClaroManualBatchLabel(rawLoteCode, callbacks);
    if (!ok) break;
    printed += 1;
    if (i < count - 1) await delayBetweenThermalPrints();
  }
  return printed;
}