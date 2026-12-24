'use client';

import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ModulePage } from '@/components/module-page';
import { Button } from '@/components/ui';
import { fetchPalletsPage, type PalletListFilters } from '@/lib/api/dispatchPallets';
import { PalletTable } from './PalletTable';
import { PalletListFiltersBar } from './PalletListFilters';
import { usePalletCatalogs } from './usePalletCatalogs';

type Props = {
  title: string;
  subtitle: string;
  defaultStatus?: string;
  fixedStatuses?: string[];
};

export function PalletListPage({ title, subtitle, defaultStatus, fixedStatuses }: Props) {
  const catalogs = usePalletCatalogs();
  const [filters, setFilters] = useState<PalletListFilters>({
    status: defaultStatus,
    limit: 25,
  });
  const [cursorStack, setCursorStack] = useState<string[]>([]);
  const [cursor, setCursor] = useState<string | undefined>();

  const brands = useMemo(
    () => (catalogs.data?.brands ?? []).map((b) => ({ id: b.id, nombre: b.name ?? b.id })),
    [catalogs.data]
  );

  const models = useMemo(
    () =>
      (catalogs.data?.models ?? []).map((m) => ({
        id: m.id,
        nombre: m.name ?? m.id,
        brandId: m.brand_id,
      })),
    [catalogs.data]
  );

  const listQ = useQuery({
    queryKey: ['pallet-list', filters, cursor, fixedStatuses],
    queryFn: async () => {
      if (fixedStatuses?.length) {
        const parts = await Promise.all(
          fixedStatuses.map((status) => fetchPalletsPage({ ...filters, status, cursor, limit: filters.limit }))
        );
        const merged = parts.flatMap((p) => p.items);
        merged.sort((a, b) => (a.opened_at < b.opened_at ? 1 : -1));
        return { items: merged.slice(0, filters.limit ?? 25), nextCursor: null as string | null };
      }
      return fetchPalletsPage({ ...filters, cursor });
    },
  });

  const next = listQ.data?.nextCursor;

  return (
    <ModulePage title={title} subtitle={subtitle} category="Despacho">
      <div className="space-y-4">
        <PalletListFiltersBar value={filters} onChange={setFilters} brands={brands} models={models} />
        {listQ.isError ? (
          <p className="text-sm text-red-700">{(listQ.error as Error).message}</p>
        ) : (
          <PalletTable rows={listQ.data?.items ?? []} />
        )}
        <div className="flex justify-end gap-2">
          <Button
            variant="outline"
            disabled={cursorStack.length === 0}
            onClick={() => {
              const stack = [...cursorStack];
              const prev = stack.pop();
              setCursorStack(stack);
              setCursor(prev);
            }}
          >
            Anterior
          </Button>
          <Button
            variant="outline"
            disabled={!next}
            onClick={() => {
              if (next) {
                setCursorStack((s) => [...s, cursor ?? '']);
                setCursor(next);
              }
            }}
          >
            Siguiente
          </Button>
        </div>
        <p className="text-xs text-[var(--muted)]">Página {cursorStack.length + 1} · {filters.limit ?? 25} por página</p>
      </div>
    </ModulePage>
  );
}