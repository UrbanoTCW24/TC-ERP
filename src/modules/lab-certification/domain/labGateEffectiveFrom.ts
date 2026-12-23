import type { IngressCycleContext } from './lab-certification.types';

export const LAB_GATE_TIMEZONE = 'America/Guatemala';

const DEFAULT_LAB_GATE_EFFECTIVE_FROM = '2026-11-29';

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** SSOT: `lab_gate_effective_from` (fecha calendario GT, sin hora). */
export function readLabGateEffectiveFromDate(): string {
  const raw = process.env.LAB_GATE_EFFECTIVE_FROM?.trim();
  if (raw && DATE_ONLY.test(raw)) return raw;
  return DEFAULT_LAB_GATE_EFFECTIVE_FROM;
}

export function getLabGateEffectiveFromConfig(): {
  lab_gate_effective_from: string;
  timezone: typeof LAB_GATE_TIMEZONE;
} {
  return {
    lab_gate_effective_from: readLabGateEffectiveFromDate(),
    timezone: LAB_GATE_TIMEZONE,
  };
}

/** Inicio del día de corte en GT como instante UTC (GT UTC−6 fijo). */
export function labGateEffectiveFromUtcInstant(effectiveDate = readLabGateEffectiveFromDate()): string {
  if (!DATE_ONLY.test(effectiveDate)) {
    throw new Error(`lab_gate_effective_from inválida: ${effectiveDate}`);
  }
  return `${effectiveDate}T06:00:00.000Z`;
}

export type LabGateTemporalVerdict = 'APPLICABLE' | 'NOT_APPLICABLE_LEGACY_CYCLE' | 'REQUIRES_REVIEW';

/**
 * Elegibilidad según inicio del ciclo operativo (dispersión / ingreso taller), no creación del activo ni fecha de diagnóstico.
 * Sin ancla confiable → revisión (no exención automática).
 */
export function evaluateLabGateTemporalApplicability(
  cycle: IngressCycleContext,
): LabGateTemporalVerdict {
  if (!cycle.cycleStartAt || cycle.confidence !== 'high') {
    return 'REQUIRES_REVIEW';
  }
  if (cycle.source === 'series.created_at') {
    return 'REQUIRES_REVIEW';
  }

  const cutoffMs = new Date(labGateEffectiveFromUtcInstant()).getTime();
  const cycleMs = new Date(cycle.cycleStartAt).getTime();
  if (Number.isNaN(cycleMs)) {
    return 'REQUIRES_REVIEW';
  }
  if (cycleMs < cutoffMs) {
    return 'NOT_APPLICABLE_LEGACY_CYCLE';
  }
  return 'APPLICABLE';
}