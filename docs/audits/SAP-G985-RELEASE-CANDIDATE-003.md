# SAP-G985-RELEASE-CANDIDATE-003

**Fecha:** 2026-12-22 (cierre RC-003)  
**Worktree:** `C:\Users\Usuario01\TC-ERP-SAP`  
**Rama candidata:** `feature/sap-g985-import-001`  
**Commit base MVP:** `d73d42f` (MVP-HARDENING-002)  
**Commit RC-003:** (ver `artifacts/sap-g985-release-candidate-003.json` → `git.rc003Commit`)  
**Supabase prod (solo lectura):** `gpvocfptmsskgfpacadl`  
**Restricciones respetadas:** sin merge prod, sin migraciones Cloud productivas, sin flag prod, sin deploy Vercel Production.

## Dictamen ejecutivo

| Dictamen | Resultado |
|----------|-----------|
| **RELEASE-CANDIDATE-003 (QA local)** | **PASS** — perfil A/B y build (rama histórica); generador de tamaño corregido (UNBLOCK-001) |
| **READY_FOR_PRODUCTION_APPROVAL** | **No** — sin E2E ~150k en Vercel Preview + Supabase QA Cloud |
| **PREVIEW_BLOCKED** | **Sí** — ver [SAP-G985-SUPABASE-QA-PREVIEW-REQ.md](./SAP-G985-SUPABASE-QA-PREVIEW-REQ.md) |
| **Git push** | **BLOCKED** — `UrbanoTCW24` solo `pull` en `jayurbano24/TC-ERP`; cuenta `jayurbano24` sin token `gh` válido |
| **FAIL** | **No** |

**Rama candidata limpia (push):** `release/sap-g985-rc003-clean` desde `origin/main` + cherry-pick SAP (`7fe4f82`…`59d3785` → ver JSON `git.cleanBranch`).

**Siguiente gate explícito:** `PRODUCTION-RELEASE-004` (auth GitHub + Supabase QA + Preview PASS + estrés E2E tras reinicio Next).

## RC003-UNBLOCK-001 (2026-12-23)

| Fase | Estado |
|------|--------|
| 1 GitHub 403 | Diagnosticado: `gh` activo **UrbanoTCW24** (`push: false`); **jayurbano24** token inválido. Intervención: `gh auth login -h github.com` con cuenta con push |
| 2 Rama limpia | **`release/sap-g985-rc003-clean`** — 5 cherry-picks SAP sin taller/CAC/PX |
| 3 Supabase QA | No hay proyecto TC-ERP dedicado en Cloud; requisitos en doc enlazado |
| 4 Estrés / Next | Matriz tamaños `artifacts/sap-g985-rc003-size-matrix.json` (~50 MiB @ **463k filas**). Scripts: `sap-g985-rc003-next-stability.mts`, benchmark `growG985XlsxToTargetBytes`. Estabilidad 3× E2E **pendiente** (reiniciar `dev:isolated`) |
| 5–6 Push/Preview | Bloqueados por fases 1 y 3 |

### Migraciones mínimas prod (alcance G985 clásico únicamente)

**A — Importación G985 v1:** `290`, `307` (ya), **`338` (obligatorio Storage)**. No requiere `325`/`333`/`335`/`337` para cruce Integración SAP v1.  
**B — PX-OBS / publish:** `325` → `333` → `335` → `337` solo con gate PX-OBS explícito.  
**319:** no existe en repo; timeout cubierto por `325` si se adopta cadena B.

Evidencia consolidada: `artifacts/sap-g985-release-candidate-003.json`.

## 1. Cierre de rc003Blockers (HARDENING-002)

| Bloqueo | Estado RC-003 | Evidencia |
|---------|---------------|-----------|
| Perfil A (paridad finalize prod 290+307) | **CERRADO** | `scripts/qa/sap-g985-rc003-profile-parity.mts`; `artifacts/sap-g985-rc003-profile-parity.json` (`profileA.finalizeParityWithProd`, `defLen.profileA` = 11795 = prod) |
| Estrés ~50 MiB | **FAIL (RC-003)** | `growToMin` no alcanzó 50 MiB (~17 MiB @ 149k filas, `pad` máx 200). Corrida `HARDENING_STRESS_50MB=1` abortada: Next `:3001` sin respuesta tras dos E2E 149k. Ver `stress50MiB` en JSON RC-003 |
| Build aislado producción | **PASS** | `npm run build:isolated` (`.next-isolated`, perfil `isolated-qa`) |
| Vercel Preview | **PREVIEW_BLOCKED** | Sin Supabase no-prod verificable en Preview; no se usó prod como sustituto |
| Benchmark 3×150k | **Heredado** (sin re-ejecución salvo stress) | `artifacts/sap-g985-mvp-hardening-002-benchmark.json` + referencia estable `sap-g985-mvp-etl-001-e2e.json` |
| Playwright operativo SAP | **Fuera de alcance** | Smoke genérico: `test:qa:dev-local:smoke`; sin suite Playwright SAP G985 |

