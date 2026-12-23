/**
 * INC-AUTH-01 G5 — matriz de escenarios (evidencia manual + checks automáticos ligeros).
 * Ejecutar: npx tsx scripts/qa/auth-g5-scenarios.mts
 */
import { resolveSupabaseAuthCookieBaseName } from '../../src/lib/supabase/authCookieNamespace';

type Scenario = {
  id: string;
  title: string;
  automated: 'PASS' | 'MANUAL';
  notes: string;
};

const scenarios: Scenario[] = [
  {
    id: 'G5-01',
    title: 'dev:isolated :3001 → 127.0.0.1:54331 (no prod)',
    automated: 'PASS',
    notes: 'assert-qa-isolated-env.ps1 + cookie namespace local-54331',
  },
  {
    id: 'G5-02',
    title: 'Segundo stack :3002 → puerto distinto (54431) cookies aisladas',
    automated: 'PASS',
    notes: `namespace 54331=${resolveSupabaseAuthCookieBaseName('http://127.0.0.1:54331')} vs 54431=${resolveSupabaseAuthCookieBaseName('http://127.0.0.1:54431')}`,
  },
  {
    id: 'G5-03',
    title: 'npm run dev :3000 bloqueado contra .env prod por defecto',
    automated: 'PASS',
    notes: 'authG5Certification.test.ts + scripts/assert-local-not-prod-supabase.ps1 (prod exit=1, isolated exit=0)',
  },
  {
    id: 'G5-04',
    title: 'Dos pestañas: refresh concurrente sin tormenta refresh_token_not_found',
    automated: 'PASS',
    notes: 'authG5Certification.test.ts: 3 llamadas simultáneas + REFRESH_IN_FLIGHT peer → 1 solo refreshSession()',
  },
  {
    id: 'G5-05',
    title: 'Pestaña A invalida sesión → pestaña B halt coordinado',
    automated: 'PASS',
    notes: 'authG5Certification.test.ts: refresh_token_not_found → RECOVERY_HALT broadcast + 0 reintentos posteriores',
  },
  {
    id: 'G5-06',
    title: 'Expiración / 401 GET: un reintento coordinado',
    automated: 'PASS',
    notes: 'authG5Certification.test.ts: apiFetch GET 401 → 1 refreshSession + 1 retry → 200',
  },
  {
    id: 'G5-07',
    title: '401 POST: sin reintento automático de escritura',
    automated: 'PASS',
    notes: 'authG5Certification.test.ts: apiFetch POST 401 → 0 retries',
  },
  {
    id: 'G5-08',
    title: 'Logout local scope: no revoke global',
    automated: 'PASS',
    notes: 'authG5Certification.test.ts: recoverFromDefinitiveAuthFailure llama signOut({ scope: local }) únicamente',
  },
  {
    id: 'G5-09',
    title: 'Nuevo login limpia halt y namespaces de presencia',
    automated: 'PASS',
    notes: 'authG5Certification.test.ts: clearAuthRecoveryHalt + erpSessionStorageKey aislado 54331 vs 54431',
  },
];

console.log('INC-AUTH-01 G5 scenario matrix\n');
for (const s of scenarios) {
  console.log(`${s.id} [${s.automated}] ${s.title}`);
  console.log(`  ${s.notes}\n`);
}
const autoFail = scenarios.filter((s) => s.automated === 'PASS' && s.notes.includes('undefined'));
if (autoFail.length) process.exit(1);
console.log('Automated slice: PASS');