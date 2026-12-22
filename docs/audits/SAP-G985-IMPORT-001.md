# SAP-G985-IMPORT-001 — Auditoría

**Fecha G0:** 2026-12-21  
**Fecha G1:** 2026-12-22  
**Fecha MVP-ETL-001:** 2026-12-22  
**Rama G1:** `feature/sap-g985-import-001` en worktree `C:\Users\Usuario01\TC-ERP-SAP`, base `d290878` (G1-REWORK-001).  
**Árbol original:** `fix/dev-env-001` conserva los cambios ajenos sin commit.  
**DEV-STARTUP-001:** preservado. `npm run dev` no se modificó.  
**Producción:** solo lectura de esquema vía Supabase MCP (2026-12-22). Sin `apply_migration`, sin RPC mutantes, sin escrituras, sin push, sin deploy.

## Dictamen ejecutivo (G0 + G0.1 + G1 controlado)

| Gate | Dictamen | Nota |
|------|----------|------|
| G0 | **APPROVED_WITH_CONDITIONS** | Diagnóstico aceptado 2026-12-22 |
| G0.1 Git | **PASS** | Worktree `TC-ERP-SAP` @ `e27e4cd`; sin reset/clean/stash |
| G0.1 Esquema | **DRIFT — BLOCKED para G2+ ETL/publicación en prod** | Prod solo tiene SAP `290` + `307`; faltan `319`/`325`/`333` y tablas/RPC PX |
| G1 (G1-REWORK-001) | **PASS_WITH_OBSERVATIONS** (18/20) | Cert `artifacts/sap-g985-import-001-g1-cert.json`; fallan **G1-T10**, **G1-T15** (Storage aislado) |
| MVP-ETL-001 | **FUNCTIONAL_PASS** | E2E 149 159 filas + cruce 400 series sembradas; ver sección MVP |

G2–G8 siguen sin autorización explícita. MVP-ETL-001 no sustituye G0.1 ni despliegue en prod.

## Dictamen G0

El repositorio ya tiene un flujo parcial Storage + ETL, pero **la pantalla de Integración SAP no lo usa para el cruce**. Después de subir el Excel a Storage, la UI pide a Vercel que parsee el archivo completo y devuelva todas las series al navegador. Ese es el fallo de carga que hay que corregir en los gates siguientes.

G0 quedó aprobado con condiciones el 2026-12-22. G1 se ejecutó después del aislamiento Git. G2 no se inicia hasta nueva aprobación.

## Ubicación del módulo

La aplicación que corre es la raíz del repo (`src/`), no `web/`.

| Pieza | Ruta |
|-------|------|
| UI | `src/app/(erp)/integracion-sap/page.tsx` |
| Preparar job | `POST /api/sap/import-jobs/prepare` |
| Procesar ETL | `POST /api/sap/import-jobs/[jobId]/process` (`maxDuration = 300`) |
| Parseo legacy | `POST /api/sap/parse-upload` (`maxDuration = 120`) |
| Cruce por lotes | `POST /api/sap/match-batch` |
| Sync | `POST /api/sap/sync-matches` |
| Servicio | `src/lib/sap/sapEtlJobService.ts` |
| Parser | `src/lib/sap/parseSapUploadFile.ts` (SheetJS `xlsx`, carga completa) |
| Carga Storage | `src/lib/sap/sapStorageUpload.ts` (TUS propio, no `tus-js-client`) |
| Authz SAP | `requireSapPrivilegedApi` → roles `admin`, `supervisor` |

`web/src` conserva copias. El diseño se adapta a `src/`.

## Flujo actual de la UI

1. Si el archivo pesa más de 4 MB, `prepare` crea el job y una URL firmada.
2. El navegador sube a `sap-imports`.
3. La UI llama `POST /api/sap/parse-upload` con `{ jobId }`.
4. El servidor descarga el XLSX, lo parsea entero y responde `serials`, `materials` y `valuations`.
5. El navegador cruza en lotes de 600–800 series contra `/api/sap/match-batch` y luego `/api/sap/sync-matches`.
6. El checkpoint vive en `sessionStorage`. Recargar la pestaña no recupera el job desde `sap_import_jobs`.

En el flujo **legacy**, la página sigue sin llamar `process`. En **G985 v1** (`SapG985DirectUploadPanel`), tras `confirm-upload` se invoca `POST .../process` y el navegador no recibe las series.

## Causa raíz del fallo de carga

