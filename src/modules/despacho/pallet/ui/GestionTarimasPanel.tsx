'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Layers, Plus } from 'lucide-react';
import { Badge, Button, Card, DataTable, type DataTableColumn } from '@/components/ui';
import {
  fetchPalletDashboardStats,
  fetchPalletsPage,
  type DispatchPalletRow,
} from '@/lib/api/dispatchPallets';
import { PalletStatusBadge } from './PalletStatusBadge';

function KpiPill({ label, value }: { label: string; value: number }) {
  return (
    <Card className="min-w-[140px] shrink-0 rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-center shadow-sm">
      <p className="mb-0.5 truncate text-[10px] font-semibold tracking-wide text-[var(--heading)] uppercase">
        {label}
      </p>
      <h3 className="my-1 text-3xl font-bold leading-none text-[var(--heading)] tabular-nums">
        {value.toLocaleString('es-GT')}
      </h3>
    </Card>
  );
}

function valuationLabel(bucket: string | null | undefined) {
  if (bucket === 'NOVALORADO') return 'No valorado';
  if (bucket === 'VALORADO') return 'Valorado';
  return '—';
}

export function GestionTarimasPanel() {
  const statsQ = useQuery({
    queryKey: ['pallet-dashboard'],
    queryFn: fetchPalletDashboardStats,
    staleTime: 30_000,
  });

  const listQ = useQuery({
    queryKey: ['pallet-despacho-embed-list'],
    queryFn: () => fetchPalletsPage({ limit: 20 }),
    staleTime: 15_000,
  });

  const stats = statsQ.data;

  const columns: DataTableColumn<DispatchPalletRow>[] = [
    {
      id: 'code',
      header: 'Código',
      width: '120px',
      cell: (r) => (
        <Link href={`/despacho/tarimas/${r.id}`} className="text-xs font-black font-mono text-[var(--heading)] hover:text-[var(--accent)]">
          {r.pallet_code}
        </Link>
      ),
    },
    {
      id: 'material',
      header: 'Material SAP',
      width: '120px',
      cell: (r) => <span className="text-[11px] font-mono font-bold">{r.material_sap ?? '—'}</span>,
    },
    {
      id: 'val',
      header: 'Valoración',
      width: '110px',
      cell: (r) => <span className="text-[10px] font-bold uppercase">{valuationLabel(r.valuation_bucket)}</span>,
    },
    {
      id: 'eq',
      header: 'Equipos',
      width: '90px',
      align: 'right',
      cell: (r) => <span className="tabular-nums font-bold">{r.item_count}</span>,
    },
    {
      id: 'st',
      header: 'Estado',
      width: '130px',
      cell: (r) => <PalletStatusBadge status={r.status} revalidationStatus={r.revalidation_status} />,
    },
  ];

  return (
    <div className="space-y-3 animate-in fade-in" data-testid="gestion-tarimas-panel">
      <div className="flex gap-3 overflow-x-auto pb-1 custom-scrollbar">
        <KpiPill label="Abiertas" value={stats?.openCount ?? 0} />
        <KpiPill label="Cerradas" value={stats?.closedCount ?? 0} />
        <KpiPill label="Equipos reservados" value={stats?.reservedEquipmentCount ?? 0} />
        <KpiPill label="Revalidación" value={stats?.revalidationPendingCount ?? 0} />
      </div>

      <Card className="p-3 border-[var(--border)]">
        <div className="flex flex-wrap items-center gap-3 justify-between mb-4">
          <div className="flex items-center gap-2 min-w-0">
            <Layers className="w-5 h-5 text-teal-600 shrink-0" />
            <div>
              <h3 className="text-sm font-black uppercase tracking-wide text-[var(--heading)]">
                Gestión de Tarimas
              </h3>
              <p className="text-xs text-[var(--muted)] max-w-2xl">
                Preparación y consolidación de equipos listos. Criterios homogéneos antes del pistoleo (BD-01).
              </p>
            </div>
            <Badge variant="blue" className="ml-2 font-black text-[10px]">
              {(listQ.data?.items.length ?? 0).toLocaleString('es-GT')} recientes
            </Badge>
          </div>
          <Link href="/despacho/tarimas/crear">
            <Button variant="primary" leftIcon={<Plus className="w-4 h-4" />} data-testid="pallet-crear-tarima">
              Crear tarima
            </Button>
          </Link>
        </div>

        {statsQ.isError || listQ.isError ? (
          <p className="text-sm text-red-700 mb-2">
            No se pudo cargar tarimas. Revise flags DSP_PALLET y migraciones 341–343 en el entorno aislado.
          </p>
        ) : null}

        {listQ.isLoading ? (
          <p className="text-sm text-[var(--muted)]">Cargando tarimas…</p>
        ) : (
          <DataTable
            columns={columns}
            data={listQ.data?.items ?? []}
            getRowId={(r) => r.id}
            compact
            emptyMessage="No hay tarimas registradas. Cree una tarima para iniciar el pistoleo."
          />
        )}

        <div className="mt-3 flex flex-wrap gap-3 text-xs">
          <Link href="/despacho/tarimas/lista" className="text-emerald-700 hover:underline">
            Ver todas las tarimas
          </Link>
          <Link href="/despacho/tarimas/historial" className="text-[var(--muted)] hover:underline">
            Historial
          </Link>
        </div>
      </Card>
    </div>
  );
}