## 2. Benchmark (métricas instrumentadas)

### Referencia E2E 149 159 filas (MVP-ETL-001)

| Métrica | Valor |
|---------|-------|
| Filas | 149 159 |
| Bytes archivo | 16 867 056 (~16.1 MiB) |
| `process` HTTP | 92 365 ms |
| Finalize SQL (log job) | ~15 848 ms |
| Staging | 15 × 10 000 RPC |
| Coincidencias sembradas | 400 validadas |
| `serials` en respuesta `process` | **No** |

### Benchmark 3×149 159 (script Node)

| Fase | min (ms) | avg (ms) | max (ms) |
|------|----------|----------|----------|
| transfer | 2 862 | 4 300 | 6 247 |
| confirm | 2 224 | 3 161 | 4 583 |
| process | 118 851 | 161 754 | 185 175 |
| total | 185 914 | 241 709 | 277 036 |
| heap script `heapUsedMaxMb` | 314.35 | 315 | 316.2 |

**Notas:** RSS del proceso Next **no** instrumentado. En 2ª/3ª corrida el script reportó `validados/matched/totalRows` en 0 al leer job post-`process` (Next inestable); la referencia funcional sigue siendo MVP-ETL E2E. No se inventan métricas de CPU ni RSS Vercel.

### Perfil A vs B (149 159 filas, QA aislado 54331/54332)

| Perfil | `sap_job_finalize_etl` def len | E2E | `process` (ms) |
|--------|-------------------------------|-----|----------------|
| **A** prod-equivalente (290) | 11 795 | FUNCTIONAL_PASS | 113 534 |
| **B** candidato (325+337) | 10 961 | FUNCTIONAL_PASS | 116 384 |

Mismo `file_hash` SHA-256 del XLSX (`5cf653a4…`). Publish snapshot en B no invalida cruce G985 v1.

## 3. Paridad Supabase producción (lectura MCP)

### Migraciones SAP aplicadas en prod

| Versión | Nombre |
|---------|--------|
| `20261203000942` | `290_sap_g985_storage_and_etl_jobs` |
| `20261203195348` | `307_sap_sync_finalize_perf` |

**No aplicadas en prod:** `325`, `326`, `333`, `335`, `337`, `338`. Archivo `319` **no** existe en este repo; timeout de finalize en candidato viene de `325` (`statement_timeout` 300s).

### Objetos efectivos

