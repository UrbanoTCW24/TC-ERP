# TC-ERP — Matriz recuperación funcional certificada

**Worktree:** `C:\Users\Usuario01\TC-ERP-consolidated-v1`  
**Rama:** `release/tc-erp-consolidated-v1`  
**Actualizado:** 2026-12-27

Leyenda: **IDENTICAL** | **MISSING** | **DIFFERENT** | **NEWER_VERSION** | **CONFLICT** (resuelto)

| Módulo | Origen funcional | vs consolidado (pre-recovery) | Acción recuperación | Estado post-bloque |
|--------|------------------|------------------------------|---------------------|-------------------|
| **Reporting v1.0.0** | `82929853` / tag `reporting-engine-v1.0.0` | IDENTICAL (FF) | Ninguna | **Integrado** — prod SQL CENAM 9/9 |
| **Tarimas G1** | `cbb0eeb1` `dsp-pallet-v1.0.0-rc1` | IDENTICAL tras merge | Merge previo + `requireApiUser` CONFLICT resuelto | **Integrado** — prod `341`–`343` |
| **G985 import v1 (ETL jobs)** | `db39f6d6` `release/sap-g985-production-004` | **MISSING** `import-jobs/*`, `sapG985*`, `parseSapUploadFile`, UI panel | `git checkout db39f6d6` paths (2026-12-27) | **Recuperado** — Vitest `src/lib/sap` **65/65** |
| **G985 prod import job** | Job `fd215947-…` vía `process` → `sapEtlJobService` → `sap_job_finalize_etl` + **319** en prod | Código = `db39f6d6`; SQL **319** archivo Git **MISSING** | App restaurada; **319** solo en prod `20261224042105` (no re-import) | **Código alineado** — migración 319 pendiente archivo repo |
| **G985 storage 338** | `db39f6d6` | **MISSING** archivo en árbol | `checkout` `338_sap_imports_storage_hardening.sql` | **Recuperado** (prod ya aplicada) |
| **PX Obsoleto** | `07a95cf` / `5a7a0105` (cert GATE 8) | **IDENTICAL** mig. **325–336** + app en `82929853` | Ninguna reconstrucción | **Integrado** en árbol; **SQL prod sin 325+** (solo lectura) |
| **PX inventario SAP (“339”)** | En realidad **`sap_g985_publish_inventory_snapshot`** en **325/333** (no archivo `339_*` PX) | IDENTICAL en `325`/`333` | N/A | En repo; no en prod DB |
| **DSP perf / DEV local** | `82929853` | IDENTICAL | N/A | Integrado |
| **Taller 277–279** | `82929853` | NEWER_VERSION vs Vercel `fb4778e0` | Preservado en árbol | QA aislado pendiente |
| **Auth / `requireApiUser`** | Reporting perf + tarimas merge | CONFLICT resuelto (Bearer primero, sin duplicado) | Manual | **CONFLICT resuelto** |

## Archivos G985 recuperados (origen `db39f6d6`)

- `src/app/api/sap/import-jobs/**`
- `src/lib/sap/{assertSapServerServiceRole,sapG985*,parseSapUploadFile*,sapImportAudit,sapEtlJobService,sapStorageUpload,sapUploadLimits}*`
- `src/app/(erp)/integracion-sap/page.tsx`, `_components/SapG985DirectUploadPanel.tsx`
- `supabase/migrations/338_sap_imports_storage_hardening.sql`

## Preservado sin sobrescribir (PX)

- `src/lib/sap/parseSapObsoletoCatalogFile.ts` + tests
- `supabase/migrations/325_px_obsolete_sap_validation.sql` … `336_px_obs_route_trigger_boxes.sql`
- `src/app/(erp)/bodega/obsoleto/*`, recepción PX obsoleto

## Componentes faltantes en repo (documentados, sin reconstruir reglas)

| Componente | Prod | Repo consolidado |
|------------|------|------------------|
| `319_sap_job_finalize_etl_statement_timeout.sql` | **Sí** (`20261224042105`) | **Integrado** (`aeb73c86`) — SHA-256 `04b135ad…9eec1` desde `schema_migrations.statements` prod (read-only) |
| `337_sap_g985_publish_snapshot_no_stg_id.sql` | Pendiente en prod post-333 | **Integrado** (`aeb73c86`) desde `db39f6d6` |
| PX SQL 325–336 | **No** (verificación read-only) | **Sí** — listo para gate QA aislado |

## Referencia flujo G985 certificado (sin repetir prod)

1. `POST /api/sap/import-jobs/prepare` → Storage upload (TUS / signed URL)  
2. `confirm-upload` / `resume-upload`  
3. `POST /api/sap/import-jobs/[jobId]/process` → `processSapImportJobEtl`  
4. RPC `sap_job_finalize_etl` (timeout 300s con **319** en prod)  
5. **No** usar `match-batch` legacy como camino principal (rutas legacy preservadas en árbol pero flag G985 v1 manda job flow)