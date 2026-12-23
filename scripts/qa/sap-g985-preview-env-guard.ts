/** Bloquea accidental uso de Supabase productivo en certificación Preview QA. */
export const SUPABASE_PROD_PROJECT_REF = 'gpvocfptmsskgfpacadl';

export function assertPreviewSupabaseUrl(url: string, label = 'SUPABASE_URL'): void {
  const u = url.trim();
  if (!u) throw new Error(`${label} requerido`);
  if (u.includes(SUPABASE_PROD_PROJECT_REF)) {
    throw new Error(`BLOQUEO_PROD: ${label} apunta a producción (${SUPABASE_PROD_PROJECT_REF})`);
  }
}

export function isIsolatedLocalSupabase(url: string): boolean {
  return /127\.0\.0\.1|localhost/.test(url);
}