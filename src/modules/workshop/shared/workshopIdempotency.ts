/**
 * Claves de idempotencia de Taller: UUID aleatorio por intento de UI.
 * - Se genera al iniciar un intento (confirmar operación).
 * - Se reutiliza solo en reintentos del mismo intento.
 * - Se regenera tras éxito, cancelación de etapa o nueva selección.
 * - API/servicio NO deben sintetizar claves determinísticas.
 */
export function newWorkshopAttemptIdempotencyKey(): string {
  return crypto.randomUUID();
}

/** Una key aleatoria por chunk al iniciar el intento (reutilizar en retry). */
export function newWorkshopAttemptIdempotencyKeys(chunkCount: number): string[] {
  const n = Math.max(0, Math.floor(chunkCount));
  return Array.from({ length: n }, () => newWorkshopAttemptIdempotencyKey());
}