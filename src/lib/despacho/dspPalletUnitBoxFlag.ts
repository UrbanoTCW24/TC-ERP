/**
 * Feature flag: Despacho por tarima (empaque unitario) — backend/API G1.
 * No sustituye controles RLS/RPC. Desactivado por defecto.
 */
export function isDspPalletUnitBoxV1Enabled(): boolean {
  const raw = process.env.DSP_PALLET_UNIT_BOX_V1 ?? process.env.NEXT_PUBLIC_DSP_PALLET_UNIT_BOX_V1;
  return String(raw ?? '').trim().toLowerCase() === '1' || String(raw ?? '').trim().toLowerCase() === 'true';
}