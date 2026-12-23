'use client';

import Link from 'next/link';
import { Loader2, RefreshCw, FlaskConical, ExternalLink } from 'lucide-react';
import { Button, Badge } from '@/components/ui';
import type { LabValidationResult } from '../domain/lab-certification.types';

type Props = {
  loading: boolean;
  error: string | null;
  result: LabValidationResult | null;
  onRefresh: () => void;
};

function verdictBadge(result: LabValidationResult) {
  if (result.labVerdict === 'PASS') {
    return (
      <Badge variant="green" className="font-black text-xs uppercase">
        PASS (lab)
      </Badge>
    );
  }
  if (result.labVerdict === 'FAIL') {
    return (
      <Badge variant="red" className="font-black text-xs uppercase">
        FAIL (lab)
      </Badge>
    );
  }
  return (
    <Badge variant="slate" className="font-black text-xs uppercase">
      Sin resultado
    </Badge>
  );
}

function policyBadge(result: LabValidationResult) {
  if (result.state === 'NOT_APPLICABLE_LEGACY_CYCLE') {
    return (
      <Badge variant="slate" className="font-black text-xs uppercase">
        Ciclo legado (sin obligatoriedad)
      </Badge>
    );
  }
  if (result.state === 'NOT_APPLICABLE_TECHNOLOGY') {
    return (
      <Badge variant="slate" className="font-black text-xs uppercase">
        Tecnología fuera de alcance
      </Badge>
    );
  }
  if (result.state === 'REQUIRES_REVIEW') {
    return (
      <Badge variant="yellow" className="font-black text-xs uppercase">
        Requiere revisión
      </Badge>
    );
  }
  if (result.state === 'EXPIRED') {
    return (
      <Badge variant="yellow" className="font-black text-xs uppercase">
        Certificación vencida
      </Badge>
    );
  }
  if (result.vigencyStatus === 'UNKNOWN') {
    return (
      <Badge variant="yellow" className="font-black text-xs uppercase">
        Vigencia sin resolver
      </Badge>
    );
  }
  if (result.policyCompliant) {
    return (
      <Badge variant="green" className="font-black text-xs uppercase">
        Cumple política diag.
      </Badge>
    );
  }
  return (
    <Badge variant="red" className="font-black text-xs uppercase">
      No cumple política diag.
    </Badge>
  );
}

export function LabCertificationStatus({ loading, error, result, onRefresh }: Props) {
  const reportHref =
    result?.runId
      ? `/reportes/ont-runs?q=${encodeURIComponent(result.runId)}`
      : result?.serial
        ? `/reportes/ont-runs?q=${encodeURIComponent(result.serial)}`
        : '/reportes/ont-runs';

  return (
    <div className="bg-white p-3 rounded-xl shadow-sm border border-slate-200 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-sm font-black uppercase tracking-wide text-amber-700 flex items-center gap-2">
          <FlaskConical className="w-4 h-4" />
          Validación TC-LAB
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

      {loading && !result ? (
        <p className="text-[13px] font-bold text-slate-600 flex items-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin" />
          Consultando TC-LAB…
        </p>
      ) : null}

      {error ? (
        <p className="text-[13px] font-bold text-rose-800 bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-2">
          {error}
        </p>
      ) : null}

      {result ? (
        <div className="space-y-2 border-t border-slate-100 pt-2">
          <div className="flex flex-wrap gap-1.5">
            {verdictBadge(result)}
            {policyBadge(result)}
            {result.technologyName ? (
              <Badge variant="slate" className="font-black text-xs uppercase">
                {result.technologyName}
              </Badge>
            ) : null}
            {result.profile ? (
              <Badge variant="slate" className="font-black text-xs uppercase">
                Perfil {result.profile}
              </Badge>
            ) : null}
          </div>

          <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-[12px]">
            <dt className="font-bold text-slate-500 uppercase">Estado política</dt>
            <dd className="font-black text-slate-800">{result.state}</dd>
            {result.runId ? (
              <>
                <dt className="font-bold text-slate-500 uppercase">Corrida</dt>
                <dd className="font-mono text-slate-800 truncate">{result.runId}</dd>
              </>
            ) : null}
            {result.recordedAt ? (
              <>
                <dt className="font-bold text-slate-500 uppercase">Ejecución</dt>
                <dd className="text-slate-800">
                  {new Date(result.recordedAt).toLocaleString('es-GT')}
                </dd>
              </>
            ) : null}
            {result.station ? (
              <>
                <dt className="font-bold text-slate-500 uppercase">Estación</dt>
                <dd className="text-slate-800">{result.station}</dd>
              </>
            ) : null}
            {result.deviceType ? (
              <>
                <dt className="font-bold text-slate-500 uppercase">Tecnología</dt>
                <dd className="text-slate-800 truncate">{result.deviceType}</dd>
              </>
            ) : null}
            {result.cycleStartAt ? (
              <>
                <dt className="font-bold text-slate-500 uppercase">Inicio ciclo</dt>
                <dd className="text-slate-800">
                  {new Date(result.cycleStartAt).toLocaleString('es-GT')}
                </dd>
              </>
            ) : null}
          </dl>

          {result.message ? (
            <p className="text-[13px] font-bold text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2">
              {result.message}
            </p>
          ) : null}

          <p className="text-[11px] font-medium text-slate-500">
            Fase 1.3: informativo. Corte obligatoriedad{' '}
            {result.labGateEffectiveFrom ?? '—'} (GT). El diagnóstico sigue habilitado; ciclos legados no
            requieren certificación.
          </p>

          <Link
            href={reportHref}
            className="inline-flex items-center gap-1.5 text-xs font-black uppercase text-amber-700 hover:text-amber-900"
          >
            Ver reporte de laboratorio
            <ExternalLink className="w-3.5 h-3.5" />
          </Link>
        </div>
      ) : null}
    </div>
  );
}