Hay tres límites que el flujo vivo sigue cruzando:

1. **Vercel no debe recibir el Excel.** El body por defecto es 4.5 MB. Un G985 habitual pesa 7–10 MB. La UI evita el multipart solo cuando el archivo supera 4 MB; archivos menores siguen yendo a `/api/sap/parse-upload`.
2. **El parseo ocurre dentro de la función.** `parseSapFileFromImportJob` descarga el blob y `XLSX.read` materializa el libro completo. `parse-upload` corta a los 120 s. La respuesta con ~150 000 series y dos mapas puede acercarse o superar el límite de respuesta de 4.5 MB.
3. **El cruce lo orquesta el navegador.** Cientos de `match-batch` dependen de que la pestaña siga abierta. Cerrar el navegador interrumpe la importación.

Un segundo fallo, ya documentado en SAP-02, aparece si se usa el ETL: `sap_job_finalize_etl` cancelaba por `statement_timeout` (57014). El repo contiene `319` y la redefinición en `325` con timeout local de 300 s. **G0.1 confirmó que producción sigue sin `319`/`325`/`333`** (ver abajo).

## Límites

| Recurso | Límite vigente | Relación con G985 |
|---------|----------------|-------------------|
| Vercel body | 4.5 MB por defecto; 20 MiB solo en beta con Fluid + 4 GB | 7–10 MB no cabe en el body |
| Vercel duración | 300 s por defecto; Pro/Enterprise hasta 800 s | `process` declara 300 s; `parse-upload` declara 120 s |
| Vercel memoria | 2 GB / 1 vCPU por defecto; hasta 4 GB / 2 vCPU en Pro | SheetJS carga el libro entero |
| App | `SAP_PARSE_UPLOAD_MAX_BYTES` = 20 MB | Rechaza el objetivo de 50 MB |
| Bucket `sap-imports` | privado, 50 MB (migración 290; preflight prod 2026-12-07) | Alineado con el objetivo de 50 MB |
| Supabase Storage | Free: 50 MB por archivo. Pro: hasta 500 GB | El tope operativo lo fija el bucket, no el plan, si el plan es Pro |
| TUS | fragmentos de 6 MB; URL de subida válida 24 h | El cliente actual ya usa 6 MB |

El plan exacto de Vercel y de Supabase de este proyecto no se reconsultó en este G0. Los límites de arriba son los publicados por cada proveedor.

## Tablas, RPC y Storage

| Objeto | Rol |
|--------|-----|
| `sap_import_jobs` | Job persistente: estado, lote, hash, ruta, métricas, bitácora. RLS de lectura propia o admin/supervisor. |
| `sap_import_staging` | PK `(job_id, serial_normalized)`. Solo `material` y `valuation`. |
| `sap_job_stage_batch` | UNNEST por lote. `ON CONFLICT` conserva el primer material/valoración. |
| `sap_job_finalize_etl` | Cruce set-based, sync, y publicación del snapshot. Idempotente si el job ya está `completed`. |
| `sap_g985_serial_inventory` | Snapshot publicado, PK `serial_normalized`. Lo usa PX-OBS-001 vía `sap_g985_lookup_serial`. |
| `sap_uploads` / `sap_validation_sessions` | Historial y sesión activa de validación. |
| Bucket `sap-imports` | Políticas: la carpeta raíz debe ser `auth.uid()`. |

Índices de cruce: `idx_series_active_serial_normalized` y slots `s2`/`s3`/`s4`. Jobs: `(created_by, created_at DESC)` y `(status, updated_at DESC)`.

No hay cola SAP ni runner aparte. El cron existente `outbox-publish` drena `outbox_event` y no procesa G985. `sap_import_jobs` ya es el registro durable; le faltan lease, intento y worker.

## Campos, clave y semántica

El parser exige: Material, Texto breve de material, Número de serie, Centro, Almacén, Lote, Status del sistema, Lote de stock.

No exige ni persiste: Modificado el, Modificado por, Creado el, Autor.

Series y materiales se normalizan a texto. `normalizeSerial` evita expandir pseudo-científicos de Excel.

La clave de staging actual es la serie. Eso elimina filas solo porque la serie se repite. El archivo operativo del 2026-12-07 tenía 141 503 filas, 141 497 series únicas y 6 duplicados exactos. La regla vigente de publicación (`333`) rechaza una serie repetida con material o valoración distinta, y colapsa duplicados exactos con `DISTINCT ON`.

