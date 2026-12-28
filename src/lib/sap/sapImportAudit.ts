export type SapImportAuditOutcome = 'started' | 'completed' | 'failed' | 'denied';

/** Traza estructurada server-side (logs Vercel / prod-local); sin PII ni secretos. */
export function auditSapImportJobAction(payload: {
  action: 'import-jobs-process' | 'import-jobs-prepare';
  actorUserId: string;
  jobId?: string;
  outcome: SapImportAuditOutcome;
  jobStatus?: string;
  error?: string;
  durationMs?: number;
}): void {
  console.info(
    JSON.stringify({
      type: 'SAP_IMPORT_AUDIT',
      ts: new Date().toISOString(),
      ...payload,
      error: payload.error ? payload.error.slice(0, 500) : undefined,
    })
  );
}