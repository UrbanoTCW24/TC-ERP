'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { prepareScannedSerial } from '@/shared/validation/serialDigitRules';

export type PxObsoleteG985PreflightState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'found'; serial: string; material: string | null; valuation: string | null; snapshottedAt: string | null }
  | { kind: 'not_found' }
  | { kind: 'sap_conflict'; serial: string }
  | { kind: 'inventory_unavailable' }
  | { kind: 'connection_error' };

type ApiPayload = {
  outcome?: string;
  serial_normalized?: string;
  material?: string | null;
  valuation?: string | null;
  snapshotted_at?: string | null;
};

export function PxObsoleteG985ScanFeedback(props: {
  enabled: boolean;
  mainSerial: string;
}) {
  const [state, setState] = useState<PxObsoleteG985PreflightState>({ kind: 'idle' });
  const requestSeq = useRef(0);

  const normalized = useMemo(() => {
    const raw = prepareScannedSerial(props.mainSerial);
    return raw.length > 0 ? raw : '';
  }, [props.mainSerial]);

  useEffect(() => {
    if (!props.enabled) {
      setState({ kind: 'idle' });
      return;
    }
    if (!normalized) {
      setState({ kind: 'idle' });
      return;
    }

    const seq = ++requestSeq.current;
    const timer = window.setTimeout(async () => {
      setState({ kind: 'loading' });
      try {
        const res = await fetch(
          `/api/recepcion/px/obsolete-g985-lookup?serial=${encodeURIComponent(normalized)}`,
          { headers: { Accept: 'application/json' }, credentials: 'include' },
        );
        if (seq !== requestSeq.current) return;
        if (!res.ok) {
          setState({ kind: 'connection_error' });
          return;
        }
        const body = (await res.json()) as { success?: boolean; data?: ApiPayload };
        const outcome = body.data?.outcome ?? '';
        if (outcome === 'found') {
          setState({
            kind: 'found',
            serial: body.data?.serial_normalized ?? normalized,
            material: body.data?.material ?? null,
            valuation: body.data?.valuation ?? null,
            snapshottedAt: body.data?.snapshotted_at ?? null,
          });
          return;
        }
        if (outcome === 'inventory_unavailable') {
          setState({ kind: 'inventory_unavailable' });
          return;
        }
        if (outcome === 'sap_conflict') {
          setState({ kind: 'sap_conflict', serial: body.data?.serial_normalized ?? normalized });
          return;
        }
        if (outcome === 'not_found' || outcome === 'invalid_serial') {
          setState({ kind: 'not_found' });
          return;
        }
        setState({ kind: 'connection_error' });
      } catch {
        if (seq === requestSeq.current) setState({ kind: 'connection_error' });
      }
    }, 400);

    return () => window.clearTimeout(timer);
  }, [props.enabled, normalized]);

  if (!props.enabled || state.kind === 'idle') return null;

  if (state.kind === 'loading') {
    return (
      <div className="mb-4 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs font-bold text-slate-600">
        Validando serie en inventario SAP G985…
      </div>
    );
  }

  if (state.kind === 'found') {
    const dateLabel = state.snapshottedAt
      ? new Date(state.snapshottedAt).toLocaleString('es-GT')
      : '—';
    return (
      <div
        role="status"
        className="mb-4 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-xs text-emerald-900 space-y-1"
      >
        <p className="font-black uppercase tracking-wide text-emerald-800">Equipo encontrado en SAP G985</p>
        <p>
          <span className="font-bold">Serie:</span> {state.serial}
        </p>
        <p>
          <span className="font-bold">Material SAP:</span> {state.material ?? '—'}
        </p>
        <p>
          <span className="font-bold">Valoración:</span> {state.valuation ?? '—'}
        </p>
        <p>
          <span className="font-bold">Inventario SAP:</span> {dateLabel}
        </p>
      </div>
    );
  }

  if (state.kind === 'inventory_unavailable') {
    return (
      <div role="alert" className="mb-4 rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-xs font-bold text-rose-800">
        No existe un inventario SAP G985 publicado. Contacte al supervisor.
      </div>
    );
  }

  if (state.kind === 'sap_conflict') {
    return (
      <div role="alert" className="mb-4 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs font-bold text-amber-900">
        Serie {state.serial} con inconsistencia SAP G985 pendiente. No se permite el ingreso como Obsoleto.
      </div>
    );
  }

  if (state.kind === 'not_found') {
    return (
      <div role="alert" className="mb-4 rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-xs font-bold text-rose-800">
        Serie no encontrada en el inventario SAP G985. No se permite el ingreso como Obsoleto.
      </div>
    );
  }

  return (
    <div role="alert" className="mb-4 rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-xs font-bold text-rose-800">
      No fue posible validar la serie en SAP. Intente nuevamente.
    </div>
  );
}