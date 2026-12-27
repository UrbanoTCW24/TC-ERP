'use client';

import { PalletListPage } from '@/modules/despacho/pallet/ui/PalletListPage';

export default function TarimasListaPage() {
  return (
    <PalletListPage
      title="Tarimas activas"
      subtitle="Abiertas y cerradas — filtros server-side, sin descargar inventario completo."
      defaultStatus="ABIERTA"
    />
  );
}