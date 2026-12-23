export function escapeHtmlForPrint(s: string): string {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export async function runClaroTscPrintDocument(
  iframeId: string,
  title: string,
  css: string,
  bodyHtml: string,
  onError?: () => void,
): Promise<void> {
  const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${escapeHtmlForPrint(title)}</title>
  <style>${css}</style>
</head>
<body>
${bodyHtml}
</body>
</html>`;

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
    onError?.();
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

export async function delayBetweenThermalPrints(ms = 400): Promise<void> {
  await new Promise((r) => setTimeout(r, ms));
}