/** Tiempos por etapa cuando REPORTING_PERF_LOG=1 */
const enabled = () => process.env.REPORTING_PERF_LOG === '1';

export function perfMark(label: string): () => void {
  if (!enabled()) return () => {};
  const t0 = performance.now();
  return () => {
    const ms = Math.round(performance.now() - t0);
    console.info(`[reporting-perf] ${label}: ${ms}ms`);
  };
}