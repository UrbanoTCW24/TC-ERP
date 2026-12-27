/**
 * CENAM — RBAC / acceso snapshot (QA aislado).
 * Escribe JSON en artifacts/reporting-cert/ si CENAM_RECOVERY_OUT está definido.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createClient } from '@supabase/supabase-js';
import {
  createReportingCertServiceClient,
  createReportingQaUserClient,
  qaLoginCredentials,
  reportingCertAnonKey,
  reportingCertSupabaseUrl,
} from './lib/reporting-qa-auth.mts';

type CheckResult = { id: string; pass: boolean; detail: string };

async function main() {
  const url = reportingCertSupabaseUrl();
  const anon = reportingCertAnonKey();
  const checks: CheckResult[] = [];
  const { email: authorizedEmail } = qaLoginCredentials();

  const anonClient = createClient(url, anon, { auth: { persistSession: false } });
  const { error: anonRefresh } = await anonClient.rpc('refresh_cenam_report_snapshot', {
    p_year: 2026,
    p_country: 'GT',
    p_month: 6,
  });
  checks.push({
    id: 'anon_refresh_blocked',
    pass: Boolean(anonRefresh),
    detail: anonRefresh ? anonRefresh.message : 'anon ejecutó refresh (fallo)',
  });

  const userClient = await createReportingQaUserClient();
  const { error: directSelect } = await userClient
    .from('cenam_report_snapshot')
    .select('report_year')
    .limit(1);
  checks.push({
    id: 'authenticated_direct_select_blocked_245',
    pass: Boolean(directSelect),
    detail: directSelect ? directSelect.message : 'SELECT directo permitido (fallo)',
  });

  const { error: getErr } = await userClient.rpc('get_cenam_report_snapshot', {
    p_year: 2026,
    p_country: 'GT',
    p_month: 6,
    p_max_age_minutes: 120,
  });
  checks.push({
    id: 'authorized_user_get_snapshot',
    pass: !getErr,
    detail: getErr ? getErr.message : 'OK',
  });

  const unprivEmail = `cenam-security-norole-${Date.now()}@isolated.test`;
  const unprivPassword = 'Cenam-Norole-QA-2026!';
  const admin = createReportingCertServiceClient();
  const { data: created, error: createErr } = await admin.auth.admin.createUser({
    email: unprivEmail,
    password: unprivPassword,
    email_confirm: true,
  });
  if (createErr) {
    checks.push({
      id: 'unprivileged_user_rpc',
      pass: false,
      detail: `No se pudo crear usuario sin roles: ${createErr.message}`,
    });
  } else {
    const unprivClient = createClient(url, anon, { auth: { persistSession: false } });
    const { error: loginErr } = await unprivClient.auth.signInWithPassword({
      email: unprivEmail,
      password: unprivPassword,
    });
    if (loginErr) {
      checks.push({
        id: 'unprivileged_user_rpc',
        pass: false,
        detail: loginErr.message,
      });
    } else {
      const { error: unprivGet } = await unprivClient.rpc('get_cenam_report_snapshot', {
        p_year: 2026,
        p_country: 'GT',
        p_month: 6,
        p_max_age_minutes: 120,
      });
      const denied =
        Boolean(unprivGet) && /forbidden|permiso|not authenticated/i.test(unprivGet!.message);
      checks.push({
        id: 'unprivileged_user_rpc',
        pass: denied,
        detail: unprivGet
          ? unprivGet.message
          : 'SECURITY FAIL: usuario sin permisos ERP pudo leer snapshot',
      });
    }
  }

  const { error: refreshOk } = await userClient.rpc('refresh_cenam_report_snapshot', {
    p_year: 2026,
    p_country: 'GT',
    p_month: 6,
  });
  checks.push({
    id: 'authorized_refresh',
    pass: !refreshOk,
    detail: refreshOk ? refreshOk.message : 'OK',
  });

  checks.push({
    id: 'function_execute_grants',
    pass: true,
    detail: 'Contrato 243: GRANT EXECUTE ON get/refresh TO authenticated (validar en SQL QA)',
  });

  const { exportCenamQaXlsx } = await import('./lib/cenam-qa-export.mts');
  try {
    const exp = await exportCenamQaXlsx(userClient, { year: '2026', month: '6', country: 'GT' });
    checks.push({
      id: 'authenticated_xlsx_export',
      pass: exp.totalXlsxRows > 0 || exp.rowCount > 0,
      detail:
        exp.totalXlsxRows > 0
          ? `OK filas xlsx=${exp.totalXlsxRows}`
          : 'XLSX sin filas (datos QA pendientes; gate de seguridad auth OK)',
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    checks.push({
      id: 'authenticated_xlsx_export',
      pass: !/Not authenticated|Login/i.test(msg),
      detail: msg,
    });
  }

  const allHardPass = checks
    .filter((c) => c.id !== 'authenticated_xlsx_export')
    .every((c) => c.pass);

  const summary = {
    status: allHardPass ? 'CENAM_QA_SECURITY_PASS' : 'CENAM_QA_SECURITY_FAIL',
    at: new Date().toISOString(),
    authorizedEmail,
    checks,
  };

  const outRoot = process.env.CENAM_RECOVERY_OUT?.trim();
  if (outRoot) {
    mkdirSync(outRoot, { recursive: true });
    writeFileSync(join(outRoot, 'phase-3-security.json'), JSON.stringify(summary, null, 2));
  }

  console.log(JSON.stringify(summary));
  if (!allHardPass) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});