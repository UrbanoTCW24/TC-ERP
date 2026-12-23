# TC-ERP — INC-CAC-01 — Root Cause & Release Gate P0 (Service Order Numbering Integrity)

**Fecha:** 2026-12-05  
**Prioridad:** P0 Critical (defecto transversal del generador de OS + enmascaramiento de excepciones en writer CAC)  
**Worktree:** `C:\Users\Usuario01\TC-ERP-cac-classify`  
**Rama:** `fix/cac-classify-structured-failure` (baseline `4b4e313`, RC1 CERTIFIED; RC2 no iniciado)  
**Producción reportada:** `332989c767fd90e3bf0de3f96361ba7a6384eb53` (`gpvocfptmsskgfpacadl`)  
**Entorno de certificación:** `tc-erp-isolated-cac` (API `54431`, PostgreSQL 15.8 `54432`, Next.js `3002`)  
**Restricciones respetadas:** Sin push, sin deploy, sin escrituras productivas, sin `setval` en producción, sin cambios en Laboratorio / D1 / Security Hardening / RC2.

---

## 1. Causa raíz confirmada y constraint responsable

### Defecto transversal P0 (G4 — Generador de `os_label`)
En `public.service_orders` ([014_erp_legacy_bootstrap.sql](../../supabase/migrations/014_erp_legacy_bootstrap.sql)), la columna generada se definió como:
```sql
os_number SERIAL,
os_label TEXT GENERATED ALWAYS AS ('TC-' || LPAD(os_number::text, 5, '0')) STORED
```
- En PostgreSQL, **`LPAD(str, 5, '0')` trunca a la izquierda** toda cadena mayor a 5 caracteres:
  - `os_number = 99999` → `'TC-99999'` (última OS creada en producción: `21db31bb-021a-4b1e-ad20-70b5e3e5d746`, `2026-12-03T21:24:20.621315+00:00`).
  - `os_number = 100000` → `LPAD('100000', 5, '0') = '10000'` → **`'TC-10000'`** (y `100001..100009` también generan `'TC-10000'`).
- **Constraint responsable:** índice único **`uq_service_orders_os_label`** (`ON public.service_orders (os_label)`), que dispara `SQLSTATE 23505` (`Key (os_label)=(TC-10000) already exists.`) porque `TC-10000` existe en producción desde `2026-06-26T22:13:36Z`.
- **Impacto operativo:** `0` nuevas OS creadas en producción desde `2026-12-03T21:24:21Z`.

### Defecto secundario de observabilidad (G3 — Writer `classify_equipment_batch_tx_validated_write`)
- Las migraciones `303` y `312` solo reemplazan la fachada pública `classify_equipment_batch_tx` y **no** modificaban `classify_equipment_batch_tx_validated_write` (`274`).
- El bloque `EXCEPTION WHEN unique_violation` del writer capturaba **cualquier** `23505` sin inspeccionar `CONSTRAINT_NAME`, consultaba `service_orders` por `main_serial` abierto (recibiendo `0` filas → `v_os_rec = NULL`) y lanzaba:
  `P0001: No hay equipos para clasificar. Serie duplicada: <SERIE> ya está registrada con la orden  (estado ?). No se puede ingresar de nuevo hasta cerrar o despachar ese ciclo.`

---

## 2. Evidencia productiva READ ONLY (G1)

- Script READ ONLY preparado y validado (`exit=0`): `scripts/audits/inc-cac-01-prod-readonly.sql` (`BEGIN TRANSACTION READ ONLY ... ROLLBACK`, sin `nextval`/`setval`/DDL/DML/RPC operativos).
- Lecturas productivas confirmadas (PostgREST READ ONLY + SQL Editor sección 12):
  - Última OS en producción: `os_number = 99999`, `os_label = TC-99999`, `created_at = 2026-12-03T21:24:20.621315+00:00`.
  - OS creadas tras `2026-12-03T21:24:21Z`: **`0`**.
  - `TC-10000`, `TC-10001`, `TC-10002` existen desde `2026-06-26T22:13:36Z`; `TC-100000` no existe.
  - `ZTEATV45503069491` y `48575443AC394CA8`: **`0` filas** en `public.series`, **`0` filas** en `public.service_orders`, `series_active_service_order()` = `[]`.
  - Vistas dependientes confirmadas en producción (sección 12):
    - `public.mv_workshop_diagnostico` (`MATERIALIZED VIEW`, depende de `id`, `os_label`)
    - `public.vw_kpi_ledger` (`VIEW`)

---

## 3. Reproducción controlada aislada (G2 — 11 escenarios)

