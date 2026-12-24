'use client';

import Link from 'next/link';
import { DataTable, type DataTableColumn } from '@/components/ui';
import type { DispatchPalletRow } from '@/lib/api/dispatchPallets';
import { PalletStatusBadge } from './PalletStatusBadge';

export function PalletTable({ rows }: { rows: DispatchPalletRow[] }) {
  const columns: DataTableColumn<DispatchPalletRow>[] = [
    {
      id: 'code',
      header: 'Código',
      cell: (r) => (
        <Link href={`/despacho/tarimas/${r.id}`} className="text-emerald-700 font-medium hover:underline">
          {r.pallet_code}
        </Link>
      ),
      width: '140px',
    },
    {
      id: 'status',
      header: 'Estado',
      cell: (r) => <PalletStatusBadge status={r.status} revalidationStatus={r.revalidation_status} />,
      width: '160px',
    },
    { id: 'dest', header: 'Destino', cell: (r) => r.destination },
    {
      id: 'mat',
      header: 'Material / Val.',
      cell: (r) => (r.material_sap ? `${r.material_sap} · ${r.valuation_bucket ?? '—'}` : '—'),
      width: '180px',
    },
    {
      id: 'count',
      header: 'Equipos',
      cell: (r) => String(r.item_count),
      width: '80px',
      align: 'right',
    },
    {
      id: 'opened',
      header: 'Apertura',
      cell: (r) => new Date(r.opened_at).toLocaleString('es-MX'),
      width: '160px',
    },
  ];

  return (
    <DataTable
      columns={columns}
      data={rows}
      getRowId={(r) => r.id}
      emptyMessage="Sin tarimas en este filtro."
      compact
    />
  );
}