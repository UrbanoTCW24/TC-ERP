'use client';

import { Loader2, RefreshCw, FlaskConical } from 'lucide-react';
import { Button } from '@/components/ui';
import type { LabBatchSummary } from '../application/validateLabGateBatch';

type Props = {
  loading: boolean;
  error: string | null;
  summary: LabBatchSummary | null;
  onRefresh: () => void;
};

export function LabCertificationBatchStatus({ loading, error, summary, onRefresh }: Props) {
  return (
    <div className="bg-white p-3 rounded-xl shadow-sm border border-slate-200 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-sm font-black uppercase tracking-wide text-amber-700 flex items-center gap-2">
          <FlaskConical className="w-4 h-4" />
          Validación TC-LAB (lote)
        </h4>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-8 px-2 text-xs font-bold uppercase"
          onClick={onRefresh}
          disabled={loading}
        >
          {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
          Actualizar
        </Button>
      </div>

      {loading && !summary ? (
        <p className="text-[13px] font-bold text-slate-600 flex items-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin" />
          Consultando {summary ? '' : 'equipos'}…
        </p>
      ) : null}

      {error ? (
        <p className="text-[13px] font-bold text-rose-800 bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-2">
          {error}
        </p>
      ) : null}

      {summary ? (
        <div className="space-y-2 border-t border-slate-100 pt-2 text-[12px]">
          <p className="font-black text-slate-800 uppercase">
            Equipos: {summary.totalEquipments} · {summary.durationMs} ms
          </p>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <Stat label="PASS válidas" value={summary.passValid} tone="emerald" />
            <Stat label="FAIL válidas" value={summary.failValid} tone="amber" />
            <Stat label="Sin corrida" value={summary.missing} tone="slate" />
            <Stat label="Ciclo anterior" value={summary.stale} tone="yellow" />
            <Stat label="Vigencia UNKNOWN" value={summary.unknownVigency} tone="yellow" />
            <Stat label="Inválidas" value={summary.invalid} tone="rose" />
            <Stat label="Ciclo legado" value={summary.legacyExempt} tone="slate" />
            <Stat label="Fuera de alcance" value={summary.techExempt} tone="slate" />
            <Stat label="Requiere revisión" value={summary.requiresReview} tone="yellow" />
            <Stat label="Vencidas" value={summary.expired} tone="yellow" />
            <Stat label="No cumple política" value={summary.notCompliant} tone="rose" />
          </div>
          <p className="text-[11px] text-slate-500">
            Consultas: {summary.queries.seriesLoads} carga series · {summary.queries.ontRunLoads} carga lab
            (sin N+1 por corrida).
          </p>
          <p className="text-[11px] font-medium text-slate-500">
            Fase 1.3: informativo. Ciclos anteriores al corte no requieren certificación obligatoria.
          </p>
        </div>
      ) : null}
    </div>
  );
}

function Stat({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone: 'emerald' | 'amber' | 'slate' | 'yellow' | 'rose';
}) {
  const bg =
    tone === 'emerald'
      ? 'bg-emerald-50 text-emerald-800'
      : tone === 'amber'
        ? 'bg-amber-50 text-amber-900'
        : tone === 'yellow'
          ? 'bg-yellow-50 text-yellow-900'
          : tone === 'rose'
            ? 'bg-rose-50 text-rose-800'
            : 'bg-slate-50 text-slate-700';
  return (
    <div className={`rounded-lg px-2 py-1.5 border border-slate-100 ${bg}`}>
      <div className="font-bold uppercase text-[10px] opacity-80">{label}</div>
      <div className="font-black text-base">{value}</div>
    </div>
  );
}