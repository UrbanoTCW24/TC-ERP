'use client';

import { PalletListPage } from '@/modules/despacho/pallet/ui/PalletListPage';

export default function TarimasHistorialPage() {
  return (
    <PalletListPage
      title="Historial de tarimas"
      subtitle="Despachadas, canceladas y vinculadas — consulta paginada."
      fixedStatuses={['DESPACHADA', 'CANCELADA', 'VINCULADA_OUTBOUND']}
    />
  );
}