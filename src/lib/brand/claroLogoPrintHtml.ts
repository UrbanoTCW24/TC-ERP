/**
 * Isotipo Claro (esfera oficial) para etiqueta TSC.
 * Asset: `public/brand/claro-logo-circle.png`
 */

const CLARO_LOGO_SRC = '/brand/claro-logo-circle.png';

/** SVG de respaldo si el PNG no carga (p. ej. impresión sin servidor local). */
export function claroLogoVectorSvg(gradientId = 'claro-sphere'): string {
  const gid = gradientId.replace(/[^a-zA-Z0-9_-]/g, '');
  return `
    <svg class="logo-claro logo-claro-fallback" viewBox="0 0 56 56" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Claro">
      <defs>
        <radialGradient id="${gid}-body" cx="38%" cy="30%" r="70%">
          <stop offset="0%" stop-color="#ff9a8f" />
          <stop offset="40%" stop-color="#e30613" />
          <stop offset="100%" stop-color="#8f0c12" />
        </radialGradient>
        <radialGradient id="${gid}-gloss" cx="32%" cy="24%" r="50%">
          <stop offset="0%" stop-color="#ffffff" stop-opacity="0.4" />
          <stop offset="55%" stop-color="#ffffff" stop-opacity="0.08" />
          <stop offset="100%" stop-color="#ffffff" stop-opacity="0" />
        </radialGradient>
      </defs>
      <circle cx="28" cy="28" r="27" fill="url(#${gid}-body)" />
      <circle cx="28" cy="28" r="27" fill="url(#${gid}-gloss)" />
      <text
        x="21.5"
        y="33.2"
        text-anchor="middle"
        font-family="Arial, Helvetica, sans-serif"
        font-size="11"
        font-weight="700"
        fill="#ffffff"
      >claro</text>
      <circle cx="40.8" cy="25.5" r="1.55" fill="#ffffff" />
      <g stroke="#ffffff" stroke-width="1.65" stroke-linecap="round">
        <line x1="43.2" y1="25.5" x2="48.2" y2="25.5" />
        <line x1="41.9" y1="21.1" x2="45" y2="18.8" />
        <line x1="41.9" y1="29.9" x2="45" y2="32.2" />
      </g>
    </svg>`;
}

export function claroLogoPrintHtml(gradientId = 'claro-sphere'): string {
  const safeId = gradientId.replace(/[^a-zA-Z0-9_-]/g, '');
  return `
    <div class="logo-claro-wrap" id="claro-logo-${safeId}">
      <img
        class="logo-claro logo-claro-img"
        src="${CLARO_LOGO_SRC}"
        alt="Claro"
        width="56"
        height="56"
      />
    </div>`;
}