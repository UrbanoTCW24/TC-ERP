type FlagEnv = Record<string, string | undefined>;

function isTruthyFlag(value: string | undefined): boolean {
  const raw = value?.trim().toLowerCase() ?? '';
  return raw === '1' || raw === 'true' || raw === 'yes';
}

/**
 * Flujo G985 v1 (TUS directo + confirmación). Apagado por defecto.
 * En Vercel production permanece apagado hasta la certificación integral.
 */
export function isSapG985ImportV1Enabled(env: FlagEnv = process.env): boolean {
  const enabled =
    isTruthyFlag(env.SAP_G985_IMPORT_V1) || isTruthyFlag(env.NEXT_PUBLIC_SAP_G985_IMPORT_V1);
  if (!enabled) return false;
  if (env.VERCEL_ENV?.trim() === 'production' && !isTruthyFlag(env.SAP_G985_IMPORT_V1_ALLOW_PRODUCTION)) {
    return false;
  }
  return true;
}

export function isSapG985ImportV1PublicEnabled(): boolean {
  return isSapG985ImportV1Enabled({
    SAP_G985_IMPORT_V1: process.env.NEXT_PUBLIC_SAP_G985_IMPORT_V1,
    NEXT_PUBLIC_SAP_G985_IMPORT_V1: process.env.NEXT_PUBLIC_SAP_G985_IMPORT_V1,
    VERCEL_ENV: process.env.NEXT_PUBLIC_VERCEL_ENV,
    SAP_G985_IMPORT_V1_ALLOW_PRODUCTION: process.env.NEXT_PUBLIC_SAP_G985_IMPORT_V1_ALLOW_PRODUCTION,
  });
}
