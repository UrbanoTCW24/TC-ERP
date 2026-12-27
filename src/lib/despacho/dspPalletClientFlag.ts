'use client';

/**
 * Exposición frontend: tarima empaque unitario (G2).
 * OFF por defecto; alinear con DSP_PALLET_UNIT_BOX_V1 en servidor para API.
 */
export function isDspPalletUnitBoxV1EnabledClient(): boolean {
  const raw = process.env.NEXT_PUBLIC_DSP_PALLET_UNIT_BOX_V1;
  if (String(raw ?? '').trim().toLowerCase() === '1' || String(raw ?? '').trim().toLowerCase() === 'true') {
    return true;
  }
  const flags =
    process.env.NEXT_PUBLIC_FEATURE_FLAGS?.split(',').map((f) => f.trim().toLowerCase()) ?? [];
  return flags.includes('dsp_pallet_unit_box_v1');
}