La valoración de negocio sale de Lote / Lote de stock (`VALORADO` / `NOVALORAD`). Status del sistema (`ALMA`) no es valoración. El diseño no debe reescribir valoración fuera de esa regla.

Semántica actual:

- El G985 se trata como foto completa del inventario SAP para el cruce.
- `sap_g985_publish_inventory_snapshot` hace `TRUNCATE` y vuelve a insertar. El catálogo anterior desaparece durante esa sentencia, con lock `ACCESS EXCLUSIVE`.
- `p_reset_unmatched = true` marca `Sin Coincidencia` las OS no despachadas que no cruzaron. Eso no borra la serie; cambia el estado de integración.
- No hay que cambiar esa semántica sin aprobación. El diseño nuevo debe mantener consultable el snapshot anterior hasta que la publicación validada confirme.

## Dependencias funcionales

El snapshot G985 alimenta:

- Integración SAP y consultas de serie.
- PX-OBS-001 (`sap_g985_lookup_serial`, recepción obsoleta).
- Bodega obsoleto, que además tiene un catálogo reducido propio y no debe exigir el G985 completo.
- Material y valoración en `series`, usados por despacho, bodega, taller y pre-diagnóstico.

Recepción, pre-diagnóstico, taller, bodega, despacho, materiales, valoración y obsoletos deben conservar sus reglas. Este G0 no las modifica.

## Brechas frente al objetivo

| Requisito | Estado actual |
|-----------|----------------|
| Vercel no recibe el Excel | Parcial: la subida grande va a Storage; el parseo y la respuesta siguen en Vercel |
| `tus-js-client` | No está en `package.json`. Hay un cliente TUS propio |
| Ruta org / centro / import_id | Ruta actual `{userId}/{jobId}/{file}`. El job no guarda organización ni centro |
| Sin sobrescritura | `upsert: true` y `x-upsert: true` |
| Hash verificado en servidor | Se calcula después de descargar, dentro del parseo que devuelve las series |
| Cola, lease, reintentos | Job durable sí; lease y worker no |
| Staging con los 12 campos | Solo serie, material, valoración |
| Lotes de 1 000 | El ETL usa 10 000 |
| Catálogo anterior activo | `TRUNCATE` del snapshot publicado |
| UI de progreso, historial y reanudación | Log local y checkpoint en `sessionStorage` |
| Authz estricta en `prepare` y `parse-upload` | Usan `logOnlyRoleCheck`, no `requireSapPrivilegedApi` |

## Evidencia de código revisada

- `src/app/(erp)/integracion-sap/page.tsx` — `parseSapUploadViaApi` y `runSapMatchingPipeline`
- `src/app/api/sap/parse-upload/route.ts`
- `src/app/api/sap/import-jobs/prepare/route.ts`
- `src/app/api/sap/import-jobs/[jobId]/process/route.ts`
- `src/lib/sap/sapEtlJobService.ts`, `parseSapUploadFile.ts`, `sapStorageUpload.ts`, `sapUploadLimits.ts`
- `supabase/migrations/290_sap_g985_storage_and_etl_jobs.sql`
- `supabase/migrations/319_sap_job_finalize_etl_statement_timeout.sql`
- `supabase/migrations/325_px_obsolete_sap_validation.sql`
- `supabase/migrations/333_px_obs_corrections.sql`
- `docs/audits/TC-ERP-SAP-01-G985-PROCESSING.md`
- `docs/audits/TC-ERP-SAP-02-FINALIZE-TIMEOUT.md`
- Límites públicos de Vercel Functions y Supabase Storage, consultados el 2026-12-21

No se ejecutó SQL de escritura en G0.

---

## G0.1 — Aislamiento Git

**Dictamen:** `PASS`  
**Fecha:** 2026-12-22

| Comando / evidencia | Resultado |
|---------------------|-----------|
| Base `e27e4cd` | Contiene `290_sap_g985_storage_and_etl_jobs`, `prepare`, `sapStorageUpload.ts`, UI Integración SAP |
| `git worktree list` | `C:\Users\Usuario01\TC-ERP-SAP` → rama `feature/sap-g985-import-001` @ `e27e4cd` |
| Árbol original `fix/dev-env-001` | Cambios ajenos sin commit; **ningún diff SAP tracked** en el árbol raíz al aislar |
| `process` + migración `319` | Existen en el árbol raíz como **untracked**; **no** están en `e27e4cd` ni eran requisito de G1 transferencia |
| Operaciones prohibidas | No se usó reset, clean, stash ni descarte de cambios ajenos |

