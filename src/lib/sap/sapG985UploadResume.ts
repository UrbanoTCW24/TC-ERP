export const SAP_G985_UPLOAD_STORAGE_KEY = 'sap-g985-v1-upload';

export type SapG985UploadResumeHint = {
  jobId: string;
  fileName: string;
  fileSize: number;
  updatedAt: string;
};

export function readSapG985UploadResumeHint(): SapG985UploadResumeHint | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(SAP_G985_UPLOAD_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SapG985UploadResumeHint;
    if (!parsed?.jobId || !parsed.fileName || !parsed.fileSize) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function writeSapG985UploadResumeHint(hint: SapG985UploadResumeHint): void {
  if (typeof window === 'undefined') return;
  window.sessionStorage.setItem(SAP_G985_UPLOAD_STORAGE_KEY, JSON.stringify(hint));
}

export function clearSapG985UploadResumeHint(): void {
  if (typeof window === 'undefined') return;
  window.sessionStorage.removeItem(SAP_G985_UPLOAD_STORAGE_KEY);
}