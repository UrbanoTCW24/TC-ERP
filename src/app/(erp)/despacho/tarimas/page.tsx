'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { ModulePage } from '@/components/module-page';
import { Button, Card } from '@/components/ui';
import { fetchPalletDashboardStats, fetchPalletsPage } from '@/lib/api/dispatchPallets';
import { PalletTable } from '@/modules/despacho/pallet/ui/PalletTable';
import { Plus } from 'lucide-react';

function StatCard({ label, value, hint }: { label: string; value: number; hint?: string }) {
  return (
    <Card className="p-4 flex flex-col gap-1">
      <span className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">{label}</span>
      <span className="text-2xl font-bold text-[var(--heading)]">{value}</span>
      {hint ? <span className="text-xs text-[var(--muted)]">{hint}</span> : null}
    </Card>
  );
}

export default function TarimasDashboardPage() {
  const statsQ = useQuery({
    queryKey: ['pallet-dashboard'],
    queryFn: fetchPalletDashboardStats,
    staleTime: 30_000,
  });

  const openQ = useQuery({
    queryKey: ['pallet-dashboard-open'],
    queryFn: () => fetchPalletsPage({ status: 'ABIERTA', limit: 10 }),
    staleTime: 15_000,
  });

  const stats = statsQ.data;

  return (
    <ModulePage
      title="Gestión de tarimas"
      subtitle="Dashboard operativo — datos en tiempo real desde Supabase (paginado)."
      category="Despacho"
      actions={
        <Link href="/despacho/tarimas/crear">
          <Button variant="primary" leftIcon={<Plus className="w-4 h-4" />}>
            Crear tarima
          </Button>
        </Link>
      }
    >
      <div className="space-y-6">
        {statsQ.isError ? (
          <p className="text-sm text-red-700">No se pudo cargar el dashboard. Verifique sesión y feature flag.</p>
        ) : null}
        <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-3">
          <StatCard label="Abiertas" value={stats?.openCount ?? 0} />
          <StatCard label="Cerradas" value={stats?.closedCount ?? 0} />
          <StatCard label="Equipos reservados" value={stats?.reservedEquipmentCount ?? 0} />
          <StatCard label="Revalidación SAP" value={stats?.revalidationPendingCount ?? 0} />
          <StatCard label="Vinc. Outbound" value={stats?.linkedOutboundCount ?? 0} />
          <StatCard label="Despachadas" value={stats?.dispatchedCount ?? 0} />
          <StatCard label="Canceladas" value={stats?.cancelledCount ?? 0} />
        </div>

        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold uppercase tracking-wide text-[var(--muted)]">Tarimas abiertas (recientes)</h2>
            <Link href="/despacho/tarimas/lista" className="text-sm text-emerald-700 hover:underline">
              Ver todas
            </Link>
          </div>
          {openQ.isLoading ? (
            <p className="text-sm text-[var(--muted)]">Cargando…</p>
          ) : (
            <PalletTable rows={openQ.data?.items ?? []} />
          )}
        </section>
      </div>
    </ModulePage>
  );
}