**Dependencia declarada:** para parity ETL/publicación con Git (`325`/`333`), producción debe aplicar migraciones pendientes en un gate posterior con aprobación explícita. G1 transferencia no las requiere.

---

## G0.1 — Verificación de esquema (solo lectura)

**Proyecto Supabase productivo:** `gpvocfptmsskgfpacadl` (TC-ERP).  
**Dictamen:** `DRIFT` entre Git (`src/` + `supabase/migrations`) y productivo.

### Migraciones SAP relevantes

| Migración (nombre Git) | En Git (`supabase/migrations`) | En prod `schema_migrations` |
|------------------------|--------------------------------|-----------------------------|
| `290_sap_g985_storage_and_etl_jobs` | Sí (en `e27e4cd`) | Sí (`20261203000942`) |
| `307_sap_sync_finalize_perf` | Sí | Sí (`20261203195348`) |
| `319_sap_job_finalize_etl_statement_timeout` | Sí (untracked en raíz; no en `e27e4cd`) | **No** |
| `325_px_obsolete_sap_validation` | Sí | **No** |
| `333_px_obs_corrections` | Sí | **No** |
| `326_sap_obsolete_catalog_upload` | Sí | **No** |
| `335_px_obs_grants_lookup` | Sí | **No** |

No hay migraciones posteriores a `307` aplicadas en prod cuyo nombre contenga `sap` o `px_obs`.

### Objetos efectivos en productivo

| Objeto | Productivo (2026-12-22) | Git esperado tras `325`/`333` |
|--------|-------------------------|-------------------------------|
| `sap_import_jobs` + RLS | Existe (290) | Igual |
| `sap_import_staging` | PK `(job_id, serial_normalized)` | Igual hasta G3 RAW por `row_number` |
| `sap_job_stage_batch` | Existe (`def_len` 1891) | Redefinido en `325` |
| `sap_job_finalize_etl` | Existe (`def_len` 11795); **sin** `set statement_timeout`, **sin** llamada a `sap_g985_publish` | `325`: timeout 300s + publish |
| `sap_g985_publish_inventory_snapshot` | **No existe** | `325`/`333` |
| `sap_g985_lookup_serial` | **No existe** | `325`/`335` |
| `sap_g985_serial_inventory` | **No existe** (consulta `COUNT` falla `42P01`) | `325` |
| Bucket `sap-imports` | Privado, `file_size_limit` = 52 428 800 (50 MiB) | Alineado con diseño G1 |
| Policies Storage `sap_imports_*` | `INSERT`, `SELECT`, `UPDATE`, `DELETE` | `UPDATE` sigue vigente (propuesta G1 de retirarla no aplicada) |
| `statement_timeout` sesión MCP | `120000` ms (2 min) default BD | `319`/`325` fijan 300s **a nivel función** (no aplicado en prod) |

### Ambiente aislado local

Re-ejecución del script `scripts/qa/sap-g985-g01-schema-readonly.mjs` contra `127.0.0.1:54332` (2026-12-22): **`ECONNREFUSED`** — stack aislado apagado. La certificación G1 previa usó ese ambiente cuando estaba activo; no sustituye la comparación prod anterior.

### Vercel (plan contratado)

No se reconsultó el dashboard de Vercel en esta sesión. Límites de código vigentes: `parse-upload` `maxDuration = 120`, `process` `maxDuration = 300`, body HTTP 4.5 MiB (público Vercel). **Pendiente:** confirmar plan (Pro/Enterprise), Fluid Compute y límites efectivos del proyecto desplegado.

### Comparación Git ↔ prod — resumen

1. **Cola/jobs y Storage G985 base:** alineados (`290`).
2. **ETL endurecido + snapshot PX:** solo en Git; **prod opera versión `307` sin inventario publicado ni lookup**.
3. **G1 en prod:** el flujo nuevo sigue detrás de flag y no desplegado; el riesgo inmediato sigue siendo el camino legacy `parse-upload`.

---

## G1 — G1-REWORK-001 (2026-12-22)

