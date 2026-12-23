import { isKnownProductionSupabaseUrl } from './isolatedSupabaseGuard';

const ISOLATED_API = 'http://127.0.0.1:54331';

const url =
  process.env.ISOLATED_SUPABASE_URL?.trim() ||
  process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ||
  '';

if (!url || url.replace(/\/$/, '') !== ISOLATED_API) {
  throw new Error(
    `Vitest isolated: ISOLATED_SUPABASE_URL debe ser ${ISOLATED_API} (got "${url || 'vacío'}").`,
  );
}

if (isKnownProductionSupabaseUrl(url)) {
  throw new Error('Vitest isolated: URL productiva detectada — abortado.');
}

const e2eBase = process.env.LAB_GATE_E2E_BASE_URL?.trim() || '';
if (!e2eBase.startsWith('http://127.0.0.1:') && !e2eBase.startsWith('http://localhost:')) {
  throw new Error(
    `Vitest isolated: LAB_GATE_E2E_BASE_URL debe apuntar a localhost (got "${e2eBase || 'vacío'}").`,
  );
}