| # | Escenario | Clasificación | Resultado |
|---|---|---|---|
| 01 | Colisión `os_label` (`100000` → `TC-10000`) | **CAUSA CONFIRMADA** | `23505` en `uq_service_orders_os_label`; RPC reproduce **textualmente** el error `P0001` con `orden  (estado ?)` para `ZTEATV45503069491` y `48575443AC394CA8`. |
| 02 | Colisión `os_number` | No aplica | Sin constraint `UNIQUE` sobre `os_number`; colisiona primero `uq_service_orders_os_label`. |
| 03 | OS activa por `main_serial` | Hipótesis descartada | Preflight `312` devuelve `EQUIPMENT_IDENTITY_MISMATCH` con `active_os` y `active_status` reales. |
| 04 | OS abierta por serie asociada | Hipótesis descartada | Preflight `312` devuelve `PARTIAL_SERIAL_MATCH` con `active_os` y `active_status` reales. |
| 05 | Conflicto S1–S4 | Hipótesis descartada | `EQUIPMENT_IDENTITY_MISMATCH` estructurado. |
| 06 | Duplicidad dentro del lote | Hipótesis descartada | 1 procesada (`TC-02004`), 2 omitidas (`BATCH_DUPLICATE_MAIN`, `BATCH_SERIAL_CROSS_EQUIPMENT`). |
| 07 | Duplicidad entre chunks | Hipótesis descartada | Mismo contexto: idempotente; distinto contexto: `EQUIPMENT_IDENTITY_MISMATCH`. |
| 08 | Clasificación concurrente | Hipótesis descartada | `pg_advisory_xact_lock` serializó: 1 OS creada (`TC-02006`), 0 duplicados. |
| 09 | Reingreso tras despacho productivo | OK | `DESPACHADO` → nuevo ingreso `reentry_count = 2` (`TC-02008`). |
| 10 | Reingreso tras devolución | OK (vigente) | `DEVUELTO` → nuevo ingreso `reentry_count = 2` (`TC-02010`). |
| 11 | Restricción única desconocida | Defecto writer confirmado | Enmascarada falsamente como `Serie duplicada ... orden  (estado ?)` pre-317. |

---

## 4. Migraciones propuestas y diff de código

### Migraciones independientes (Registro actualizado en `TC-ERP-MIGRATION-VERSION-REGISTRY.md`, sin reutilizar 312–315)
1. **`supabase/migrations/316_service_orders_os_label_unbounded_digits.sql`** (G4 — Generador de OS):
   - `SET LOCAL lock_timeout = '5s'; SET LOCAL statement_timeout = '30s';`
   - `public.format_service_order_label(integer)` (`IMMUTABLE`, sin `SECURITY DEFINER`): `'TC-' || lpad(p_os_number::text, GREATEST(5, length(p_os_number::text)), '0')`.
   - `ALTER TABLE public.service_orders ALTER COLUMN os_label DROP EXPRESSION` (metadata-only PG 15; conserva `mv_workshop_diagnostico`, `vw_kpi_ledger`, `uq_service_orders_os_label` y todos los datos históricos).
   - Trigger `BEFORE INSERT OR UPDATE` `trg_service_orders_os_label_integrity` (invoker): genera `os_label`, rechaza `os_label` manual incorrecto (`OS_LABEL_MISMATCH`), bloquea `UPDATE` de `os_number` (`OS_NUMBER_IMMUTABLE`) y `os_label` (`OS_LABEL_IMMUTABLE`).
   - `CHECK` constraint `service_orders_os_label_canonical_chk` agregado como `NOT VALID` (sin table scan bajo `ACCESS EXCLUSIVE`).
   - Sin `setval`, sin `ALTER SEQUENCE`, sin renumeración histórica.
2. **`supabase/migrations/317_cac_classify_structured_unique_violation.sql`** (G3 — Manejo estructurado de excepciones):
   - Actualiza `classify_equipment_batch_tx_validated_write` con `GET STACKED DIAGNOSTICS` (`RETURNED_SQLSTATE`, `CONSTRAINT_NAME`, `TABLE_NAME`, `SCHEMA_NAME`, `MESSAGE_TEXT`, `PG_EXCEPTION_DETAIL`, `PG_EXCEPTION_CONTEXT`).
   - Clasifica: `ACTIVE_MAIN_SERIAL_CONFLICT`, `ACTIVE_SERIES_CONFLICT`, `OS_NUMBER_COLLISION`, `CONCURRENT_CLASSIFICATION`, `UNEXPECTED_UNIQUE_VIOLATION`.
   - Nunca inventa serie duplicada, OS ni estado; registra diagnóstico interno solo en log de Postgres (`RAISE WARNING`); no emite eventos de dominio cuando `units_processed = 0`.
   - Preserva permisos estrictos (`REVOKE ALL` en writer; `GRANT EXECUTE` solo a `authenticated, service_role` en fachada pública).