**Dictamen G1:** `FUNCTIONAL_BLOCKED` — realineación de código completada; matriz G1-T01–T20 **no ejecutada** porque Docker/Supabase aislado (`127.0.0.1:54332`) no estuvo disponible en esta sesión.  
**Evidencia funcional pendiente:** `artifacts/sap-g985-import-001-g1-cert.json` (script actualizado: `scripts/qa/sap-g985-import-001-g1-cert.mts`).  
**Drift de esquema:** [SAP-SCHEMA-DRIFT-001.md](./SAP-SCHEMA-DRIFT-001.md) (incidencia independiente).

### Cambios de realineación

| Área | Entrega |
|------|---------|
| TUS | UI v1 usa `uploadSapFileToStorage` (6 MiB, reanudación HEAD). Eliminados `sapG985DirectUpload.ts` y `tus-js-client`. |
| `confirm-upload` | Metadatos Storage (`storage.objects` / list) + tamaño; **sin** descarga XLSX, ZIP ni SHA-256. |
| Estados | Respuesta explícita: `transfer_completed`, `content_validated: false`, `file_processed: false`, `catalog_published: false`. `file_hash` vacío en G1. |
| Authz | `requireSapPrivilegedApi` en `prepare`, `parse-upload`, jobs v1, `match-batch`, `sync-matches` y lecturas SAP que usaban `logOnlyRoleCheck`. |
| Flag | Apagado por defecto; bloqueado si `VERCEL_ENV=production`. Sin `process` / finalize / publish. |

SQL propuesto policy Storage UPDATE — **no aplicado:** [SAP-G985-IMPORT-001-G1-SQL-PROPUESTA.md](../architecture/SAP-G985-IMPORT-001-G1-SQL-PROPUESTA.md).

### Matriz G1-T01–T20 (script listo)

| ID | Intención |
|----|-----------|
| T01–T02 | XLSX ~7 / ~10 MiB, transferencia + confirm |
| T03 | **149 159 filas** — solo transferencia (no procesamiento) |
| T04–T05 | Interrupción y reanudación TUS |
| T06 | Recarga → `GET` job |
| T07–T08 | Sin rol / sin sesión |
| T09 | Job ajeno |
| T10 | Ruta Storage manipulada en metadata TUS |
| T11 | Sobrescritura |
| T12 | Confirm idempotente |
| T13–T14 | Job inexistente / sobre límite |
| T15 | Firma TUS inválida |
| T16–T18 | Body Vercel pequeño; confirm rápido; sin serials |
| T19 | Catálogo intacto |
| T20 | Corrupto transferido, **no** validado |

### Checks automáticos (esta sesión)

| Check | Resultado |
|-------|-----------|
| Vitest G985/G1 (`sapG985*`, `sapStorageUpload`) | **17/17 PASS** |
| ESLint archivos G1 rework | Ejecutado (sin errores reportados al cierre) |
| `tsc --noEmit` repo completo | **Omitido** — errores preexistentes ajenos; sin regresión en tests unitarios G1 |
| Certificación funcional T01–T20 | **BLOCKED** — Docker daemon no respondió |

### Recuperación QA

1. Iniciar Docker Desktop.
2. `npx supabase start --workdir .supabase-isolated-work` (sin reset salvo autorización).
3. `SAP_G985_IMPORT_V1=1` + `npm run dev:isolated` (puerto **3001**).
4. `npx tsx scripts/qa/sap-g985-import-001-g1-cert.mts`.

G2–G8 no autorizados. Sin escrituras ni migraciones en producción.

---

## MVP-ETL-001 — Importación funcional G985 (~150k)

**Dictamen:** `FUNCTIONAL_PASS` (QA aislado `tc-erp-isolated-verify`, 2026-12-22).  
**Alcance:** reutilizar motor ETL existente (`processSapImportJobEtl`, `sap_job_stage_batch`, `sap_job_finalize_etl`); sin segundo motor, sin cola nueva, sin Redis, sin deploy/push/flag prod.

### Flujo v1 certificado

| Paso | Implementación |
|------|----------------|
| Selección XLSX | UI `SapG985DirectUploadPanel` |
| `prepare` | Job + token Storage |
| Transferencia | TUS resumable (script E2E) / `uploadSapFileToStorage` en UI |
| `confirm-upload` | Solo metadatos (G1) |
| `POST .../process` | Parseo servidor + SHA-256 + staging 10 000 + finalize |
| Respuesta HTTP | Solo métricas del job; **sin** array `serials` |
| Legacy | `page.tsx` sigue en `parse-upload` + `match-batch` |

