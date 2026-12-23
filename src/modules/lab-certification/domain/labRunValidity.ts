import type { OntRun } from '@/modules/ont-runs/domain/types';
import { normalizeSerial } from '@/lib/sap/normalizeSerial';
import { assessOntRunReportQuality } from '@/modules/ont-runs/domain/ontRunReportQuality';
import { isNotRunVerdict, normalizeOntRunVerdict } from '@/modules/ont-runs/domain/ontRunVerdict';
import type { LabRunState } from './lab-certification.types';

const MIN_REPORT_BYTES = 500;
const TINY_STUB_BYTES = 800;

/** Corridas explícitamente no ejecutadas o sin resultado técnico útil. */
const NON_EVAL_VERDICTS = new Set(['SKIPPED', 'INCONCLUSIVE', 'CANCELLED', 'CANCELED', 'ABORTED', 'ABORT']);

export function runSerialTokens(run: OntRun): string[] {
  const tokens = new Set<string>();
  const col = run.serial?.trim();
  if (col) tokens.add(col);
  const rj = run.reportJson;
  if (rj && typeof rj === 'object') {
    const dut = rj.dut;
    const sheet = rj.certificate_sheet;
    if (dut && typeof dut === 'object' && dut !== null) {
      const dsn = String((dut as { serial?: string }).serial ?? '').trim();
      if (dsn) tokens.add(dsn);
    }
    if (sheet && typeof sheet === 'object' && sheet !== null) {
      const ssn = String((sheet as { serial?: string }).serial ?? '').trim();
      if (ssn) tokens.add(ssn);
    }
  }
  return [...tokens];
}

export function classifyLabRunState(
  run: OntRun,
  aliasSet: ReadonlySet<string>,
): LabRunState {
  const normalizedVerdict = normalizeOntRunVerdict(run.verdict);
  if (isNotRunVerdict(run.verdict) || normalizedVerdict === 'NOT_RUN') {
    return 'NOT_RUN';
  }
  if (NON_EVAL_VERDICTS.has(normalizedVerdict)) {
    return 'ABORTED';
  }

  const quality = assessOntRunReportQuality(run);
  const tokens = runSerialTokens(run).map((t) => normalizeSerial(t)).filter(Boolean);
  const matchesDut = tokens.some((t) => aliasSet.has(t));
  if (tokens.length > 0 && !matchesDut) {
    return 'INVALID';
  }

  if (normalizedVerdict !== 'PASS' && normalizedVerdict !== 'FAIL') {
    return 'INCOMPLETE';
  }

  if (!quality.serialPresent) {
    return 'INCOMPLETE';
  }

  const hasMinimalEvidence =
    quality.hasReportJson &&
    (quality.reportJsonBytes >= MIN_REPORT_BYTES ||
      quality.paramRowCount >= 3 ||
      quality.hasCertificateSheet ||
      quality.hasFlows ||
      quality.hasDsRows ||
      quality.hasUsRows);

  if (!hasMinimalEvidence) {
    if (quality.reportJsonBytes > 0 && quality.reportJsonBytes < TINY_STUB_BYTES) {
      return 'INCOMPLETE';
    }
    if (!quality.hasReportJson) {
      return 'INCOMPLETE';
    }
  }

  if (normalizedVerdict === 'PASS') return 'PASS';
  if (normalizedVerdict === 'FAIL') return 'FAIL';
  return 'INCOMPLETE';
}

/** Evidencia mínima para Gate 01 (no exige labComplete CHG-017). */
export function isEvaluationEvidenceSufficient(state: LabRunState): boolean {
  return state === 'PASS' || state === 'FAIL';
}