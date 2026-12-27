import React from 'react';
import { DspPalletFeatureGate } from '@/modules/despacho/pallet/ui/DspPalletFeatureGate';
import { PalletSubNav } from '@/modules/despacho/pallet/ui/PalletSubNav';

export default function TarimasLayout({ children }: { children: React.ReactNode }) {
  return (
    <DspPalletFeatureGate>
      <div className="space-y-4 px-4 pb-8 max-w-[1400px] mx-auto">
        <PalletSubNav />
        {children}
      </div>
    </DspPalletFeatureGate>
  );
}