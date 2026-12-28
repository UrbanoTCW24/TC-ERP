# TC-ERP — DB-PERF-01: Auditoría de Consultas Pesadas y Correlación de `57014`

- **Fecha:** 2026-12-07
- **Entorno de auditoría:** Solo lectura sobre código (`C:\Users\Usuario01\TC-ERP-cac-classify`), esquema/planes en Postgres aislado `tc-erp-isolated-cac` (`127.0.0.1:54432`), y correlación con evidencia productiva de ventana `2026-12-07 14:55–15:20 UTC`.
- **Política:** Cero cambios a producción, cero incrementos de `statement_timeout`, cero desactivación de RLS.

---

## 1. Veredicto sobre causalidad exacta de los dos `57014` en producción

| Campo | Estado |
|---|---|
| Eventos productivos reportados | 2 errores PostgreSQL `57014` (`canceling statement due to statement timeout`) el `2026-12-07` (`15:00:51.771 UTC` y `15:00:56.633 UTC`). |
| Causalidad exacta SQL | **`BLOCKED`** — No existe acceso de lectura directa a Supabase Logs Explorer (`SUPABASE_ACCESS_TOKEN` ausente en entorno local y `DATABASE_URL` no permite `psql` directo a `pg_stat_statements` en producción). |
| Hipótesis principal por evidencia indirecta | En la misma ventana productiva (`14:55–15:20 UTC`), los endpoints más lentos observados fueron `taller/counts` (`4,104 ms`), `audit/series_history` (`2,205 ms`), `taller/validate_prerequisites` (`1,779 ms`) y `backoffice/cac-history.tray` (`1,153 ms`), mientras CAC clasificaba `TC-100034..TC-100039` sin errores. |

### Query recomendada para desbloquear `57014` en Supabase Logs Explorer

```sql
select
  timestamp,
  event_message,
  parsed.sql_state_code,
  parsed.user_name,
  parsed.application_name,
  parsed.query
from postgres_logs
cross join unnest(metadata) as m
cross join unnest(m.parsed) as parsed
where parsed.sql_state_code = '57014'
  and timestamp >= '2026-12-07T14:55:00Z'
  and timestamp <= '2026-12-07T15:20:00Z'
order by timestamp asc;
```

---

## 2. Auditoría de las 5 consultas / flujos pesados objetivo

### 2.1 `public.count_workshop_os_all_tabs()` (`GET /api/v1/workshop/counts`) — **HALLAZGO P0**

- **Evidencia productiva:** `4,104 ms` en ventana incidente.
- **Evidencia aislada (`127.0.0.1:54432`, tabla casi vacía):** `Execution Time: 168.794 ms`, `Buffers: shared hit=1235` (en frío) / `29.461 ms`, `1,374 buffers` (en caliente).
- **Causa raíz SQL verificada en `pg_get_functiondef('public.count_workshop_os_all_tabs()')`:**
  1. Ejecuta **8 subconsultas independientes** sobre `public.series` con `WHERE current_status::text = '...'`. El cast `::text` sobre el enum `series_status` **invalida el índice B-tree existente `idx_series_status_so (current_status, service_order_id)`**, forzando **8 sequential scans completos** sobre `public.series` (~220k filas en producción = ~1.76M lecturas por llamada).
  2. La pestaña `'scraps'` invoca la función `NOT public.series_os_has_scrap_box(s.service_order_id)` fila por fila.
  3. La pestaña `'listo'` ejecuta un `EXISTS` correlacionado contra `public.erp_audit_logs (record_id = s.id::text AND action IN (...))` por cada serie `in_central_warehouse`.
- **Consumidores en código (`src/`):**
  - `src/app/api/v1/workshop/counts/route.ts`
  - `src/lib/database/workshop.ts`
  - `src/modules/kpi-sync/server/syncPipelineWip.ts`
  - `src/modules/workshop/server/workshopTasksService.ts`
- **Remediación recomendada (fase dedicada Taller, fuera de este hotfix CAC):**
  - Reescribir `count_workshop_os_all_tabs()` en **un solo escaneo agregado** (`FILTER (WHERE current_status = 'in_workshop'::series_status)`) sin `::text` para habilitar `Index Only Scan` sobre `idx_series_status_so`.
  - Reemplazar `series_os_has_scrap_box(...)` por `NOT EXISTS` set-based o `LEFT JOIN`.
  - Evaluar caché corto (`5–10 s`) o `stale-while-revalidate` en el endpoint de conteos de pestañas.

### 2.2 `audit / series_history` (`GET /api/v1/audit/series-history`) — **HALLAZGO P1**

