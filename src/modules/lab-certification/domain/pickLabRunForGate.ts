import type { OntRun } from '@/modules/ont-runs/domain/types';
import type { LabGate, LabRunState } from './lab-certification.types';
import { classifyLabRunState, isEvaluationEvidenceSufficient } from './labRunValidity';

/** Completitud de payload sin sesgar por PASS (solo desempate de sync duplicado). */
function completenessScore(run: OntRun): number {
  let score = 0;
  const rj = run.reportJson;
  if (rj && typeof rj === 'object') {
    score += 10;
    const sheet = rj.certificate_sheet;
    if (sheet && typeof sheet === 'object') score += 30;
    try {
      score += Math.min(40, Math.floor(JSON.stringify(rj).length / 4000));
    } catch {
      /* ignore */
    }
  }
  return score;
}

export function compareRunsByRecordedAtDesc(a: OntRun, b: OntRun): number {
  const ta = new Date(a.recordedAt).getTime();
  const tb = new Date(b.recordedAt).getTime();
  if (tb !== ta) return tb - ta;
  const ca = completenessScore(a);
  const cb = completenessScore(b);
  if (cb !== ca) return cb - ca;
  return a.runId.localeCompare(b.runId);
}

export function dedupeOntRunsByRunId(runs: OntRun[]): OntRun[] {
  const byId = new Map<string, OntRun>();
  for (const run of runs) {
    const key = run.runId.trim() || run.id;
    if (!key) continue;
    const existing = byId.get(key);
    if (!existing || compareRunsByRecordedAtDesc(existing, run) > 0) {
      byId.set(key, run);
    }
  }
  return [...byId.values()];
}

export interface PickLabRunOptions {
  gate: LabGate;
  aliasSet: ReadonlySet<string>;
  cycleStartAt: string | null;
  cycleConfidence: 'high' | 'low';
}

export interface PickLabRunResult {
  run: OntRun | null;
  state: LabRunState;
  stale: boolean;
}

function runsOnOrAfterCycle(runs: OntRun[], cycleStartAt: string | null): OntRun[] {
  if (!cycleStartAt) return runs;
  const cycleMs = new Date(cycleStartAt).getTime();
  if (Number.isNaN(cycleMs)) return runs;
  return runs.filter((r) => {
    const t = new Date(r.recordedAt).getTime();
    return !Number.isNaN(t) && t >= cycleMs;
  });
}

export function pickLabRunForGate(runs: OntRun[], options: PickLabRunOptions): PickLabRunResult {
  const deduped = dedupeOntRunsByRunId(runs).sort(compareRunsByRecordedAtDesc);
  if (deduped.length === 0) {
    return { run: null, state: 'MISSING', stale: false };
  }

  const inCycle =
    options.cycleConfidence === 'high'
      ? runsOnOrAfterCycle(deduped, options.cycleStartAt)
      : deduped;

  const stale = options.cycleConfidence === 'high' && inCycle.length === 0 && deduped.length > 0;
  const candidate = stale ? deduped[0] : inCycle[0] ?? null;

  if (!candidate) {
    return { run: null, state: 'MISSING', stale: false };
  }

  const state = classifyLabRunState(candidate, options.aliasSet);

  if (stale) {
    return { run: candidate, state: 'STALE', stale: true };
  }

  if (options.gate === 'INITIAL_DIAGNOSTIC') {
    return { run: candidate, state, stale: false };
  }

  if (options.gate === 'QUALITY_CONTROL' || options.gate === 'DISPATCH') {
    if (state === 'PASS') {
      return { run: candidate, state, stale: false };
    }
    return { run: candidate, state, stale: false };
  }

  return { run: candidate, state, stale: false };
}

export function gateAllowsState(gate: LabGate, state: LabRunState): boolean {
  if (gate === 'INITIAL_DIAGNOSTIC') {
    return isEvaluationEvidenceSufficient(state);
  }
  if (gate === 'QUALITY_CONTROL' || gate === 'DISPATCH') {
    return state === 'PASS';
  }
  return false;
}