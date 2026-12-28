import { isDspPalletUnitBoxV1Enabled } from '@/lib/despacho/dspPalletUnitBoxFlag';
import { isSapG985ImportV1PublicEnabled, isSapG985ImportV1Enabled } from '@/lib/sap/sapG985ImportFlag';
import {
  isCentralReportingEnabledClient,
  isCentralReportingEnabledServer,
} from '@/modules/reporting/infrastructure/feature-flags';
import { useRlsReads } from '@/shared/feature-flags/rlsReads';

/** Solo flags funcionales (sin secretos) para comparar localhost / QA / prod. */
export function functionalFlagsSnapshot() {
  return {
    dspPalletUnitBoxV1: isDspPalletUnitBoxV1Enabled(),
    sapG985ImportV1Public: isSapG985ImportV1PublicEnabled(),
    sapG985ImportV1Server: isSapG985ImportV1Enabled(),
    useCentralReportingServer: isCentralReportingEnabledServer(),
    useCentralReportingClient: isCentralReportingEnabledClient(),
    useRlsReads: useRlsReads(),
    authzEnforce: process.env.AUTHZ_ENFORCE === 'true',
    runtimeProfile: process.env.NEXT_PUBLIC_TC_ERP_RUNTIME_PROFILE ?? null,
    vercelEnv: process.env.VERCEL_ENV ?? null,
  };
}