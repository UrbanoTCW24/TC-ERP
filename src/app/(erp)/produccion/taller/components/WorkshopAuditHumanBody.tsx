'use client';

import {
  auditPayloadKeysForRawFallback,
  buildHumanAuditPayloadLines,
  type HumanAuditLine,
} from '@/modules/workshop/shared/workshopAuditHumanDisplay';

type Props = {
  payload: Record<string, unknown>;
  showTechnicalFallback?: boolean;
};

function LineRow({ line }: { line: HumanAuditLine }) {
  return (
    <div className="flex flex-col gap-0.5 sm:flex-row sm:gap-2">
      <span className="shrink-0 text-[10px] font-black uppercase tracking-wide text-[var(--muted)] sm:w-[9.5rem]">
        {line.label}
      </span>
      <span
        className={`text-[11px] font-semibold leading-snug text-[var(--foreground)] ${
          line.emphasize ? 'text-[var(--heading)] font-black' : ''
        }`}
      >
        {line.value}
      </span>
    </div>
  );
}

export function WorkshopAuditHumanBody({ payload, showTechnicalFallback = false }: Props) {
  const lines = buildHumanAuditPayloadLines(payload);
  const extraKeys = showTechnicalFallback ? auditPayloadKeysForRawFallback(payload) : [];

  if (lines.length === 0 && extraKeys.length === 0) {
    return (
      <p className="text-[10px] font-medium italic text-[var(--muted)]">Sin detalle adicional registrado.</p>
    );
  }

  return (
    <div className="space-y-2">
      {lines.map((line) => (
        <LineRow key={`${line.label}:${line.value}`} line={line} />
      ))}
      {extraKeys.length > 0 ? (
        <details className="rounded-lg border border-dashed border-[var(--border)] bg-[var(--surface)] px-2 py-1.5">
          <summary className="cursor-pointer text-[9px] font-black uppercase tracking-wide text-[var(--muted)]">
            Detalle técnico ({extraKeys.length})
          </summary>
          <div className="mt-1.5 space-y-0.5 font-mono text-[9px] text-[var(--muted)]">
            {extraKeys.map((k) => (
              <p key={k}>
                {k}: {String(payload[k])}
              </p>
            ))}
          </div>
        </details>
      ) : null}
    </div>
  );
}