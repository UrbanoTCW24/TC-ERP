'use client';

import React, { useState } from 'react';
import { useParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ModulePage } from '@/components/module-page';
import { Button, Card, DataTable, notify, type DataTableColumn } from '@/components/ui';
import { confirmDialog } from '@/components/ui/messaging/messageStore';
import {
  cancelPalletApi,
  closePalletApi,
  fetchPalletById,
  fetchPalletEvents,
  fetchPalletItems,
  reopenPalletApi,
  removePalletItemApi,
  palletErrorMessage,
} from '@/lib/api/dispatchPallets';
import { PalletScanField } from '@/modules/despacho/pallet/ui/PalletScanField';
import { PalletStatusBadge } from '@/modules/despacho/pallet/ui/PalletStatusBadge';
import { usePalletCatalogs } from '@/modules/despacho/pallet/ui/usePalletCatalogs';

type ItemRow = {
  id: string;
  series_id: string;
  scanned_token: string;
  added_at: string;
  snapshot_serial_number?: string | null;
};

export default function TarimaDetallePage() {
  const params = useParams();
  const palletId = String(params.id ?? '');
  const qc = useQueryClient();
  const catalogs = usePalletCatalogs();
  const [actionBusy, setActionBusy] = useState(false);

  const palletQ = useQuery({
    queryKey: ['pallet', palletId],
    queryFn: () => fetchPalletById(palletId),
    enabled: Boolean(palletId),
  });

  const itemsQ = useQuery({
    queryKey: ['pallet-items', palletId],
    queryFn: () => fetchPalletItems(palletId),
    enabled: Boolean(palletId),
  });

  const eventsQ = useQuery({
    queryKey: ['pallet-events', palletId],
    queryFn: () => fetchPalletEvents(palletId),
    enabled: Boolean(palletId),
  });

  const pallet = palletQ.data;
  const canScan =
    pallet?.status === 'ABIERTA' && Boolean(pallet.criteria_confirmed_at) && (pallet.item_count ?? 0) >= 0;
  const readOnly = pallet?.status !== 'ABIERTA';

  async function refresh() {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['pallet', palletId] }),
      qc.invalidateQueries({ queryKey: ['pallet-items', palletId] }),
      qc.invalidateQueries({ queryKey: ['pallet-events', palletId] }),
      qc.invalidateQueries({ queryKey: ['pallet-dashboard'] }),
    ]);
  }

  async function handleClose() {
    const ok = await confirmDialog('Se generará snapshot SAP por equipo. ¿Cerrar la tarima?');
    if (!ok) return;
    setActionBusy(true);
    try {
      await closePalletApi(palletId, crypto.randomUUID());
      notify.success('Tarima cerrada.');
      await refresh();
    } catch (e) {
      notify.error((e as Error).message);
    } finally {
      setActionBusy(false);
    }
  }

  async function handleReopen() {
    const reason = window.prompt('Motivo de reapertura (supervisor):');
    if (!reason?.trim()) return;
    setActionBusy(true);
    try {
      await reopenPalletApi(palletId, reason.trim(), crypto.randomUUID());
      notify.success('Tarima reabierta.');
      await refresh();
    } catch (e) {
      const err = e as Error & { code?: string };
      notify.error(palletErrorMessage(err.code, err.message));
    } finally {
      setActionBusy(false);
    }
  }

  async function handleCancel() {
    const reason = window.prompt('Motivo de cancelación:');
    if (!reason?.trim()) return;
    setActionBusy(true);
    try {
      await cancelPalletApi(palletId, reason.trim(), crypto.randomUUID());
      notify.success('Tarima cancelada.');
      await refresh();
    } catch (e) {
      notify.error((e as Error).message);
    } finally {
      setActionBusy(false);
    }
  }

  async function handleRemove(row: ItemRow) {
    const reason = window.prompt('Motivo de retiro del equipo:');
    if (!reason?.trim()) return;
    setActionBusy(true);
    try {
      await removePalletItemApi(palletId, row.series_id, reason.trim(), crypto.randomUUID());
      notify.success('Equipo retirado.');
      await refresh();
    } catch (e) {
      notify.error((e as Error).message);
    } finally {
      setActionBusy(false);
    }
  }

  const itemColumns: DataTableColumn<ItemRow>[] = [
    {
      id: 'serial',
      header: 'Serie / token',
      cell: (r) => r.snapshot_serial_number ?? r.scanned_token,
    },
    {
      id: 'added',
      header: 'Agregado',
      cell: (r) => new Date(r.added_at).toLocaleString('es-MX'),
      width: '160px',
    },
    {
      id: 'act',
      header: '',
      width: '120px',
      cell: (r) =>
        !readOnly ? (
          <Button variant="outline" disabled={actionBusy} onClick={() => void handleRemove(r)}>
            Retirar
          </Button>
        ) : null,
    },
  ];

  const brandName = pallet?.brand_id
    ? catalogs.data?.brandNameById.get(String(pallet.brand_id))
    : undefined;
  const modelName = pallet?.model_id
    ? catalogs.data?.modelNameById.get(String(pallet.model_id))
    : undefined;

  return (
    <ModulePage
      title={pallet?.pallet_code ?? 'Tarima'}
      subtitle="Detalle persistente — recarga segura vía Supabase."
      category="Despacho"
      backHref="/despacho/tarimas/lista"
      actions={
        pallet ? (
          <motionActions
            status={pallet.status}
            busy={actionBusy}
            onClose={() => void handleClose()}
            onReopen={() => void handleReopen()}
            onCancel={() => void handleCancel()}
          />
        ) : null
      }
    >
      {palletQ.isLoading ? <p className="text-sm text-[var(--muted)]">Cargando…</p> : null}
      {pallet ? (
        <div className="space-y-6" data-testid="pallet-detail">
          <div className="flex flex-wrap gap-3 items-center">
            <PalletStatusBadge status={pallet.status} revalidationStatus={pallet.revalidation_status} />
            <span className="text-sm text-[var(--muted)]">
              {pallet.item_count} equipos · destino {pallet.destination}
            </span>
          </div>

          <Card className="p-4 grid md:grid-cols-2 gap-3 text-sm">
            <motionFacts {...pallet} brandName={brandName} modelName={modelName} />
          </Card>

          {canScan ? (
            <Card className="p-4">
              <PalletScanField palletId={palletId} disabled={actionBusy} onScanned={() => void refresh()} />
            </Card>
          ) : !pallet.criteria_confirmed_at ? (
            <p className="text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-3 text-sm">
              Criterios no confirmados. Complete la creación antes de pistolear.
            </p>
          ) : null}

          <section className="space-y-2">
            <h2 className="text-sm font-bold uppercase tracking-wide text-[var(--muted)]">Equipos en tarima</h2>
            <DataTable
              columns={itemColumns}
              data={(itemsQ.data?.items ?? []) as ItemRow[]}
              getRowId={(r) => r.id}
              compact
              emptyMessage="Sin equipos registrados todavía."
            />
          </section>

          <section className="space-y-2">
            <h2 className="text-sm font-bold uppercase tracking-wide text-[var(--muted)]">Auditoría</h2>
            <ul className="text-sm space-y-1 border rounded-lg p-3 bg-[var(--surface)]">
              {(eventsQ.data?.items ?? []).map((ev) => (
                <li key={String(ev.id)} className="flex justify-between gap-2">
                  <span>
                    <strong>{String(ev.event_type)}</strong>{' '}
                    <span className="text-[var(--muted)]">{new Date(String(ev.created_at)).toLocaleString('es-MX')}</span>
                  </span>
                </li>
              ))}
              {(eventsQ.data?.items?.length ?? 0) === 0 ? (
                <li className="text-[var(--muted)]">Sin eventos.</li>
              ) : null}
            </ul>
          </section>
        </div>
      ) : null}
    </ModulePage>
  );
}

