import { NextResponse } from 'next/server';
import { isDspPalletUnitBoxV1Enabled } from '@/lib/despacho/dspPalletUnitBoxFlag';

export function assertDspPalletApiEnabled(): NextResponse | null {
  if (!isDspPalletUnitBoxV1Enabled()) {
    return NextResponse.json(
      { error: 'FEATURE_DISABLED', code: 'DSP_PALLET_UNIT_BOX_V1' },
      { status: 404 }
    );
  }
  return null;
}