/**
 * CAC-PERF-03 (Config C empírica): 10 equipos por RPC reduce llamadas RPC en -90%,
 * latencia total de lote en -52% y eventos batch en -36%, manteniendo p95 < 1s.
 */
export const CLASSIFY_EQUIPMENT_RPC_CHUNK_SIZE = 10;

export function chunkClassifyUnits<T>(units: T[], chunkSize = CLASSIFY_EQUIPMENT_RPC_CHUNK_SIZE): T[][] {
  const size = Math.max(1, chunkSize);
  const chunks: T[][] = [];
  for (let i = 0; i < units.length; i += size) {
    chunks.push(units.slice(i, i + size));
  }
  return chunks;
}

/** Segundo intento: 2s; tercer intento: 4s (attemptIndex 1 y 2). */
export function getClassifyRetryDelayMs(attemptIndex: number): number {
  if (attemptIndex <= 0) return 0;
  return 2000 * attemptIndex;
}

export function isClassifyUpstreamTimeout(message: string): boolean {
  const text = String(message || '').trim();
  if (!text) return false;
  if (/tard[oó] demasiado/i.test(text)) return true;
  return /upstream request timeout|request timeout|timed out|timeout/i.test(text);
}