function motionActions({
  status,
  busy,
  onClose,
  onReopen,
  onCancel,
}: {
  status: string;
  busy: boolean;
  onClose: () => void;
  onReopen: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="flex gap-2 flex-wrap">
      {status === 'ABIERTA' ? (
        <>
          <Button variant="primary" disabled={busy} onClick={onClose}>
            Cerrar tarima
          </Button>
          <Button variant="outline" disabled={busy} onClick={onCancel}>
            Cancelar
          </Button>
        </>
      ) : null}
      {status === 'CERRADA' ? (
        <Button variant="outline" disabled={busy} onClick={onReopen} data-testid="pallet-reopen">
          Reabrir (supervisor)
        </Button>
      ) : null}
    </div>
  );
}

function motionFacts({
  destination,
  material_sap,
  valuation_bucket,
  brandName,
  modelName,
  opened_at,
  criteria_confirmed_at,
}: {
  destination: string;
  material_sap?: string | null;
  valuation_bucket?: string | null;
  brandName?: string;
  modelName?: string;
  opened_at: string;
  criteria_confirmed_at?: string | null;
}) {
  return (
    <>
      <p>
        <span className="text-[var(--muted)]">Destino:</span> {destination}
      </p>
      <p>
        <span className="text-[var(--muted)]">Material / valoración:</span> {material_sap ?? '—'} ·{' '}
        {valuation_bucket ?? '—'}
      </p>
      <p>
        <span className="text-[var(--muted)]">Marca / modelo:</span> {brandName ?? '—'} / {modelName ?? '—'}
      </p>
      <p>
        <span className="text-[var(--muted)]">Creada:</span> {new Date(opened_at).toLocaleString('es-MX')}
      </p>
      <p>
        <span className="text-[var(--muted)]">Criterios confirmados:</span>{' '}
        {criteria_confirmed_at ? new Date(criteria_confirmed_at).toLocaleString('es-MX') : 'Pendiente'}
      </p>
    </>
  );
}