- **Evidencia productiva:** `2,205 ms`.
- **Causa raíz verificada en `src/shared/infrastructure/audit/seriesHistoryServer.ts`:**
  - Ejecuta **5–6 viajes secuenciales** a PostgREST por solicitud (`series` seeds -> `series` siblings -> `service_orders` -> `cac_tray_units` -> `sap_transfer_documents` -> chunks de `erp_audit_logs` con `.in('record_id', ...)`).
  - Mezcla UUIDs y textos (`guide_number`, `sap_document_number`) en `auditRecordIds` sobre `erp_audit_logs.record_id`.
- **Remediación recomendada:** Consolidar las lecturas de contexto en paralelo (`Promise.all`) o en una RPC read-only acotada con índice compuesto `(record_id, created_at DESC)` en `erp_audit_logs`.

### 2.3 `taller / validate_prerequisites` (`GET /api/v1/workshop/validate-prerequisites`) — **HALLAZGO P1**

- **Evidencia productiva:** `1,779 ms`.
- **Causa raíz verificada en `src/app/api/v1/workshop/validate-prerequisites/route.ts`:**
  - Ejecuta en secuencia: `expandSeriesIdsToEquipmentSiblings` -> bucle secuencial `for (const chunk of chunkIds(seriesIds))` consultando `public.series` -> `loadWorkshopCompletionBySeries(db, seriesIds)` (consultas de historial de etapas por lote de series).
- **Remediación recomendada:** Ejecutar los chunks con `Promise.all` (concurrencia acotada) y verificar índice en `erp_audit_logs (record_id, action)`.

### 2.4 `backoffice / cac-history.tray` (`GET /api/backoffice/cac-history/tray`) — **HALLAZGO P1**

- **Evidencia productiva:** `1,153 ms`.
- **Causa raíz verificada en esquema `public.cac_tray_units`:**
  - La tabla mantiene **13 índices** (incluyendo 2 índices `GIN`: `idx_cac_tray_search` con `gin_trgm_ops` e `idx_cac_tray_serials`), que penalizan cada `UPSERT` durante clasificación CAC y amplían el working set de memoria.
  - Además, `includeSapValidation` (activo por defecto salvo `includeSap=0`) añade cruces adicionales de validación SAP en cada página.
- **Remediación parcial aplicada en `318`:** Se consolidaron los 4–5 `SELECT`s por OS dentro de `upsert_cac_tray_unit_from_os` a **1 solo CTE** (reduciendo carga de escritura durante clasificación CAC). Para lectura, evaluar `includeSap=0` en carga inicial de tabla y revisión de índices redundantes (`idx_cac_tray_active_status` vs `idx_cac_tray_status`).

### 2.5 `public.dispatches` — **HALLAZGO P2**

- **Índices actuales en `127.0.0.1:54432`:** Solo 3 índices (`dispatches_pkey`, `idx_dispatches_batch`, `idx_dispatches_box`).
- **Brecha:** No existen índices por fecha/estado (`created_at DESC`, `status`) para listados históricos o filtros por rango temporal.
- **Remediación recomendada:** Auditar queries reales de `/api/dispatch-batches` y `/api/v1/parts/dispatches` en producción antes de crear índices parciales específicos.

---

## 3. Hallazgo transversal de amplificación de escritura en `public.service_orders`

En la inspección de `pg_indexes` sobre `public.service_orders` se detectaron **22 índices activos**, incluyendo **8 índices solapados sobre `main_serial` / `main_serial_normalized`**:
- `idx_service_orders_main_serial`
- `idx_service_orders_main_serial_upper`
- `idx_service_orders_main_serial_upper_trim`
- `idx_so_main_serial_equipment_normalized`
- `idx_so_main_serial_normalized`
- `idx_so_main_serial_normalized_eq`
- `idx_so_main_serial_normalized_open`
- `uniq_service_orders_active_main_serial`

**Recomendación (fase independiente, post-estabilización):** Medir `pg_stat_user_indexes.idx_scan` en producción durante 14 días y retirar con `DROP INDEX CONCURRENTLY` los índices con `idx_scan = 0` para reducir amplificación de escritura en `service_orders`.

---

## 4. Veredicto `DB-PERF-01`

- **Auditoría de las 5 consultas y hallazgos accionables:** **PASS** (con hallazgo P0 demostrado en `count_workshop_os_all_tabs()`).
- **Atribución exacta del SQL de los 2 `57014` productivos (`15:00:51.771` y `15:00:56.633 UTC`):** **`BLOCKED`** hasta obtener exportación de Supabase Logs Explorer con la consulta de la Sección 1.
