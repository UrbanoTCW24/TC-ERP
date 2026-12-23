function escapeHtml(s: string): string {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** TC + lote ST-CLARO-RP/RC (bloque derecho de etiqueta Claro). */
export function tcClaroLoteHeaderPrintHtml(stamp: string, maskId: string): string {
  const safeId = maskId.replace(/[^a-zA-Z0-9_-]/g, '');
  const safeStamp = escapeHtml(String(stamp || ''));
  return `
    <div class="tc-block">
      <svg class="logo-tc" viewBox="0 0 565 280" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="TC">
        <defs>
          <mask id="${safeId}" maskUnits="userSpaceOnUse">
            <rect width="565" height="280" fill="black" />
            <circle cx="425" cy="140" r="140" fill="white" />
            <circle cx="425" cy="140" r="85" fill="black" />
            <rect x="500" y="100" width="80" height="60" fill="black" />
            <circle cx="425" cy="140" r="35" fill="white" />
          </mask>
        </defs>
        <g fill="#000000">
          <rect x="8" y="9" width="232" height="60" />
          <rect x="92" y="9" width="65" height="271" />
        </g>
        <rect width="565" height="280" fill="#000000" mask="url(#${safeId})" />
      </svg>
      <div class="lote-stamp">${safeStamp}</div>
    </div>`;
}