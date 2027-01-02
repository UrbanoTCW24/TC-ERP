import { apiFetch } from '@/lib/http/apiFetch';

export async function downloadSapG985InconsistenciesReport(jobId: string): Promise<void> {
  const res = await apiFetch(`/api/sap/import-jobs/${jobId}/inconsistencies-report`, {
    cache: 'no-store',
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || `Error HTTP ${res.status}`);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `g985-inconsistencias-${jobId.slice(0, 8)}.xlsx`;
  anchor.click();
  URL.revokeObjectURL(url);
}
