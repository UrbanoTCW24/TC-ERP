# TC-ERP — CAC-CLASSIFY-HOTFIX-01 (Performance Recovery P0)

- **Fecha:** 2026-12-07
- **Rama / Worktree:** `fix/cac-classify-structured-failure` (`C:\Users\Usuario01\TC-ERP-cac-classify`)
- **Entorno de certificación:** Stack aislado `tc-erp-isolated-cac` (API `http://127.0.0.1:54431`, Postgres `127.0.0.1:54432`, Web `http://127.0.0.1:3002`).
- **Política de alcance:**
  - **AUTORIZADO:** FASE 3 (`CAC-PERF-01` a `CAC-PERF-05`, `DB-PERF-01`) y FASE 5 (QA aislado **G01–G21**).
  - **CANCELADO:** Bypass LAB en CAC (`CAC_LAB_VALIDATION_MODE=DEGRADED`) — FASE 1 demostró **0 dependencias** directas o indirectas entre clasificación CAC y LAB (`ont_runs`, `lab_certification_runs`, `validation_number`, `lab_releases`).
  - **NO EJECUTADO EN PRODUCCIÓN:** Cero cambios, migraciones o despliegues en producción.

---

## 1. Diagnóstico raíz (Basado en evidencia)

1. **Seq Scan en búsqueda de series activas (`CAC-PERF-02`):**
   - `public.series_active_service_order` y `public.classify_equipment_batch_tx_validated_write` evaluaban `public.normalize_equipment_serial(s.serial_number) = v_norm` en lugar de la columna normalizada e indexada `s.serial_normalized` (`idx_series_serial_normalized_active_lookup`) y `so.main_serial_normalized` (`idx_so_main_serial_normalized_open`).
   - En baseline (`EXPLAIN ANALYZE`), `series_active_service_order` tomaba **`11.259 ms` (`136` buffers)** por serie. Multiplicado por 4 series (S1–S4) × 50–100 equipos, degradaba linealmente el lote.
2. **Exceso de round-trips HTTP/RPC (`CAC-PERF-03`):**
   - `CLASSIFY_EQUIPMENT_RPC_CHUNK_SIZE = 1` y `CLASSIFY_MAX_CONCURRENCY = 3` disparaban **50–100 llamadas RPC independientes** por lote, multiplicando latencia de red, overhead de transacción y eventos `equipment.batch_classified` (`1` por equipo en lugar de `1` por sub-lote).
   - **Auditoría de transporte dual:** Verificado en `src/app/(erp)/produccion/backoffice/operation/persistEquipmentOnComplete.ts` (L138–L178) que `createServiceOrders` solo se ejecuta en el branch legacy cuando `updatedGuideId` es nulo; nunca hay fallback post-commit tras `classifyEquipmentBatch`.
3. **Consultas repetidas por OS en `upsert_cac_tray_unit_from_os` (`CAC-PERF-04`):**
   - Ejecutaba 4–5 `SELECT`s separados sobre `public.series WHERE service_order_id = p_os_id` por cada OS clasificada.

---

## 2. Cambios implementados (por archivo)

| Archivo | Cambio | Propósito |
|---|---|---|
| `supabase/migrations/318_cac_classify_perf_setbased_and_tray.sql` | Reescribe `series_active_service_order` y validaciones internas de `classify_equipment_batch_tx_validated_write` para usar `s.serial_normalized` y `so.main_serial_normalized`; consolida `upsert_cac_tray_unit_from_os` a **1 solo CTE** sobre `public.series`; preserva 100% de `GET STACKED DIAGNOSTICS` (`317`) y `REVOKE ALL`. | `CAC-PERF-02` + `CAC-PERF-04` |
| `docs/audits/TC-ERP-MIGRATION-VERSION-REGISTRY.md` | Reserva versión `318`. | Integridad ledger |
| `src/modules/sap-transfer/infrastructure/rpc/classify-equipment-batch-chunk.ts` | Actualiza `CLASSIFY_EQUIPMENT_RPC_CHUNK_SIZE` de `1` a `10` (Config C empírica). | `CAC-PERF-03` |
| `src/modules/sap-transfer/infrastructure/rpc/classify-equipment-batch-runner.ts` | Actualiza `CLASSIFY_MAX_CONCURRENCY` de `3` a `2`; reconciliación segura para chunks de 1 y N equipos en timeout (solo lectura, sin doble escritura); preserva `correlationId` y errores parciales. | `CAC-PERF-03` |
| `src/modules/sap-transfer/infrastructure/rpc/classify-equipment-batch-chunk.test.ts` | Actualiza cobertura unitaria para Config C (`chunk=10`). | QA Unit |
| `src/modules/sap-transfer/infrastructure/rpc/classify-equipment-batch-runner.test.ts` | Actualiza y agrega pruebas para chunks de 10, concurrencia máx. 2, corte de olas y errores parciales intra-chunk. | QA Unit |

