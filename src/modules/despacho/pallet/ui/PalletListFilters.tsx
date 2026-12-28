'use client';

import React from 'react';
import { erpFieldClass, erpLabelClass } from '@/lib/design/tokens';
import type { PalletListFilters } from '@/lib/api/dispatchPallets';

type Props = {
  value: PalletListFilters;
  onChange: (next: PalletListFilters) => void;
  brands: Array<{ id: string; nombre: string }>;
  models: Array<{ id: string; nombre: string; brandId?: string }>;
};

export function PalletListFiltersBar({ value, onChange, brands, models }: Props) {
  const set = (patch: Partial<PalletListFilters>) => onChange({ ...value, ...patch, cursor: undefined });

  const filteredModels = value.brandId
    ? models.filter((m) => !m.brandId || m.brandId === value.brandId)
    : models;

  return (
    <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-4 gap-3 p-4 rounded-xl border border-[var(--border)] bg-[var(--surface)]">
      <label className="flex flex-col gap-1">
        <span className={erpLabelClass}>Estado</span>
        <select
          className={erpFieldClass}
          value={value.status ?? ''}
          onChange={(e) => set({ status: e.target.value || undefined })}
        >
          <option value="">Todos</option>
          <option value="ABIERTA">Abierta</option>
          <option value="CERRADA">Cerrada</option>
          <option value="VINCULADA_OUTBOUND">Vinculada Outbound</option>
          <option value="DESPACHADA">Despachada</option>
          <option value="CANCELADA">Cancelada</option>
        </select>
      </label>
      <label className="flex flex-col gap-1">
        <span className={erpLabelClass}>Revalidación</span>
        <select
          className={erpFieldClass}
          value={value.revalidationStatus ?? ''}
          onChange={(e) => set({ revalidationStatus: e.target.value || undefined })}
        >
          <option value="">Todas</option>
          <option value="REVALIDATION_REQUIRED">Pendiente</option>
          <option value="OK">OK</option>
          <option value="CLEARED_BY_SUPERVISOR">Liberada supervisor</option>
        </select>
      </label>
      <label className="flex flex-col gap-1">
        <span className={erpLabelClass}>Destino</span>
        <input
          className={erpFieldClass}
          value={value.destination ?? ''}
          onChange={(e) => set({ destination: e.target.value || undefined })}
          placeholder="Contiene…"
        />
      </label>
      <label className="flex flex-col gap-1">
        <span className={erpLabelClass}>Material SAP</span>
        <input
          className={erpFieldClass}
          value={value.materialSap ?? ''}
          onChange={(e) => set({ materialSap: e.target.value || undefined })}
        />
      </label>
      <label className="flex flex-col gap-1">
        <span className={erpLabelClass}>Valoración</span>
        <select
          className={erpFieldClass}
          value={value.valuationBucket ?? ''}
          onChange={(e) => set({ valuationBucket: e.target.value || undefined })}
        >
          <option value="">Todas</option>
          <option value="VALORADO">Valorado</option>
          <option value="NOVALORADO">No valorado</option>
        </select>
      </label>
      <label className="flex flex-col gap-1">
        <span className={erpLabelClass}>Marca</span>
        <select
          className={erpFieldClass}
          value={value.brandId ?? ''}
          onChange={(e) => set({ brandId: e.target.value || undefined, modelId: undefined })}
        >
          <option value="">Todas</option>
          {brands.map((b) => (
            <option key={b.id} value={b.id}>
              {b.nombre}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1">
        <span className={erpLabelClass}>Modelo</span>
        <select
          className={erpFieldClass}
          value={value.modelId ?? ''}
          onChange={(e) => set({ modelId: e.target.value || undefined })}
        >
          <option value="">Todos</option>
          {filteredModels.map((m) => (
            <option key={m.id} value={m.id}>
              {m.nombre}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1">
        <span className={erpLabelClass}>Desde</span>
        <input
          type="date"
          className={erpFieldClass}
          onChange={(e) =>
            set({ dateFrom: e.target.value ? new Date(e.target.value).toISOString() : undefined })
          }
        />
      </label>
      <label className="flex flex-col gap-1">
        <span className={erpLabelClass}>Hasta</span>
        <input
          type="date"
          className={erpFieldClass}
          onChange={(e) =>
            set({ dateTo: e.target.value ? new Date(`${e.target.value}T23:59:59`).toISOString() : undefined })
          }
        />
      </label>
    </div>
  );
}