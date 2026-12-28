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
  clearPalletRevalidationApi,
  dispatchPalletFinalApi,
  fetchPalletById,
  fetchPalletEvents,
  fetchPalletItems,
  linkPalletOutboundApi,
  reopenPalletApi,
  removePalletItemApi,
  unlinkPalletOutboundApi,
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
  const [outboundBoxId, setOutboundBoxId] = useState('');
  const [guideNumber, setGuideNumber] = useState('');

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

  async function handleLinkOutbound() {
    if (!outboundBoxId.trim()) {
      notify.error('Indique el UUID de la caja Outbound.');
      return;
    }
    setActionBusy(true);
    try {
      await linkPalletOutboundApi(palletId, outboundBoxId.trim(), crypto.randomUUID());
      notify.success('Tarima vinculada a Outbound.');
      await refresh();
    } catch (e) {
      const err = e as Error & { code?: string };
      notify.error(palletErrorMessage(err.code, err.message));
    } finally {
      setActionBusy(false);
    }
  }

  async function handleUnlinkOutbound() {
    const reason = window.prompt('Motivo de desvincular Outbound (supervisor):');
    if (!reason?.trim()) return;
    setActionBusy(true);
    try {
      await unlinkPalletOutboundApi(palletId, reason.trim(), crypto.randomUUID());
      notify.success('Outbound desvinculado.');
      await refresh();
    } catch (e) {
      const err = e as Error & { code?: string };
      notify.error(palletErrorMessage(err.code, err.message));
    } finally {
      setActionBusy(false);
    }
  }

  async function handleClearRevalidation() {
    const reason = window.prompt('Motivo supervisor — autorizar despacho tras divergencia SAP:');
    if (!reason?.trim()) return;
    setActionBusy(true);
    try {
      await clearPalletRevalidationApi(palletId, reason.trim(), crypto.randomUUID());
      notify.success('Revalidación autorizada.');
      await refresh();
    } catch (e) {
      notify.error((e as Error).message);
    } finally {
      setActionBusy(false);
    }
  }

  async function handleDispatchFinal() {
    const ok = await confirmDialog('¿Confirmar despacho final de la tarima y sus equipos?');
    if (!ok) return;
    setActionBusy(true);
    try {
      const result = await dispatchPalletFinalApi(palletId, {
        destination: pallet?.destination,
        guideNumber: guideNumber.trim() || pallet?.destination,
        idempotencyKey: crypto.randomUUID(),
      });
      notify.success(`Despacho ${result.guide_number} — ${result.series_count} equipos.`);
      await refresh();
    } catch (e) {
      const err = e as Error & { code?: string };
      notify.error(palletErrorMessage(err.code, err.message));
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
          <PalletDetailActions
            status={pallet.status}
            revalidationStatus={pallet.revalidation_status}
            busy={actionBusy}
            onClose={() => void handleClose()}
            onReopen={() => void handleReopen()}
            onCancel={() => void handleCancel()}
            onClearRevalidation={() => void handleClearRevalidation()}
            onUnlinkOutbound={() => void handleUnlinkOutbound()}
            onDispatchFinal={() => void handleDispatchFinal()}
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
            <PalletDetailFacts {...pallet} brandName={brandName} modelName={modelName} />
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

          {pallet.status === 'CERRADA' || pallet.status === 'VINCULADA_OUTBOUND' ? (
            <Card className="p-4 space-y-3" data-testid="pallet-outbound-dispatch">
              <h2 className="text-sm font-bold uppercase tracking-wide text-[var(--muted)]">
                Outbound y despacho final
              </h2>
              {pallet.revalidation_status === 'REVALIDATION_REQUIRED' ? (
                <p className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-3">
                  Divergencia SAP detectada. Requiere autorización de supervisor antes de vincular o despachar.
                </p>
              ) : null}
              {pallet.status === 'CERRADA' && pallet.revalidation_status !== 'REVALIDATION_REQUIRED' ? (
                <div className="flex flex-col sm:flex-row gap-2 sm:items-end">
                  <label className="text-sm flex-1">
                    <span className="text-[var(--muted)] block mb-1">Caja Outbound (UUID)</span>
                    <input
                      className="w-full border rounded-md px-3 py-2 text-sm"
                      value={outboundBoxId}
                      onChange={(e) => setOutboundBoxId(e.target.value)}
                      placeholder="Opcional — vincular antes del despacho"
                    />
                  </label>
                  <Button variant="outline" disabled={actionBusy} onClick={() => void handleLinkOutbound()}>
                    Vincular OB
                  </Button>
                </div>
              ) : null}
              {pallet.linked_outbound_box_id ? (
                <p className="text-sm">
                  <span className="text-[var(--muted)]">Outbound:</span> {String(pallet.linked_outbound_box_id)}
                </p>
              ) : null}
              <label className="text-sm block max-w-md">
                <span className="text-[var(--muted)] block mb-1">Guía / conduce</span>
                <input
                  className="w-full border rounded-md px-3 py-2 text-sm"
                  value={guideNumber}
                  onChange={(e) => setGuideNumber(e.target.value)}
                  placeholder={pallet.destination}
                />
              </label>
            </Card>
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

function PalletDetailActions({
  status,
  revalidationStatus,
  busy,
  onClose,
  onReopen,
  onCancel,
  onClearRevalidation,
  onUnlinkOutbound,
  onDispatchFinal,
}: {
  status: string;
  revalidationStatus: string;
  busy: boolean;
  onClose: () => void;
  onReopen: () => void;
  onCancel: () => void;
  onClearRevalidation: () => void;
  onUnlinkOutbound: () => void;
  onDispatchFinal: () => void;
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
      {revalidationStatus === 'REVALIDATION_REQUIRED' ? (
        <Button variant="outline" disabled={busy} onClick={onClearRevalidation}>
          Autorizar revalidación
        </Button>
      ) : null}
      {status === 'VINCULADA_OUTBOUND' ? (
        <Button variant="outline" disabled={busy} onClick={onUnlinkOutbound}>
          Desvincular OB
        </Button>
      ) : null}
      {status === 'CERRADA' || status === 'VINCULADA_OUTBOUND' ? (
        <Button
          variant="primary"
          disabled={busy || revalidationStatus === 'REVALIDATION_REQUIRED'}
          onClick={onDispatchFinal}
          data-testid="pallet-dispatch-final"
        >
          Confirmar despacho
        </Button>
      ) : null}
    </div>
  );
}

function PalletDetailFacts({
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