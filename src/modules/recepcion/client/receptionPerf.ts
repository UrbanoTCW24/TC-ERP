/** Instrumentación ligera de latencia en flujos Recepción (dev + diagnóstico P0). */

export type ReceptionPerfStep = {
  name: string;
  ms: number;
};

export type ReceptionPerfReport = {
  flow: string;
  steps: ReceptionPerfStep[];
  totalMs: number;
};

const ENABLED =
  typeof process !== 'undefined' &&
  process.env.NODE_ENV !== 'production' &&
  process.env.NEXT_PUBLIC_RECEPTION_PERF !== '0';

export function createReceptionPerf(flow: string) {
  const t0 = performance.now();
  const steps: ReceptionPerfStep[] = [];
  let last = t0;

  return {
    mark(name: string) {
      const now = performance.now();
      steps.push({ name, ms: Math.round((now - last) * 10) / 10 });
      last = now;
    },
    finish(extra?: Record<string, unknown>): ReceptionPerfReport {
      const totalMs = Math.round((performance.now() - t0) * 10) / 10;
      const report: ReceptionPerfReport = { flow, steps, totalMs };
      if (ENABLED) {
        console.info(`[reception-perf] ${flow}`, { ...report, ...extra });
      }
      if (typeof window !== 'undefined') {
        const w = window as Window & { __TC_ERP_LAST_RECEPTION_PERF__?: ReceptionPerfReport };
        w.__TC_ERP_LAST_RECEPTION_PERF__ = report;
      }
      return report;
    },
  };
}

export async function timedStep<T>(
  perf: ReturnType<typeof createReceptionPerf>,
  name: string,
  fn: () => Promise<T>,
): Promise<T> {
  try {
    return await fn();
  } finally {
    perf.mark(name);
  }
}