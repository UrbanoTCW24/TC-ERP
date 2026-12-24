'use client';

import { Badge } from '@/components/ui';

export function PalletStatusBadge({
  status,
  revalidationStatus,
}: {
  status: string;
  revalidationStatus?: string;
}) {
  const rev = revalidationStatus === 'REVALIDATION_REQUIRED';
  if (rev) {
      return <Badge variant="yellow">Revalidación SAP</Badge>;
  }
  switch (status) {
    case 'ABIERTA':
      return <Badge variant="blue">Abierta</Badge>;
    case 'CERRADA':
      return <Badge variant="green">Cerrada</Badge>;
    case 'VINCULADA_OUTBOUND':
      return <Badge variant="blue">Vinculada Outbound</Badge>;
    case 'DESPACHADA':
      return <Badge variant="green">Despachada</Badge>;
    case 'CANCELADA':
      return <Badge variant="red">Cancelada</Badge>;
    default:
      return <Badge>{status}</Badge>;
  }
}