---

## 3. Benchmark BEFORE vs AFTER (`tc-erp-isolated-cac`)

### 3.1 Impacto solo SQL (Migración `318`, mismo runner `chunk=1, conc=3`)

| Tamaño lote | BEFORE (`totalMs`) | AFTER `318` (`totalMs`) | Mejora | Errores | Duplicados |
|---|---:|---:|---:|---:|---:|
| 1 equipo (frío) | `872.01 ms` | `560.88 ms` | **-35.7%** | 0 | 0 |
| 10 equipos | `998.93 ms` | `593.44 ms` | **-40.6%** | 0 | 0 |
| 50 equipos | `5,549.83 ms` | `1,651.70 ms` | **-70.2%** | 0 | 0 |
| 100 equipos | `14,033.86 ms` | `3,856.03 ms` | **-72.5%** | 0 | 0 |

### 3.2 Matriz empírica de chunking A–F (50 equipos, AFTER `318`)

| Config | Chunk | Conc | RPCs | Eventos | Total (ms) | ms/eq | p50 (ms) | p95 (ms) | Errores / Dup |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---|
| A (baseline) | 1 | 3 | 50 | 250 | `1,876.70` | `37.53` | `95.83` | `171.87` | 0 / 0 |
| B | 5 | 2 | 10 | 170 | `1,117.42` | `22.35` | `140.52` | `437.98` | 0 / 0 |
| **C (Elegida)** | **10** | **2** | **5** | **160** | **`926.79`** | **`18.54`** | **`346.42`** | **`366.74`** | **0 / 0** |
| D | 20 | 2 | 3 | 156 | `989.16` | `19.78` | `570.56` | `615.76` | 0 / 0 |
| E | 25 | 1 | 2 | 154 | `879.05` | `17.58` | `353.92` | `525.11` | 0 / 0 |
| F | 50 | 1 | 1 | 152 | `1,645.99` | `32.92` | `1,645.98` | `1,645.98` | 0 / 0 |

**Justificación de Config C (`chunk=10, concurrency=2`):**
- Frente al baseline original (`5,549.83 ms`, `50` RPCs, `250` eventos, p95 `519.04 ms`), Config C + `318` reduce:
  - Tiempo total de lote (50 eq): **`-83.3%`** (`5,549.83 ms` -> **`926.79 ms`**).
  - Llamadas HTTP/RPC: **`-90.0%`** (`50` -> **`5`**).
  - Eventos de dominio generados: **`-36.0%`** (`250` -> **`160`**).
  - Latencia p95 por RPC: **`-29.3%`** (`519.04 ms` -> **`366.74 ms`**), muy por debajo del riesgo de timeout de PostgREST (a diferencia de Config F con `1,645.98 ms` en aislado y riesgo >8s en producción con 220k filas).
- **Concurrencia controlada (2 usuarios simultáneos × 10 eq cada uno, Config C):**
  - BEFORE: `1,278.61 ms` -> AFTER: **`680.73 ms` (-46.8%)**, 0 deadlocks, 0 errores, 0 duplicados.

### 3.3 Planes SQL (`EXPLAIN ANALYZE, BUFFERS`)

- `series_active_service_order`:
  - BEFORE: `11.259 ms`, `shared hit=136`
  - AFTER `318`: **`2.391 ms` (-78.8%)**, `shared hit=78` (-42.6%)
- `series` por `service_order_id`:
  - `Index Scan using idx_series_service_order_id`: **`0.058 ms`**, `shared hit=4`

---

## 4. Matriz de Seguridad y Regresión QA (**G01–G21**)

