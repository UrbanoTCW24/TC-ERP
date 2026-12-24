'use client';

import React from 'react';
import Link from 'next/link';
import { ModulePage } from '@/components/module-page';
import { isDspPalletUnitBoxV1EnabledClient } from '@/lib/despacho/dspPalletClientFlag';

export function DspPalletFeatureGate({ children }: { children: React.ReactNode }) {
  if (!isDspPalletUnitBoxV1EnabledClient()) {
    return (
      <ModulePage
        title="Gestión de tarimas"
        subtitle="Función deshabilitada en este entorno."
        category="Despacho"
      >
        <p className="text-sm text-[var(--muted)]">
          Active{' '}
          <code className="text-xs bg-[var(--surface-2)] px-1 rounded">NEXT_PUBLIC_DSP_PALLET_UNIT_BOX_V1=1</code>{' '}
          y el flag de servidor homónimo para operar tarimas persistentes.
        </p>
        <Link href="/despacho" className="text-emerald-700 text-sm underline mt-4 inline-block">
          Volver a Despacho
        </Link>
      </ModulePage>
    );
  }
  return <>{children}</>;
}