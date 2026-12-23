export type ClaroTscLabelKind = 'equipo' | 'lote_manual';

export const CLARO_TSC_LABEL_OPTIONS: ReadonlyArray<{
  id: ClaroTscLabelKind;
  label: string;
  hint: string;
}> = [
  {
    id: 'equipo',
    label: 'Equipo (serie / CM)',
    hint: 'Logo Claro + TC · ST-CLARO-RP/RC · barcode con serie o CM del equipo.',
  },
  {
    id: 'lote_manual',
    label: 'Lote manual (ST-CLARO)',
    hint: 'Encabezado ST-CLARO · barcode · código de lote que usted escribe (ej. RP20170601).',
  },
];

const MANUAL_LOTE_PATTERN = /^[A-Z0-9][A-Z0-9._\-/]{2,31}$/;

export function normalizeManualLoteCode(raw: string): string {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
}

export function isValidManualLoteCode(raw: string): boolean {
  const code = normalizeManualLoteCode(raw);
  return MANUAL_LOTE_PATTERN.test(code);
}

export function explainManualLoteInvalid(raw: string): string | null {
  const code = normalizeManualLoteCode(raw);
  if (!code) return 'Escriba el código de lote (ej. RP20170601).';
  if (code.length < 3) return 'El lote debe tener al menos 3 caracteres.';
  if (!MANUAL_LOTE_PATTERN.test(code)) {
    return 'Use solo letras, números y . _ - / (sin espacios).';
  }
  return null;
}