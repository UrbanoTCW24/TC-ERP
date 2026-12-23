const SCAN_INPUT_SELECTOR = 'input[id^="scan-input-"]';
const EMPTY_SLOTS = ['', '', '', ''] as const;

/**
 * Serie capturada en el formulario — fuente de verdad al enviar si el DOM tiene valor
 * (evita race entre onChange y submit, p. ej. Playwright / escáner muy rápido).
 */
export function effectivePxScanSlotsForSubmit(
  form: HTMLFormElement | null,
  currentScans: string[],
): string[] {
  if (!form) return currentScans;
  const inputs = form.querySelectorAll<HTMLInputElement>(SCAN_INPUT_SELECTOR);
  if (inputs.length === 0) return currentScans;
  const domValues = Array.from(inputs).map((el) => el.value);
  if (!domValues.some((v) => v.trim())) return currentScans;
  const merged = [...domValues];
  while (merged.length < EMPTY_SLOTS.length) merged.push('');
  return merged.slice(0, EMPTY_SLOTS.length);
}