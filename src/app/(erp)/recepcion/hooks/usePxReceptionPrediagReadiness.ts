'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch, readApiJson } from '@/lib/http/apiFetch';
import type { PxPrediagFinalizeGate } from '../utils/pxBoxUtils';

const POLL_MS = 30_000;

export function usePxReceptionPrediagReadiness(
  enabled: boolean,
  receptionId: string | null | undefined,
) {
  const [gate, setGate] = useState<PxPrediagFinalizeGate | null>(null);
  const receptionRef = useRef(receptionId);
  receptionRef.current = receptionId;

  const refresh = useCallback(async () => {
    const id = receptionRef.current;
    if (!enabled || !id) {
      setGate(null);
      return;
    }
    try {
      const res = await apiFetch(`/api/recepcion/px/${id}/prediag-readiness`, { cache: 'no-store' });
      const body = await readApiJson<{
        data?: { missingCount?: number; sampleSerials?: string[] };
      }>(res);
      if (!res.ok || receptionRef.current !== id) return;
      const data = body.data;
      setGate({
        missingCount: data?.missingCount ?? 0,
        sampleSerials: data?.sampleSerials ?? [],
      });
    } catch {
      if (receptionRef.current === id) setGate(null);
    }
  }, [enabled]);

  useEffect(() => {
    void refresh();
    if (!enabled || !receptionId) return;
    const timer = window.setInterval(() => void refresh(), POLL_MS);
    return () => window.clearInterval(timer);
  }, [enabled, receptionId, refresh]);

  return { prediagGate: gate, refreshPrediagReadiness: refresh };
}