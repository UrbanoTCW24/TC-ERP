const PROD_PROJECT_MARKERS = ['gpvocfptmsskgfpacadl', 'gpvocfptmsskgfpacadl.supabase.co'] as const;

function runtimeProfileLabel(): string {
  const p = process.env.NEXT_PUBLIC_TC_ERP_RUNTIME_PROFILE?.trim();
  if (p) return p.replace(/[^a-zA-Z0-9_-]/g, '_');
  return 'default';
}

/** Host + puerto para stacks locales (54331 vs 54431 no comparten cookies). */
function hostPortKey(url: string): string {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/\./g, '-');
    const port = u.port || (u.protocol === 'https:' ? '443' : '80');
    return `${host}-${port}`;
  } catch {
    return 'invalid-url';
  }
}

/**
 * Nombre base de cookie/storage @supabase/ssr (incluye chunks `.0`, `.1`, …).
 * Aísla prod cloud, perfiles QA y puertos locales.
 */
export function resolveSupabaseAuthCookieBaseName(supabaseUrl: string): string {
  const profile = runtimeProfileLabel();
  try {
    const u = new URL(supabaseUrl);
    if (u.hostname.endsWith('.supabase.co')) {
      const ref = u.hostname.split('.')[0] || 'cloud';
      return `sb-tcerp-${ref}-${profile}`;
    }
    return `sb-tcerp-local-${hostPortKey(supabaseUrl)}-${profile}`;
  } catch {
    return `sb-tcerp-unknown-${profile}`;
  }
}

export function isRemoteCloudSupabaseUrl(url: string): boolean {
  const lower = url.toLowerCase();
  if (!lower) return false;
  if (lower.includes('127.0.0.1') || lower.includes('localhost')) return false;
  return lower.includes('.supabase.co');
}

export function isKnownProdSupabaseUrl(url: string): boolean {
  const lower = url.toLowerCase();
  return PROD_PROJECT_MARKERS.some((m) => lower.includes(m));
}

/** Clave localStorage de presencia ERP, aislada por namespace Auth. */
export function resolveErpSessionStorageKey(supabaseUrl: string): string {
  return `tcerp_session_id_${resolveSupabaseAuthCookieBaseName(supabaseUrl)}`;
}