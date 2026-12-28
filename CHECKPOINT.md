# CHECKPOINT — consolidación TC-ERP

**Rama:** `release/tc-erp-consolidated-v1`  
**Worktree:** `C:\Users\Usuario01\TC-ERP-consolidated-v1`  
**Recuperación agente:** `.cursor/rules/agent-recovery.mdc` · `docs/ai/CURSOR-AGENT-STABILITY-001.md`

## Bloque activo — PX-OBS-G985-VALIDATION-FINAL-001 (2026-12-28)

| Paso | Estado |
|------|--------|
| Migración `347` | **QA cloud aplicada** · repo `af5b0eb1` |
| Migración `348` revoke anon + RBAC preflight | **QA cloud aplicada** · commit `c836a885` pushed |
| API obsolete-g985-lookup | **requireApiUser + requireOperationalRole** |
| Preview | https://tc-erp-vo88o0hgb-synergycores.vercel.app — **no redesplegar** |
| Aislado 54331/54332 | **UP** — migraciones `347`+`348` aplicadas incremental (sin reset) |
| Matriz 18/18 + 150k | **PASS** — `PX_OBSOLETE_G985_VALIDATION_FUNCTIONAL_PASS` |
| RC3 tag | **`tc-erp-consolidated-v1.0.0-rc3`** @ `5f5849eb` |
| Preview RC3 | https://tc-erp-amlsbbggj-synergycores.vercel.app |
| RC1 / RC2 | **preservados** |

Evidencia seguridad QA: `artifacts/px-obs-g985/PX_OBS_G985_SECURITY_QA_EVIDENCE.md`  
Orquestación cert: `scripts/qa/px-obs-g985-matrix-18.mts`

## Historial sesión

| Commit | Bloque |
|--------|--------|
| `b9ed5501` | Auditoría Master Consolidation 001 |
| `d41d7a11` | Tarimas `cbb0eeb1` + reporting `82929853` base |
| `5e8869a7` | Recuperación G985 `db39f6d6` (import-jobs + UI + 338) |
| `d19a37c0` | Matriz recuperación + CHECKPOINT inicial |
| `09405e7b` | CHECKPOINT post G985 |
| `aeb73c86` | Migraciones **319** (prod SHA-256) + **337** (`db39f6d6`) |
| `fbe63482` | BOM **345/346** (reset aislado) |
| `e5bd7c85` | Harness `provision-isolated-qa-login` (npx/cmd) |
| `4c2faf2e` | CHECKPOINT + matriz post-QA |
| `04987776` | CHECKPOINT PX PASS + reporting parcial |

## HEAD actual

`2ba293ab` (+ commits locales pendientes: series-history, QA T16/T17/T19, flags aislado)

## Bloques completados (2026-12-27–28 recuperación)

### Migraciones SAP / PX

| Archivo | Evidencia |
|---------|-----------|
| `319_sap_job_finalize_etl_statement_timeout.sql` | Recuperado read-only desde `supabase_migrations.schema_migrations` prod `20261224042105`; **SHA-256 `04b135ad…9eec1`** (sin newline final). **No** re-aplicado en prod. |
| `337_sap_g985_publish_snapshot_no_stg_id.sql` | Cherry desde `db39f6d6`; corrige `ORDER BY stg.id` de **333**. |
| Cadena | `319` → `325` → `333` → `337` → `338` — orden de archivos OK; **325** redefine finalize (timeout + publish); **337** pisa publish de 333. |

### QA aislado (parcial)

| Check | Resultado |
|-------|-----------|
| `npm run build` | **PASS** (2026-12-28; `.tmp-build-last.txt`) |
| `npm run test:unit` | **779/779 PASS** (`.tmp-gates-summary.txt`) |
| `vitest src/lib/sap` | **65/65 PASS** |
| `npx tsc --noEmit` | **PASS** — commit `5335bf79` |
| `supabase` aislado 54331 | **PASS** tras quitar BOM en **345** / **346** (migraciones aplican hasta 346) |
| `test:qa:px-obs-001:cert` | **PASS** — `artifacts/px-obs-001-cert.json` (requiere `.env.isolated.qa` local gitignored + Docker 54331) |
| `test:qa:reporting-certify` aislado | **PASS 9/9** — `REPORTING_ENGINE_QA_PASS_9_OF_9`; `artifacts/reporting-cert/2026-12-28-02-03-45/`; ver `.tmp-reporting-qa-pass-summary.txt` |

### Reporting QA aislado (bloque 2)

- Grants SQL en DB 54332 (`grant_isolated_reporting_*`).
- Login QA: `.local/qa-isolated-login.credentials` vía `qaLoginCredentials()`.
- Fixtures: `reporting-isolated-minimal-fixtures.mts` (cadena CAC + prediag + despacho).

## Certificación funcional 20 (2026-12-28)

| Bloque | Estado |
|--------|--------|
| T01–T08, T13, T18 | PASS evidencia previa / re-run |
| T09–T15 | PASS tras fix `requireApiUser` + `dsp-perf-001-full-cert` |
| T17 | Reporting 9/9 reutilizado; UI requiere rebuild con `USE_CENTRAL_REPORTING` |
| T19 | Fix `series-history` (service role post-auth) + criterio historial |
| T20 | PASS `workshop-p1-security-gate` 11/11 |
| T16 | Script `master-release-t16-g985-v1.mts` (150k filas); ejecutar tras rebuild |

**Artefactos:** `artifacts/master-release-functional-20/` · entrega `TC_ERP_MASTER_RELEASE_FUNCTIONAL_CERTIFICATION.md`

## Dictamen

**`TC_ERP_MASTER_RELEASE_CANDIDATE_READY`** — matriz 20/20 PASS · tag `tc-erp-consolidated-v1.0.0-rc1` @ `63c785d5`.

## Siguiente tarea

1. Completar `build-isolated-prod.ps1` y reiniciar `:3002` con flags reporting + G985.
2. Re-ejecutar `scripts/qa/master-release-functional-20.mts`.
3. Commit correcciones certificación · tag RC1 solo si 20/20 PASS.

## Restricciones activas

No prod SQL · no push · no reset worktrees · no rediseñar G985/PX.