| Objeto | Prod | Candidato Git |
|--------|------|----------------|
| `sap_import_jobs` / `sap_import_staging` | Sí | Sí |
| `sap_job_stage_batch` | def ~1 891 | Redef. en 325 |
| `sap_job_finalize_etl` | def ~11 795 | ~10 961 (325) |
| `sap_g985_publish_inventory_snapshot` | **No** | Sí (325, fix 337) |
| `sap_g985_lookup_serial` | **No** | Sí (325 + grants 335) |
| Storage `sap-imports` | INSERT/SELECT/**UPDATE/DELETE** | INSERT/SELECT (338) |

### Conjunto mínimo migraciones **producción** (importador G985 v1 ~150k)

| Orden | Migración | Obligatoriedad |
|-------|-----------|----------------|
| 1 | **290** | Ya en prod |
| 2 | **307** | Ya en prod (`sap_sync_matches_finalize`, perf sync legado) |
| 3 | **338** | **P0** alinear Storage con confirm/purge (eliminar UPDATE/DELETE authenticated) |
| 4 | **325** | **Recomendado** — `statement_timeout` 300s en `sap_job_finalize_etl`; publish PX-OBS |
| 5 | **337** | Solo si aplica cadena **333** publish; corrige `ORDER BY` sin `stg.id` |
| — | **326**, **333**, **335** | PX-OBS / catálogo obsoleto — **no** bloquean ETL v1 Integración SAP |

**Compatibilidad código viejo + esquema nuevo:** firmas RPC `sap_job_finalize_etl(uuid, boolean)` y `sap_job_stage_batch` se mantienen; UI legacy `parse-upload` + `match-batch` no depende de 338.

**Rollback PostgreSQL:** revertir Vercel **no** revierte datos/material/estados de integración; requiere backup Supabase y plan de datos (§11).

## 4. Seguridad e integridad (`confirm-upload` + 338)

| Control | Comportamiento |
|---------|----------------|
| `assertSapJobStorageFolderMatchesExpected` | Un solo objeto bajo `{userId}/{jobId}/`; rechaza rutas TUS manipuladas |
| Magic XLSX 4 bytes | Range read firmado; sin descarga completa en confirm |
| Tamaño Storage vs `file_size` | Rechazo si diverge |
| `purgeSapJobStorageFolder` | Solo tras **Validation/Business** en confirm; job debe estar `uploading` (no se invoca en `uploaded`/`completed`) |
| Alcance purge | Lista y borra solo bajo `{userId}/{jobId}/` — no otros usuarios ni jobs |
| **338** legacy | Flujo v1 usa INSERT firmado; UPDATE/DELETE eran vector de upsert — retirarlos **no** rompe lectura SELECT ni subida INSERT |

G1 **20/20 PASS** (purge T10/T15). Conflictos material/valoración: `sap-g985-mvp-hardening-002-integrity.json`.

## 5. Calidad

| Gate | Resultado | Notas |
|------|-----------|-------|
| Vitest `src/lib/sap/` | **65/65 PASS** | Re-ejecutado RC-003 |
| `npm run build:isolated` | **PASS** | Producción con `.env.isolated.qa` |
| ESLint SAP paths | **PASS** (1 warning preexistente `os-by-status`) | No introducido por G985 |
| `tsc --noEmit` | **FAIL preexistente** | `partsService`, `pxReceptionCommands`, `pxScanSubmit`, `consultaPrediagnostico` — **fuera** del diff SAP |
| Playwright | **No ejecutado** (SAP) | Smoke dev-local no cubre integración SAP |

Regresión operativa: no se re-ejecutó matriz completa taller/bodega; el diff SAP está acotado a APIs `/api/sap/import-jobs/*` y lib SAP. Riesgo de lock en tablas `series`/`service_orders` durante finalize — mismo perfil que sync SAP histórico.

## 6. RELEASE-SYNC-AUDIT-001 (Git / Vercel)

| Referencia | SHA / estado (2026-12-23) |
|------------|---------------------------|
| `origin/main` | `99428a3` (`docs(audits): consolidate CRON-01…`) |
| Rama candidata local | `feature/sap-g985-import-001` @ `d73d42f` (+ commit RC-003 pendiente push) |
| Vercel prod histórico citado | `fb4778e` — **no** asumido activo; rama incluye muchos commits no-SAP respecto a `main` |
| Remote rama SAP | Ver JSON `git.push` post-push |

**Riesgo:** la rama candidata arrastra commits de taller/CAC/PX/dev-env. Para producción se recomienda **rama limpia** (cherry-pick `d290878`…`d73d42f` + RC-003) o PR dedicado documentado — no merge automático de todo el ERP.

## 7. Vercel Preview (§9–10)

| Requisito | Estado |
|-----------|--------|
| Supabase no productivo en Preview | **No verificado / no configurado** |
| `SUPABASE_URL` ≠ `gpvocfptmsskgfpacadl` | Requerido antes de deploy Preview |
| Import ~150k en Preview | **No ejecutado** |
| `maxDuration` `process` | 300s en código |
| Límite Storage | 50 MiB bucket |

**PREVIEW_BLOCKED:** declarar hasta que exista proyecto Supabase QA + env group Preview en Vercel auditado (sin escritura a prod).

## 8. Plan de liberación productiva (resumen)

1. **Código:** commit RC-003 → push `feature/sap-g985-import-001` → PR **Draft** → Preview (solo tras desbloqueo Supabase QA).
2. **Migraciones prod (orden):** `338` → (opcional ventana) `325` → `337` si 333 aplicado → `326`/`333`/`335` si PX-OBS.
3. **Backup** Supabase pre-migración; ventana de mantenimiento para finalize largo.
4. **Feature flag:** `SAP_G985_IMPORT_V1` — activación controlada en prod tras Preview PASS.
5. **Rollback:** redeploy Vercel anterior + restauración BD si finalize publicó datos; jobs `sap_import_jobs` y evidencia Storage conservar política de no borrado en jobs completados.
6. **Primera import prod:** ventana acotada, monitoreo `sap_import_jobs`, logs Vercel, KPIs integración.

## 9. Referencias

- [SAP-G985-IMPORT-001.md](./SAP-G985-IMPORT-001.md)
- [SAP-SCHEMA-DRIFT-001.md](./SAP-SCHEMA-DRIFT-001.md)
- [SAP-G985-MVP-HARDENING-002.md](./SAP-G985-MVP-HARDENING-002.md)
- `artifacts/sap-g985-mvp-hardening-002.json`
- `artifacts/sap-g985-release-candidate-003.json`