### Diff de código (`6 files changed, 156 insertions(+), 3 deletions(-)`)
- `src/modules/sap-transfer/domain/types/equipment-unit.types.ts` — campos tipados `isTechnicalError`, `errorCategory`, `constraint_name`, `correlation_id`.
- `src/modules/sap-transfer/client/classifySkipErrorPresentation.ts` — diferenciación UI de errores técnicos (`OS_NUMBER_COLLISION`, `CONCURRENT_CLASSIFICATION`, `UNEXPECTED_UNIQUE_VIOLATION`) vs conflictos operativos (`ACTIVE_MAIN_SERIAL_CONFLICT`, `ACTIVE_SERIES_CONFLICT`), sin exponer SQL/constraints al operador ni atribuirlos al CAC.
- `src/modules/sap-transfer/infrastructure/rpc/classify-equipment-batch-runner.ts` — propagación de `isTechnicalError` y corte de reconciliación innecesaria ante fallo técnico.
- `src/modules/sap-transfer/client/classifySkipErrorPresentation.test.ts` — pruebas de regresión unitarias para los 5 códigos nuevos.
- `src/modules/recepcion/server/classifyIntegrationFixtures.ts` — alineación del default efímero de `os_label` a dígitos no acotados.
- `docs/audits/TC-ERP-MIGRATION-VERSION-REGISTRY.md` — reserva formal de `316` y `317`.

---

## 5. Evidencia G5 (Numeración), G7 (Integridad histórica) y G6 (Regresión)

### G5 — Certificación de numeración (`tc-erp-isolated-cac`, `54432`)
- **Bordes validados (10/10 PASS):**
  - `1` → `TC-00001` · `9999` → `TC-09999` · `10000` → `TC-10000` · `99998` → `TC-99998` · `99999` → `TC-99999`
  - `100000` (`ZTEATV45503069491` vía RPC) → **`TC-100000`**
  - `100001` (`48575443AC394CA8` vía RPC) → **`TC-100001`**
  - `100029` → **`TC-100029`** · `999999` → **`TC-999999`** · `1000000` → **`TC-1000000`**
- **Concurrencia 6 dígitos (5 sesiones paralelas):** `TC-100500..TC-100504` (5/5 únicas, 0 colisiones).
- **Protecciones de identidad:**
  - `INSERT` con `os_label` manual incorrecto → `23514: OS_LABEL_MISMATCH`.
  - `UPDATE` de `os_label` → `23514: OS_LABEL_IMMUTABLE`.
  - `UPDATE` de `os_number` → `23514: OS_NUMBER_IMMUTABLE`.
  - `ROLLBACK` transaccional → `0` filas residuales.
- **Vistas y búsqueda:** `REFRESH MATERIALIZED VIEW public.mv_workshop_diagnostico` PASS antes y después de 6 dígitos; `vw_kpi_ledger` accesible; búsqueda de OS de 6 y 7 dígitos PASS (5/5); auditoría G4.1 confirma 0 regex/validaciones de 5 dígitos fijos en `src/` (`TC_OS_LABEL_REGEX = /^TC-\d+/i`, `series.ts`, etiquetas, Excel, Orderry).
- **G3 Writer Exceptions:**
  - `OS_NUMBER_COLLISION`: `classification_outcome = "technical_error"`, `technical_error = true`, `rejected_all = true`, `constraint_name = "uq_service_orders_os_label"`, `eventsDelta = 0`.
  - `UNEXPECTED_UNIQUE_VIOLATION`: `classification_outcome = "technical_error"`, `technical_error = true`, `rejected_all = true`, `eventsDelta = 0`.

### G7 — Integridad histórica (antes vs después de `316` + `317`)
- Duración medida: `316` = **204 ms**, `317` = **143 ms**.
- `beforeCount = 5`, `afterCount = 5`, **`historicalRowsIdentical = true`** (`id`, `os_number`, `os_label`, `main_serial`, `status` bit-a-bit idénticos).
- `eventsDeltaDuringMigration = 0`.

### G6 — Matriz de regresión transversal y RC1
| Suite / Gate | Resultado | Evidencia |
|---|---|---|
| `npm run qa:rc1:sql` | **PASS** | `publicFiveArg: true`, `writer_* = false`, `osDelta = 0`, `classifyEventsDelta = 0` |
| `npm run qa:rc1:http` | **PASS (11/11)** | `pass: true`, todos los escenarios RC1 HTTP/PostgREST |
| `npm run qa:rc1:playwright` | **PASS (12/12)** | Backoffice `:3002`, toast contract, 403 unauth, `foreign-os before=0 after=0` |
| `npm run test:classify:fullstack:cac` | **PASS** | RepairPath 4/4, CodeSeq 2/2, HttpAuth 7/7, SharedSerial 22/22 (1 skip baseline), Adapter 2/2 |
| `npm run test:unit` (transversal CAC, PX, Taller, QC, Bodega, Despacho, Orderry, SAP, Warranty) | **PASS** | **169/169 archivos · 699/699 tests** |
| `tsc --noEmit` diferencial | **PASS** | **0 errores** en todos los archivos modificados |
| `next build --webpack` | **PASS** | Compilación de producción OK (`108/108` páginas estáticas generadas, exit `0`). *(Nota: Turbopack solo falló por conectividad a `fonts.googleapis.com`, sin errores de código.)* |