### Archivos tocados (MVP)

| Archivo | Cambio |
|---------|--------|
| `src/app/api/sap/import-jobs/[jobId]/process/route.ts` | Puerto desde repo principal; gate `SAP_G985_IMPORT_V1`, auth SAP, audit |
| `src/lib/sap/assertSapServerServiceRole.ts`, `sapImportAudit.ts` | Soporte servidor |
| `src/lib/sap/parseSapUploadFile.ts` | `assertSapSerialIndexConsistency` — bloquea material/valoración contradictoria por serie |
| `src/lib/sap/parseSapUploadFile.conflict.test.ts` | Regresión conflictos |
| `src/lib/sap/sapEtlJobService.ts` | Conserva objeto Storage post-ETL |
| `src/app/(erp)/integracion-sap/_components/SapG985DirectUploadPanel.tsx` | Tras confirm → `process`; estado COMPLETED |
| `scripts/qa/sap-g985-mvp-etl-001-e2e.mts` | Cert E2E + benchmark |
| `supabase/migrations/337_sap_g985_publish_snapshot_no_stg_id.sql` | Corrige `ORDER BY stg.id` inexistente (regresión `333` en esquema candidato) |

### Certificación E2E (representativo 149 159 filas)

**Artefacto:** `artifacts/sap-g985-mvp-etl-001-e2e.json` (corrida completa 2026-12-22T23:22:16Z).

| Métrica | Valor |
|---------|-------|
| Filas / series únicas | 149 159 / 149 159 (0 duplicados exactos en sintético) |
| Tamaño archivo | 16 867 056 B (~16.1 MiB) |
| Generación XLSX (QA) | 27 816 ms |
| `prepare` | 1 099 ms |
| Transferencia TUS | 3 735 ms (3 fragmentos 6 MiB) |
| `confirm-upload` | 1 060 ms |
| `process` (total HTTP) | 92 365 ms |
| Parseo + staging (log job) | ~63 s (15 lotes × `sap_job_stage_batch`) |
| Finalize SQL (`sap_job_finalize_etl`) | ~15.8 s |
| Tiempo E2E script | 160 879 ms |
| Series TC sembradas / validadas | 400 / 400 (`sap_status = Validado`, material `1005749`) |
| Sin coincidencia (equipos activos) | 0 (esperado: sin OS fuera del seed) |
| SHA-256 | `5cf653a4600d6861ad736a5a8d8fdda157127aa083a607f318777fa8ce748ede` |
| Respuesta con `serials` | No |

**Conciliación:** `matched_series_count` = `validados_count` = 400; `staged_serials` = `unique_serials` = 149 159; job `completed`; integración reflejada en `series` (no solo flag de job).

**Pruebas unitarias:** `parseSapUploadFile.conflict.test.ts` + `sapEtlJobService.test.ts` — 6/6 PASS.

### Esquema A vs B (comportamiento cruce clásico)

| Perfil | Migraciones | Cruce clásico Integración SAP | Notas MVP |
|--------|-------------|-------------------------------|-----------|
| **A — prod actual** | `290` + `307` | `sap_job_finalize_etl` sin snapshot PX (`325`/`333` ausentes) | Migraciones extra **no** requeridas para el cruce serie/OS/material/valoración |
| **B — candidato Git completo** | hasta `333`+ | Finalize llama `sap_g985_publish_inventory_snapshot` | **333** referenciaba `stg.id` (tabla sin `id`) → finalize fallaba; **`337`** corrige ORDER BY. Timeout finalize: `325` fija 300s en función (prod sin `319` usa timeout sesión 2 min — riesgo SAP-02 en prod grande) |

No se aplicaron migraciones en producción. QA aislado recibió `337` vía SQL directo en la corrida; `supabase:isolated:reset` futuro debe incluir el archivo en `supabase/migrations/`.

### Bloqueos residuales (fuera de MVP funcional)

| Ítem | Estado |
|------|--------|
| G1-T10 / G1-T15 | Siguen fallando en Storage aislado |
| `dev:isolated` | Sobrescribe `.env.isolated.qa` sin `SAP_G985_IMPORT_V1`; exportar variable antes de arrancar Next |
| Memoria pico Vercel/local | No instrumentado en esta corrida (medir en G2 si se exige) |
| Flag prod / deploy | No habilitado (restricción cumplida) |

**Optimización:** detenida aquí hasta nueva autorización (dictamen MVP cumplido).
