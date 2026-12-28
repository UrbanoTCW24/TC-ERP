'use client';

import React, { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { ModulePage } from '@/components/module-page';
import { Button, Card, notify } from '@/components/ui';
import { erpFieldClass, erpLabelClass } from '@/lib/design/tokens';
import {
  confirmPalletCriteriaApi,
  fetchPalletClientsLookup,
  openPalletApi,
} from '@/lib/api/dispatchPallets';
import {
  fetchSapMatLotOptionsForModel,
  uniqueMaterials,
  valuationsForMaterial,
} from '@/lib/api/despachoSapMatLot';
import { usePalletCatalogs } from '@/modules/despacho/pallet/ui/usePalletCatalogs';
import {
  filterBrandsByTechnologyId,
  filterModelsByTechAndBrand,
} from '@/shared/catalogs/cascadeCatalogFilters';

export default function CrearTarimaPage() {
  const router = useRouter();
  const catalogs = usePalletCatalogs();
  const [clientId, setClientId] = useState('');
  const [destination, setDestination] = useState('');
  const [capacity, setCapacity] = useState('');
  const [palletId, setPalletId] = useState<string | null>(null);
  const [palletCode, setPalletCode] = useState('');
  const [techId, setTechId] = useState('');
  const [brandId, setBrandId] = useState('');
  const [modelId, setModelId] = useState('');
  const [material, setMaterial] = useState('');
  const [valuationBucket, setValuationBucket] = useState<'VALORADO' | 'NOVALORADO'>('VALORADO');
  const [busy, setBusy] = useState(false);
  const [clientSearch, setClientSearch] = useState('');

  const clientsQ = useQuery({
    queryKey: ['pallet-clients', clientSearch],
    queryFn: () => fetchPalletClientsLookup(clientSearch, 40),
  });

  const matQ = useQuery({
    queryKey: ['pallet-mat', brandId, modelId],
    queryFn: () => fetchSapMatLotOptionsForModel(brandId, modelId),
    enabled: Boolean(brandId && modelId),
  });

  const brands = useMemo(() => {
    const all = catalogs.data?.brands ?? [];
    return techId ? filterBrandsByTechnologyId(all, catalogs.data?.models ?? [], techId) : all;
  }, [catalogs.data, techId]);

  const models = useMemo(() => {
    const all = catalogs.data?.models ?? [];
    return filterModelsByTechAndBrand(all, techId, brandId);
  }, [catalogs.data, techId, brandId]);

  const materials = uniqueMaterials(matQ.data ?? []);
  const valuations = valuationsForMaterial(matQ.data ?? [], material);

  async function handleOpen() {
    if (!clientId || !destination.trim()) {
      notify.error('Cliente y destino son obligatorios.');
      return;
    }
    setBusy(true);
    try {
      const opened = await openPalletApi({
        clientId,
        destination: destination.trim(),
        capacity: capacity ? Number(capacity) : null,
        idempotencyKey: crypto.randomUUID(),
      });
      setPalletId(opened.pallet_id);
      setPalletCode(opened.pallet_code);
      notify.success(`Tarima ${opened.pallet_code} creada. Confirme criterios antes de pistolear.`);
    } catch (e) {
      notify.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirm() {
    if (!palletId || !material || !brandId || !modelId) {
      notify.error('Complete material, marca y modelo.');
      return;
    }
    setBusy(true);
    try {
      await confirmPalletCriteriaApi(palletId, {
        materialSap: material,
        valuationBucket,
        brandId,
        modelId,
        idempotencyKey: crypto.randomUUID(),
      });
      notify.success('Criterios confirmados.');
      router.push(`/despacho/tarimas/${palletId}`);
    } catch (e) {
      notify.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <ModulePage
      title="Crear tarima"
      subtitle="BD-01: confirme homogeneidad antes del pistoleo. El código lo genera el backend."
      category="Despacho"
      backHref="/despacho/tarimas"
    >
      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="p-5 space-y-4">
          <h2 className="font-semibold">1 · Cliente y destino</h2>
          <label className="flex flex-col gap-1">
            <span className={erpLabelClass}>Buscar cliente</span>
            <input
              className={erpFieldClass}
              value={clientSearch}
              onChange={(e) => setClientSearch(e.target.value)}
              placeholder="Nombre o código"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className={erpLabelClass}>Cliente</span>
            <select
              className={erpFieldClass}
              value={clientId}
              disabled={Boolean(palletId)}
              onChange={(e) => setClientId(e.target.value)}
            >
              <option value="">Seleccione…</option>
              {(clientsQ.data?.items ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.code})
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className={erpLabelClass}>Destino</span>
            <input
              className={erpFieldClass}
              value={destination}
              disabled={Boolean(palletId)}
              onChange={(e) => setDestination(e.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className={erpLabelClass}>Capacidad (opcional)</span>
            <input
              className={erpFieldClass}
              type="number"
              min={1}
              disabled={Boolean(palletId)}
              value={capacity}
              onChange={(e) => setCapacity(e.target.value)}
            />
          </label>
          {!palletId ? (
            <Button variant="primary" disabled={busy} onClick={() => void handleOpen()}>
              Generar tarima
            </Button>
          ) : (
            <p className="text-sm text-emerald-800 font-medium">Tarima {palletCode} — criterios bloqueados tras equipos.</p>
          )}
        </Card>

        <Card className="p-5 space-y-4">
          <h2 className="font-semibold">2 · Criterios de consolidación</h2>
          <label className="flex flex-col gap-1">
            <span className={erpLabelClass}>Tecnología</span>
            <select className={erpFieldClass} value={techId} onChange={(e) => setTechId(e.target.value)}>
              <option value="">Todas</option>
              {(catalogs.data?.technologies ?? []).map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className={erpLabelClass}>Marca</span>
            <select
              className={erpFieldClass}
              value={brandId}
              disabled={!palletId}
              onChange={(e) => {
                setBrandId(e.target.value);
                setModelId('');
                setMaterial('');
              }}
            >
              <option value="">Seleccione…</option>
              {brands.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className={erpLabelClass}>Modelo</span>
            <select
              className={erpFieldClass}
              value={modelId}
              disabled={!palletId}
              onChange={(e) => {
                setModelId(e.target.value);
                setMaterial('');
              }}
            >
              <option value="">Seleccione…</option>
              {models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className={erpLabelClass}>Material SAP</span>
            <select
              className={erpFieldClass}
              value={material}
              disabled={!palletId}
              onChange={(e) => setMaterial(e.target.value)}
            >
              <option value="">Seleccione…</option>
              {materials.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className={erpLabelClass}>Valoración</span>
            <select
              className={erpFieldClass}
              value={valuationBucket}
              disabled={!palletId}
              onChange={(e) => setValuationBucket(e.target.value as 'VALORADO' | 'NOVALORADO')}
            >
              <option value="VALORADO">Valorado</option>
              <option value="NOVALORADO">No valorado</option>
            </select>
            {valuations.length > 0 ? (
              <span className="text-xs text-[var(--muted)]">
                SAP observado: {valuations.slice(0, 3).join(', ')}
                {valuations.length > 3 ? '…' : ''}
              </span>
            ) : null}
          </label>
          <Button variant="primary" disabled={!palletId || busy} onClick={() => void handleConfirm()}>
            Confirmar criterios e ir a pistoleo
          </Button>
        </Card>
      </div>
    </ModulePage>
  );
}