/**
 * Reduce Vercel Observability Events (facturación por volumen de logs) sin perder
 * visibilidad de errores ni de requests lentos.
 *
 * Variables (opcionales, server-side salvo NEXT_PUBLIC_WEB_VITALS_ENABLED):
 *
 * - TCERP_API_REQUEST_LOG_SAMPLE_RATE: 0–1, fracción de logs `api_request` para
 *   respuestas 2xx/3xx. Default: 1 en desarrollo, 0.05 en producción.
 *   Use "0" para desactivar logs de éxito (siguen errores 4xx/5xx y lentos).
 * - TCERP_API_LOG_SLOW_MS: si durationMs >= este umbral, siempre se registra
 *   (status 2xx/3xx incluido). Default: 5000.
 *
 * - TCERP_WEB_VITALS_LOG_SAMPLE_RATE: 0–1 para métricas good / needs-improvement.
 *   Default: 1 en desarrollo, 0.05 en producción. Siempre se registra rating `poor`.
 */

function parseSampleRate(raw: string | undefined, defaultProd: number): number {
  if (raw === undefined || raw === '') {
    return process.env.NODE_ENV === 'production' ? defaultProd : 1;
  }
  const n = Number(raw);
  if (!Number.isFinite(n)) return defaultProd;
  return Math.min(1, Math.max(0, n));
}

export function getApiRequestLogSampleRate(): number {
  return parseSampleRate(process.env.TCERP_API_REQUEST_LOG_SAMPLE_RATE, 0.05);
}

export function getApiLogSlowThresholdMs(): number {
  const raw = process.env.TCERP_API_LOG_SLOW_MS;
  if (raw === undefined || raw === '') return 5000;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : 5000;
}

export function shouldLogApiRequestSuccess(params: {
  status: number;
  durationMs: number;
}): boolean {
  if (params.status >= 400) return true;
  if (params.durationMs >= getApiLogSlowThresholdMs()) return true;
  const rate = getApiRequestLogSampleRate();
  if (rate <= 0) return false;
  if (rate >= 1) return true;
  return Math.random() < rate;
}

export function getWebVitalsLogSampleRate(): number {
  return parseSampleRate(process.env.TCERP_WEB_VITALS_LOG_SAMPLE_RATE, 0.05);
}

export function shouldLogWebVitalSample(params: {
  rating?: 'good' | 'needs-improvement' | 'poor' | null;
}): boolean {
  if (params.rating === 'poor') return true;
  const rate = getWebVitalsLogSampleRate();
  if (rate <= 0) return false;
  if (rate >= 1) return true;
  return Math.random() < rate;
}

export function isWebVitalsClientReportingEnabled(): boolean {
  const v = process.env.NEXT_PUBLIC_WEB_VITALS_ENABLED;
  if (v === undefined || v === '') return true;
  return v === '1' || v.toLowerCase() === 'true';
}
