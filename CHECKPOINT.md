# CHECKPOINT — consolidación TC-ERP

**Rama:** `release/tc-erp-consolidated-v1`  
**Worktree:** `C:\Users\Usuario01\TC-ERP-consolidated-v1`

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

`04987776`

## Bloques completados (2026-12-27 recuperación)

### Migraciones SAP / PX

| Archivo | Evidencia |
|---------|-----------|
| `319_sap_job_finalize_etl_statement_timeout.sql` | Recuperado read-only desde `supabase_migrations.schema_migrations` prod `20261224042105`; **SHA-256 `04b135ad…9eec1`** (sin newline final). **No** re-aplicado en prod. |
| `337_sap_g985_publish_snapshot_no_stg_id.sql` | Cherry desde `db39f6d6`; corrige `ORDER BY stg.id` de **333**. |
| Cadena | `319` → `325` → `333` → `337` → `338` — orden de archivos OK; **325** redefine finalize (timeout + publish); **337** pisa publish de 333. |

### QA aislado (parcial)

| Check | Resultado |
|-------|-----------|
| `npm run build` | **PASS** |
| `npm run test:unit` | **779/779 PASS** |
| `vitest src/lib/sap` | **65/65 PASS** |
| `npx tsc --noEmit` | **FAIL** (~35 errores; partsService, PX tests, consultaPrediagnostico, reporting handler tests, tarimas/kpi, etc.) |
| `supabase` aislado 54331 | **PASS** tras quitar BOM en **345** / **346** (migraciones aplican hasta 346) |
| `test:qa:px-obs-001:cert` | **PASS** — `artifacts/px-obs-001-cert.json` (requiere `.env.isolated.qa` local gitignored + Docker 54331) |
| `test:qa:reporting-certify` aislado | **INCOMPLETE 1/9** — permisos tablas + login CENAM QA; ver `artifacts/reporting-cert/2026-12-28-01-20-17/` |

## Dictamen

**`TC_ERP_MASTER_RELEASE_CANDIDATE_NOT_READY`** — migraciones G985/PX en repo; build + Vitest verdes; bloquean READY: `tsc`, cert PX aislado, reporting 9/9 aislado, regresión funcional completa.

## Siguiente tarea

1. Commit BOM fix **345/346** (si no incluido en HEAD).
2. Arreglar invocación `npx` en `provision-isolated-qa-login.ps1` (p. ej. `npx.cmd` / `cmd /c`) **o** ejecutar cert con shell cmd — reintentar `test:qa:px-obs-001:cert`.
3. `test:qa:reporting-certify` aislado (sin `REPORTING_CERT_PROD`).
4. Triaje `tsc` — solo fixes mínimos en archivos de regresión certificados o tipos rotos por merge (sin rediseño G985/PX).
5. Actualizar `TC-ERP-MASTER-RELEASE-CONSOLIDATION-001.md` con HEAD y evidencia QA.

## Restricciones activas

No prod SQL · no push · no reset worktrees · no rediseñar G985/PX.