# Porcelain classification (RECOVERY 002)

Generated: 2026-12-28T21:47:36.209Z

| Métrica | Valor |
|---------|-------|
| Baseline (snapshot backup 001) | 224 |
| Actual (worktrees originales) | 225 |
| Posterior al baseline | 82 |

## Conteo por clase

- **GENERATED_ARTIFACT**: 94
- **TEST_ONLY**: 41
- **UNKNOWN**: 38
- **DOCUMENTATION**: 28
- **PARTIALLY_INTEGRATED**: 12
- **ALREADY_INTEGRATED**: 10
- **DEPENDENCY**: 2

## Detalle (muestra primeras 80 entradas)

| WT | Ruta | Clase | Razón |
|----|------|-------|-------|
| TC-ERP | `artifacts/.tmp-vercel-prod.json` | GENERATED_ARTIFACT | path heuristic |
| TC-ERP | `docs/recovery/BACKUP-VERIFICATION.md` | DOCUMENTATION | path heuristic |
| TC-ERP | `docs/recovery/STASH-AUDIT.md` | DOCUMENTATION | path heuristic |
| TC-ERP | `dotnet/` | UNKNOWN | untracked or modified directory |
| TC-ERP | `scripts/recovery/` | UNKNOWN | untracked or modified directory |
| TC-ERP | `tc-erp-release-login/` | UNKNOWN | untracked or modified directory |
| TC-ERP | `web/` | UNKNOWN | untracked or modified directory |
| TC-ERP-cac-classify | `.gitignore` | UNKNOWN | content compare |
| TC-ERP-cac-classify | `docs/audits/TC-ERP-RELEASE-04-WORKSHOP-QC-GATE.md` | DOCUMENTATION | path heuristic |
| TC-ERP-cac-classify | `package.json` | DEPENDENCY | path heuristic |
| TC-ERP-cac-classify | `scripts/qa/incident-px-two-tabs-isolated.mts` | TEST_ONLY | path heuristic |
| TC-ERP-cac-classify | `scripts/qa/workshop-idempotency-fixtures.ts` | TEST_ONLY | path heuristic |
| TC-ERP-cac-classify | `scripts/qa/workshop-p1-security-gate.mts` | TEST_ONLY | path heuristic |
| TC-ERP-cac-classify | `.next-isolated-cac/` | UNKNOWN | untracked or modified directory |
| TC-ERP-cac-classify | `.next-isolated/` | UNKNOWN | untracked or modified directory |
| TC-ERP-cac-classify | `.supabase-isolated-cac-work/` | UNKNOWN | untracked or modified directory |
| TC-ERP-cac-classify | `.supabase-isolated-work/` | UNKNOWN | untracked or modified directory |
| TC-ERP-cac-classify | `.tmp-cac-isolated-db-reset.log` | GENERATED_ARTIFACT | path heuristic |
| TC-ERP-cac-classify | `.tmp-rc1-cac-backoffice-playwright.json` | GENERATED_ARTIFACT | path heuristic |
| TC-ERP-cac-classify | `.tmp-rc1-sql-certify.json` | GENERATED_ARTIFACT | path heuristic |
| TC-ERP-cac-classify | `.tmp-rc1-tsc.log` | GENERATED_ARTIFACT | path heuristic |
| TC-ERP-cac-classify | `.tmp-supabase-status.err` | GENERATED_ARTIFACT | path heuristic |
| TC-ERP-cac-classify | `.tmp-supabase-status.json` | GENERATED_ARTIFACT | path heuristic |
| TC-ERP-cac-classify | `.tmp-workshop-idempotency-qa-evidence.json` | GENERATED_ARTIFACT | path heuristic |
| TC-ERP-cac-classify | `.tmp-workshop-p1-security-gate.json` | GENERATED_ARTIFACT | path heuristic |
| TC-ERP-cac-classify | `docs/ai/QA-ISOLATED-BOOTSTRAP.md` | DOCUMENTATION | path heuristic |
| TC-ERP-cac-classify | `scripts/invoke-tsx.ps1` | UNKNOWN | content compare |
| TC-ERP-cac-classify | `scripts/provision-isolated-qa-bootstrap.ps1` | UNKNOWN | content compare |
| TC-ERP-cac-classify | `scripts/provision-isolated-qa-env.ps1` | UNKNOWN | content compare |
| TC-ERP-cac-classify | `scripts/provision-isolated-qa-guards.ts` | UNKNOWN | content compare |
| TC-ERP-cac-classify | `scripts/provision-isolated-qa-login.mts` | UNKNOWN | untracked or modified vs all refs |
| TC-ERP-cac-classify | `scripts/provision-isolated-qa-login.ps1` | UNKNOWN | untracked or modified vs all refs |
| TC-ERP-cac-classify | `scripts/provision-isolated-qa-workshop-fixtures.mts` | UNKNOWN | content compare |
| TC-ERP-cac-classify | `scripts/provision-isolated-qa-workshop-fixtures.ps1` | UNKNOWN | content compare |
| TC-ERP-cac-classify | `scripts/qa/validate-isolated-authz-me.mts` | TEST_ONLY | path heuristic |
| TC-ERP-cac-classify | `scripts/qa/validate-isolated-authz-me.ps1` | TEST_ONLY | path heuristic |
| TC-ERP-cac-classify | `scripts/qa/verify-isolated-qa-users.mts` | TEST_ONLY | path heuristic |
| TC-ERP-cac-classify | `scripts/qa/verify-isolated-qa-users.ps1` | TEST_ONLY | path heuristic |
| TC-ERP-cac-classify | `src/lib/supabase/provision-isolated-qa-login.test.ts` | TEST_ONLY | path heuristic |
| TC-ERP-cac-release | `src/app/page.tsx` | PARTIALLY_INTEGRATED | src delta vs anclas |
| TC-ERP-cac-release | `tsconfig.json` | UNKNOWN | content compare |
| TC-ERP-cac-release | `.next-isolated-cac/` | UNKNOWN | untracked or modified directory |
| TC-ERP-cac-release | `.next-prod-local/` | UNKNOWN | untracked or modified directory |
| TC-ERP-cac-release | `.supabase-isolated-cac-work/` | UNKNOWN | untracked or modified directory |
| TC-ERP-cac-release | `.tmp-cac-isolated-db-reset.log` | GENERATED_ARTIFACT | path heuristic |
| TC-ERP-cac-release | `artifacts/` | GENERATED_ARTIFACT | untracked or modified directory |
| TC-ERP-cac-release | `docs/audits/TC-ERP-CAC-FASE6-EXECUTION.md` | DOCUMENTATION | path heuristic |
| TC-ERP-cac-release | `docs/audits/TC-ERP-CAC-PRODUCTION-RECOVERY.md` | DOCUMENTATION | path heuristic |
| TC-ERP-cac-release | `docs/audits/TC-ERP-CAC-T0-FINAL-GATE.md` | DOCUMENTATION | path heuristic |
| TC-ERP-cac-release | `docs/audits/cac-recovery-rollback/` | DOCUMENTATION | untracked or modified directory |
| TC-ERP-cac-release | `scripts/qa/t0-build-rollback-bundle.mjs` | TEST_ONLY | path heuristic |
| TC-ERP-cac-release | `scripts/qa/t0-extract-prod-def.mjs` | TEST_ONLY | path heuristic |
| TC-ERP-cac-release | `scripts/qa/t0-final-gate.ps1` | TEST_ONLY | path heuristic |
| TC-ERP-cac-release | `supabase/.temp/` | UNKNOWN | untracked or modified directory |
| TC-ERP-consolidated-v1 | `CHECKPOINT.md` | DOCUMENTATION | path heuristic |
| TC-ERP-consolidated-v1 | `artifacts/dsp-perf-001-full-cert.json` | GENERATED_ARTIFACT | path heuristic |
| TC-ERP-consolidated-v1 | `artifacts/master-release-functional-20/t19-consulta.json` | GENERATED_ARTIFACT | path heuristic |
| TC-ERP-consolidated-v1 | `artifacts/px-obs-g985/anon-grants-gate.json` | GENERATED_ARTIFACT | path heuristic |
| TC-ERP-consolidated-v1 | `artifacts/tc-erp-dsp-pallet-001-build-listener-verify.json` | GENERATED_ARTIFACT | path heuristic |
| TC-ERP-consolidated-v1 | `artifacts/tc-erp-dsp-pallet-001-g3.json` | GENERATED_ARTIFACT | path heuristic |
| TC-ERP-consolidated-v1 | `tsconfig.json` | UNKNOWN | content compare |
| TC-ERP-consolidated-v1 | `.next-isolated-prod/` | UNKNOWN | untracked or modified directory |
| TC-ERP-consolidated-v1 | `.tmp-build-last.txt` | GENERATED_ARTIFACT | path heuristic |
| TC-ERP-consolidated-v1 | `.tmp-build-rc3.log` | GENERATED_ARTIFACT | path heuristic |
| TC-ERP-consolidated-v1 | `.tmp-grants-authenticated.txt` | GENERATED_ARTIFACT | path heuristic |
| TC-ERP-consolidated-v1 | `.tmp-grants-service-role.txt` | GENERATED_ARTIFACT | path heuristic |
| TC-ERP-consolidated-v1 | `.tmp-isolated-build.log` | GENERATED_ARTIFACT | path heuristic |
| TC-ERP-consolidated-v1 | `.tmp-isolated-reset-px.log` | GENERATED_ARTIFACT | path heuristic |
| TC-ERP-consolidated-v1 | `.tmp-master-functional-20.log` | GENERATED_ARTIFACT | path heuristic |
| TC-ERP-consolidated-v1 | `.tmp-px-functional-rc3.log` | GENERATED_ARTIFACT | path heuristic |
| TC-ERP-consolidated-v1 | `.tmp-px-matrix-18-rc3.log` | GENERATED_ARTIFACT | path heuristic |
| TC-ERP-consolidated-v1 | `.tmp-px-matrix-18.log` | GENERATED_ARTIFACT | path heuristic |
| TC-ERP-consolidated-v1 | `.tmp-rc1-cac-2.log` | GENERATED_ARTIFACT | path heuristic |
| TC-ERP-consolidated-v1 | `.tmp-rc1-cac-backoffice-playwright.json` | GENERATED_ARTIFACT | path heuristic |
| TC-ERP-consolidated-v1 | `.tmp-rc1-cac.log` | GENERATED_ARTIFACT | path heuristic |
| TC-ERP-consolidated-v1 | `.tmp-reporting-cenam-seed.txt` | GENERATED_ARTIFACT | path heuristic |
| TC-ERP-consolidated-v1 | `.tmp-reporting-certify-console-2.txt` | GENERATED_ARTIFACT | path heuristic |
| TC-ERP-consolidated-v1 | `.tmp-reporting-certify-console-3.txt` | GENERATED_ARTIFACT | path heuristic |
| TC-ERP-consolidated-v1 | `.tmp-reporting-certify-console.txt` | GENERATED_ARTIFACT | path heuristic |
| TC-ERP-consolidated-v1 | `.tmp-reporting-certify-pass.txt` | GENERATED_ARTIFACT | path heuristic |