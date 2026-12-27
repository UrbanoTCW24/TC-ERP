/**
 * Orquestación CENAM FINAL RECOVERY — fases 1–4 con evidencia parcial.
 *
 * Requiere stack aislado en 54331 y .env.isolated.qa (+ TC_ERP_QA_LOGIN_*).
 */
import { execSync } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { reportingCertSupabaseUrl } from './lib/reporting-qa-auth.mts';

const OUT = join(
  process.cwd(),
  'artifacts',
  'reporting-cert',
  `cenam-recovery-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}`,
);

function runTsx(script: string, phase: string, extraEnv: Record<string, string> = {}) {
  execSync(`npx tsx ${script}`, {
    stdio: 'inherit',
    env: { ...process.env, ...extraEnv, CENAM_RECOVERY_OUT: OUT },
    cwd: process.cwd(),
  });
  writeFileSync(
    join(OUT, `${phase}-checkpoint.json`),
    JSON.stringify({ phase, at: new Date().toISOString(), script }, null, 2),
  );
}

function phase1() {
  const phase = {
    phase: 1,
    at: new Date().toISOString(),
    head: execSync('git rev-parse HEAD', { encoding: 'utf8' }).trim(),
    branch: execSync('git rev-parse --abbrev-ref HEAD', { encoding: 'utf8' }).trim(),
    preservedUntracked: [
      'scripts/qa/cenam-qa-security-gate.mts',
      'supabase/migrations/245_cenam_report_snapshot_access_hardening.sql',
      'supabase/migrations/246_cenam_refresh_reception_source_fix.sql',
    ],
    supabaseUrl: reportingCertSupabaseUrl(),
    migrationsVerifySql: 'supabase/scripts/qa/verify_cenam_migrations_245_246.sql',
  };
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, 'phase-1-recovery.json'), JSON.stringify(phase, null, 2));
}

async function main() {
  phase1();

  const sharedCertEnv = {
    NEXT_PUBLIC_TC_ERP_RUNTIME_PROFILE: 'isolated-qa',
    REPORTING_CERT_YEAR: '2026',
    REPORTING_CERT_ACCESSORY_MONTH: '2026-12',
    REPORTING_CERT_OPS_MONTH: '12',
    REPORTING_CERT_DISPATCH_FROM: '2026-12-01',
    REPORTING_CERT_DISPATCH_TO: '2026-12-26',
    REPORTING_CERT_DISPATCH_BATCH: 'QA-LOT-2026-12',
    REPORTING_CERT_STRICT_NON_EMPTY: '1',
  };

  runTsx('scripts/qa/cenam-qa-data-preflight.mts', 'phase-2a-preflight', sharedCertEnv);

  let cenamMonth = process.env.REPORTING_CERT_CENAM_MONTH ?? '12';
  const preflightPath = join(OUT, 'cenam-data-preflight.json');
  if (existsSync(preflightPath)) {
    const pre = JSON.parse(readFileSync(preflightPath, 'utf8')) as {
      recommendedCenamMonth?: number;
      months?: { month: number; cacUnits: number }[];
    };
    if (pre.recommendedCenamMonth && (pre.months?.[0]?.cacUnits ?? 0) > 0) {
      cenamMonth = String(pre.recommendedCenamMonth);
    }
  }

  runTsx('scripts/qa/reporting-isolated-minimal-fixtures.mts', 'phase-2a-fixtures', {
    ...sharedCertEnv,
    REPORTING_CERT_CENAM_MONTH: cenamMonth,
  });

  runTsx('scripts/qa/cenam-qa-isolated-fixture-seed.mts', 'phase-2a-seed', {
    ...sharedCertEnv,
    REPORTING_CERT_CENAM_MONTH: cenamMonth,
  });

  runTsx('scripts/qa/reporting-engine-certify.mts', 'phase-2b-certify-9', {
    ...sharedCertEnv,
    REPORTING_CERT_CENAM_MONTH: cenamMonth,
  });

  runTsx('scripts/qa/cenam-qa-security-gate.mts', 'phase-3-security', sharedCertEnv);

  const certRoot = join(process.cwd(), 'artifacts', 'reporting-cert');
  const latestCert = existsSync(certRoot)
    ? execSync(
        `powershell -NoProfile -Command "(Get-ChildItem -Path '${certRoot.replace(/'/g, "''")}' -Directory | Sort-Object LastWriteTime -Descending | Select-Object -First 1).Name"`,
        { encoding: 'utf8' },
      ).trim()
    : '';

  const xlsxGlob = latestCert
    ? join(certRoot, latestCert, `CENAM_REFURBISHED_*.xlsx`)
    : '';
  if (xlsxGlob && existsSync(join(certRoot, latestCert))) {
    const xlsx = execSync(
      `powershell -NoProfile -Command "(Get-ChildItem -Path '${join(certRoot, latestCert).replace(/'/g, "''")}' -Filter 'CENAM_REFURBISHED_*.xlsx' | Select-Object -First 1).FullName"`,
      { encoding: 'utf8' },
    ).trim();
    if (xlsx) {
      runTsx(`scripts/qa/cenam-sap-field-spotcheck.mts "${xlsx}"`, 'phase-2c-sap-spotcheck', sharedCertEnv);
    }
  }

  const dictamen = {
    phase: 4,
    at: new Date().toISOString(),
    outDir: OUT,
    reportingCertDir: latestCert ? join(certRoot, latestCert) : null,
    cenamMonth,
    gitPorcelain: execSync('git status --porcelain', { encoding: 'utf8' }).trim(),
    migrationsAppliedQaOnly: [
      '245_cenam_report_snapshot_access_hardening',
      '246_cenam_refresh_reception_source_fix',
    ],
  };
  writeFileSync(join(OUT, 'phase-4-evidence.json'), JSON.stringify(dictamen, null, 2));
  console.log(JSON.stringify({ recoveryOut: OUT, cenamMonth, dictamenPath: join(OUT, 'phase-4-evidence.json') }));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});