import { BusinessException } from '@/shared/errors/Exceptions';

/**
 * SAP ETL usa Storage download + RPC SECURITY DEFINER: exige service_role en servidor.
 * No imprime secretos; solo detecta ausencia o fallback accidental a anon.
 */
export function assertSapServerServiceRoleConfigured(): void {
  const profile = process.env.NEXT_PUBLIC_TC_ERP_RUNTIME_PROFILE?.trim();
  const isolatedKey = process.env.ISOLATED_SUPABASE_SERVICE_ROLE_KEY?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();

  if (profile === 'isolated-qa' && isolatedKey) {
    return;
  }

  if (!serviceKey) {
    throw new BusinessException(
      'SAP ETL no disponible: falta SUPABASE_SERVICE_ROLE_KEY en el entorno del servidor.'
    );
  }

  if (anonKey && serviceKey === anonKey) {
    throw new BusinessException(
      'SAP ETL bloqueado: SUPABASE_SERVICE_ROLE_KEY coincide con la clave anon (configuración inválida).'
    );
  }
}