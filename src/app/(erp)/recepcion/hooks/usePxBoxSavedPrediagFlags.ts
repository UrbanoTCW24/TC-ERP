'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch, readApiJson } from '@/lib/http/apiFetch';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';

const DEBOUNCE_MS = 450;

export type PxSavedPrediagLotContext = {
  techId: string;
  brandId: string;
  modelId: string;
};

/**
 * Una consulta coalescida por caja/lote: debounce al escanear, sin paralelos,
 * refresco pendiente si llega un escaneo durante el fetch.
 */
export function usePxBoxSavedPrediagFlags(
  enabled: boolean,
  equipmentIds: string[],
  lot: PxSavedPrediagLotContext,
  /** Identificador estable de caja (p. ej. targetBox) para ignorar respuestas tardías. */
  boxScopeKey: string,
) {
  const [savedEquipmentIds, setSavedEquipmentIds] = useState<Set<string>>(() => new Set());

  const idsKey = equipmentIds.length > 0 ? [...equipmentIds].sort().join(',') : '';
  const debouncedIdsKey = useDebouncedValue(idsKey, DEBOUNCE_MS);
  const lotKey = `${lot.techId}|${lot.brandId}|${lot.modelId}`;

  const inFlightRef = useRef<AbortController | null>(null);
  const needsRefreshRef = useRef(false);
  const idsKeyRef = useRef(idsKey);
  const lotRef = useRef(lot);
  const scopeKeyRef = useRef(boxScopeKey);
  const fetchGenerationRef = useRef(0);
  idsKeyRef.current = idsKey;
  lotRef.current = lot;
  scopeKeyRef.current = boxScopeKey;

  const runFetch = useCallback(
    async (idsKeyToUse: string, lotToUse: PxSavedPrediagLotContext, scopeAtStart: string) => {
      if (!enabled || !idsKeyToUse || !lotToUse.modelId) {
        if (scopeAtStart === scopeKeyRef.current) {
          setSavedEquipmentIds((prev) => (prev.size === 0 ? prev : new Set()));
        }
        return;
      }

      if (inFlightRef.current) {
        needsRefreshRef.current = true;
        return;
      }

      const generation = fetchGenerationRef.current;
      const controller = new AbortController();
      inFlightRef.current = controller;

      const equipmentIdList = idsKeyToUse.split(',').filter(Boolean).slice(0, 200);
      const params = new URLSearchParams({
        equipmentIds: equipmentIdList.join(','),
        source: 'px_box_saved_flags',
      });
      if (lotToUse.techId) params.set('techId', lotToUse.techId);
      if (lotToUse.brandId) params.set('brandId', lotToUse.brandId);
      params.set('modelId', lotToUse.modelId);

      try {
        const res = await apiFetch(`/api/v1/recepcion/px/prediagnostico?${params}`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        const body = await readApiJson<{ savedEquipmentIds?: string[] }>(res);
        if (scopeAtStart !== scopeKeyRef.current || generation !== fetchGenerationRef.current) return;
        if (!res.ok) return;
        setSavedEquipmentIds(new Set(body.savedEquipmentIds || []));
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') return;
        if (scopeAtStart !== scopeKeyRef.current || generation !== fetchGenerationRef.current) return;
        setSavedEquipmentIds(new Set());
      } finally {
        inFlightRef.current = null;
        if (needsRefreshRef.current && scopeAtStart === scopeKeyRef.current) {
          needsRefreshRef.current = false;
          void runFetch(idsKeyRef.current, lotRef.current, scopeKeyRef.current);
        }
      }
    },
    [enabled],
  );

  useEffect(() => {
    fetchGenerationRef.current += 1;
    inFlightRef.current?.abort();
    inFlightRef.current = null;
    needsRefreshRef.current = false;
    setSavedEquipmentIds((prev) => (prev.size === 0 ? prev : new Set()));
    if (enabled && idsKeyRef.current && lotRef.current.modelId) {
      void runFetch(idsKeyRef.current, lotRef.current, boxScopeKey);
    }
  }, [boxScopeKey, enabled, runFetch]);

  useEffect(() => {
    if (!enabled || !lotRef.current.modelId) return;
    void runFetch(debouncedIdsKey, lotRef.current, boxScopeKey);
  }, [debouncedIdsKey, lotKey, enabled, runFetch, boxScopeKey]);

  const refresh = useCallback(() => {
    void runFetch(idsKey || debouncedIdsKey, lot, boxScopeKey);
  }, [runFetch, idsKey, debouncedIdsKey, lot, boxScopeKey]);

  return { savedEquipmentIds, refresh };
}