---

## 6. Análisis de locks, plan de despliegue y plan de recuperación

### Análisis de locks
- **`316`:** `ALTER TABLE public.service_orders ALTER COLUMN os_label DROP EXPRESSION` adquiere `ACCESS EXCLUSIVE` **metadata-only** (< 1 s en tabla de ~100k filas, sin table rewrite). `ADD CONSTRAINT ... NOT VALID` adquiere `SHARE UPDATE EXCLUSIVE` (sin bloqueo de lecturas/escrituras). `lock_timeout = '5s'` y `statement_timeout = '30s'` protegen contra espera indefinida si existe una consulta larga activa.
- **`317`:** `CREATE OR REPLACE FUNCTION` + `REVOKE/GRANT` adquiere locks breves en `pg_proc` (~143 ms).

### Plan de despliegue productivo (cuando se apruebe)
1. Ventana controlada de baja concurrencia; confirmar cero queries largas activas sobre `service_orders`.
2. Ejecutar `scripts/audits/inc-cac-01-prod-readonly.sql` en SQL Editor para registrar snapshot pre-deploy (`last_value` de `service_orders_os_number_seq`, `max(os_number)` y total de filas).
3. Aplicar **`316_service_orders_os_label_unbounded_digits.sql`** primero (desbloquea inmediatamente la creación de OS ≥ 100000 en todo el ERP sin tocar secuencia).
4. Aplicar **`317_cac_classify_structured_unique_violation.sql`** (requiere que `312` o el contrato de fachada esté alineado; desplegar junto con app RC1+G3).
5. Desplegar build app (API/UI G3.5 + RC1).
6. Smoke en producción con unidad controlada: verificar creación de primera OS de 6 dígitos (`TC-100xxx`), búsqueda por `os_label`, y `REFRESH MATERIALIZED VIEW CONCURRENTLY public.mv_workshop_diagnostico`.
7. **NO ejecutar `setval` ni `ALTER SEQUENCE`:** la secuencia continuará de forma monotónica desde su valor actual (los números consumidos durante los fallos previos no se reutilizan).

### Plan de recuperación (rollback seguro)
- **CRÍTICO:** Una vez emitida cualquier OS de 6 dígitos (`os_number >= 100000`), **PROHIBIDO restaurar** `GENERATED ALWAYS AS ('TC-' || LPAD(os_number::text, 5, '0')) STORED`, ya que volvería a truncar a 5 dígitos y fallaría sobre las filas ≥ 100000.
- Si el trigger `trg_service_orders_os_label_integrity` requiriera ajuste, aplicar forward-fix sobre la función del trigger manteniendo `format_service_order_label` sin truncamiento.
- Para `317` (capa de excepciones/app): rollback de app a build anterior y, si se requiere en BD, restaurar la definición anterior de `classify_equipment_batch_tx` / `classify_equipment_batch_tx_validated_write` sin revertir `316`.

### Riesgos residuales
- **R1 (Bajo):** `service_orders_os_number_seq` habrá avanzado algunos enteros por los intentos fallidos desde `2026-12-03T21:24:20Z` (p. ej. saltará de `TC-99999` a `TC-1000xx`). Comportamiento estándar y seguro en PostgreSQL; no requiere `setval`.
- **R2 (Bajo):** `service_orders_os_label_canonical_chk` queda `NOT VALID` (aplica a toda escritura nueva); puede ejecutarse `ALTER TABLE public.service_orders VALIDATE CONSTRAINT service_orders_os_label_canonical_chk;` en ventana posterior tras auditar históricos con `inc-cac-01-prod-readonly.sql`.
- **R3 (Medio — fuera de alcance P0):** RC2 (finalización transaccional de guías) permanece pendiente en fase posterior, conforme a las restricciones de este hotfix.

---

## 7. Dictámenes independientes

| Área | Dictamen |
|---|---|
| **G3 (Manejo estructurado de excepciones)** | **PASS** |
| **G4 (Remediación `os_label` sin truncamiento)** | **PASS** |
| **Numeración histórica (G7)** | **PASS** |
| **Dependencias (`mv_workshop_diagnostico`, `vw_kpi_ledger`, `src/`)** | **PASS** |
| **RC1 (SQL + HTTP + Playwright + Fullstack)** | **PASS** |
| **Regresión transversal (699/699 unit + fullstack + diff tsc)** | **PASS** |
| **Hotfix P0** | **CERTIFIED** |
