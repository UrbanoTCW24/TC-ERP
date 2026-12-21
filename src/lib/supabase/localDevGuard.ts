import { appConfig } from '@/lib/app-config';
import { isKnownProdSupabaseUrl, isRemoteCloudSupabaseUrl } from '@/lib/supabase/authCookieNamespace';

/**
 * Bloqueo por defecto: `next dev` local contra Supabase productivo.
 * Opt-in explícito: TC_ERP_ALLOW_PROD_SUPABASE_LOCAL=1
 */
export function assertLocalDevNotPointingAtProd(): void {
  if (process.env.TC_ERP_ALLOW_PROD_SUPABASE_LOCAL === '1') return;
  if (process.env.VERCEL === '1') return;
  if (process.env.NODE_ENV === 'production') return;

  const profile = process.env.NEXT_PUBLIC_TC_ERP_RUNTIME_PROFILE?.trim() ?? '';
  if (profile === 'isolated-qa') return;

  const url = appConfig.supabase.url;
  if (!url) return;

  if (isRemoteCloudSupabaseUrl(url) || isKnownProdSupabaseUrl(url)) {
    throw new Error(
      '[TC-ERP AUTH] Next en desarrollo apunta a Supabase cloud/producción. ' +
        'Use npm run dev:isolated (:3001, stack 54331) o configure .env.development.local con Supabase local (54321). ' +
        'Diagnóstico: npm run dev:doctor. Producción local solo vía npm run dev:prod-local (flujo aparte).',
    );
  }
}