| Gate | Escenario | Evidencia | Resultado |
|---|---|---|---|
| **G01** | Clasificación 1 equipo | `cac_perf_01_after.json` (`size_1`), `qa:rc1:http` (`G3-1`) | **PASS** |
| **G02** | Clasificación lote 10 equipos | `cac_perf_01_after.json` (`size_10`), `cac_qa_g01_g21_extras` | **PASS** |
| **G03** | Clasificación lote 50 equipos | `cac_perf_01_after.json` (`config_C_50eq`: `926.79 ms`, 0 dup) | **PASS** |
| **G04** | Clasificación lote 100 equipos | `cac_perf_01_after.json` (`size_100`: `3,856.03 ms`, 0 dup) | **PASS** |
| **G05** | Series duplicadas en mismo lote | `qa:rc1:http` (`G3-4-batch-duplicate`, `G3-3-partial`) | **PASS** |
| **G06** | Serie con OS activa bloqueada | `qa:rc1:http` (`G3-6-PARTIAL_SERIAL_MATCH`, `G3-7`) | **PASS** |
| **G07** | Multi-serie S1–S4 (40 series / 10 eq en 1 chunk) | `cac_qa_g01_g21_extras`: 10 OS, 10 `cac_tray_units`, 4/4 series | **PASS** |
| **G08** | Concurrencia multi-usuario (2 usuarios × 10 eq) | `cac_perf_01_after.json`: `680.73 ms`, 0 deadlocks, 0 dup | **PASS** |
| **G09** | Doble envío / idempotencia en replay | `cac_qa_g01_g21_extras` + `qa:rc1:http` (`G3-11`): 10 OS exactas, 0 dup | **PASS** |
| **G10** | Reintento tras commit / identidad S1–S4 | `classify-equipment-batch-runner.test.ts` (OS 89089 + timeout reconcile) | **PASS** |
| **G11** | Interrupción / timeout sin doble escritura | `classify-equipment-batch-runner.test.ts` (`timeout sin OS`, `55P03`) | **PASS** |
| **G12** | Errores parciales en mismo sub-lote | `qa:rc1:http` (`G3-3-partial`, `G5-toast-partial`) + unit test chunk=10 | **PASS** |
| **G13** | Pre-diagnóstico intacto | `npm run test:unit`: suites `prediagnostico` (`resolvePrediagnosticoMotorItems`, `warehousePrediagGate`, `pxPrediagBodegaGate`) PASS | **PASS** |
| **G14** | Seguridad HTTP 401 sin sesión | `POST http://127.0.0.1:3002/api/cac/classify` sin cookie -> `401` | **PASS** |
| **G15** | Seguridad RLS / privilegios RPC | `qa:rc1:sql`: `public_anon=false`, `writer_*=false`; `qa:rc1:http` `G3-9` (`permission denied`) | **PASS** |
| **G16** | Eventos `domain_events` 1:1 e idempotentes | `cac_qa_g01_g21_extras`: `1` `equipment.batch_classified` + `10` `equipment.classified` tras doble envío | **PASS** |
| **G17** | Integridad bandeja `cac_tray_units` (CTE `318`) | `cac_qa_g01_g21_extras`: 10/10 filas con S1–S4 completas | **PASS** |
| **G18** | Regresión PX / Recepción | `npm run test:unit` (724/724 PASS incl. `pxReceptionSessionStore`, `pxRescanDeletedSerial`, `pxDuplicateOpenOsMigration`) | **PASS** |
| **G19** | Regresión Taller / QC / LAB Gate | `npm run test:unit` (`workshopQcCurrentStatus.p0`, `labGateMandatoryMatrix`, `labCertificationRoutes.security` PASS) | **PASS** |
| **G20** | Regresión SAP / TypeScript diferencial | `npx tsc --noEmit` diferencial: **0 errores** en archivos modificados; suites SAP PASS | **PASS** |
| **G21** | Rollback verificable (`317` sobre `318`) | Re-aplicación de `317` sobre `318` (`exit 0`) y re-aplicación de `318` (`exit 0`) en `127.0.0.1:54432` | **PASS** |

---

## 5. Riesgos residuales y Plan de Rollback

### Riesgos residuales
1. **Volumen productivo (~220k filas en `series`):** El benchmark se ejecutó en stack aislado; tras desplegar en producción (cuando el usuario lo autorice), monitorear p95 de `POST /api/cac/classify` durante las primeras 24 horas. Si algún lote IPTV de 4 series/equipo superara `4s` por RPC, reducir `CLASSIFY_EQUIPMENT_RPC_CHUNK_SIZE` de `10` a `5` (Config B, `p95` aún más acotado).
2. **`DB-PERF-01` (`count_workshop_os_all_tabs`):** Sigue siendo un consumidor pesado independiente en Taller (`4.1s` en prod) y debe optimizarse en su propio ticket/PR.
3. **Causalidad exacta de `57014` (`15:00:51` y `15:00:56 UTC`):** **`BLOCKED`** hasta exportar el SQL exacto desde Supabase Logs Explorer (ver `docs/audits/TC-ERP-DB-PERFORMANCE-01.md`).

### Plan de Rollback (100% reversible)
- **BD (SQL):** Re-aplicar `supabase/migrations/317_cac_classify_structured_unique_violation.sql` y las definiciones previas de `series_active_service_order` / `upsert_cac_tray_unit_from_os` (verificado en **G21** con `exit 0`).
- **Web (Chunking):** Revertir el commit independiente de Config C (`git revert <commit-chunking>`), restaurando `CLASSIFY_EQUIPMENT_RPC_CHUNK_SIZE = 1` y `CLASSIFY_MAX_CONCURRENCY = 3` sin tocar BD.

---

## 6. Veredicto Final

- **CAC-CLASSIFY-HOTFIX-01 (FASE 3 + FASE 5 aislado):** **PASS (21/21 gates G01–G21 en verde)**.
- **Producción:** **SIN MODIFICAR** (listo para revisión y autorización explícita de release).
