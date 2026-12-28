# TC-ERP-DSP-PALLET-001 — G0 Auditoría

**Proyecto:** Despacho por Tarima — Empaque unitario  
**Fecha G0:** 2026-12-24 · **G0.1 decisiones negocio:** 2026-12-24  
**Alcance:** Solo lectura de código y esquema en repo. Sin migraciones, sin escrituras prod, sin cambios funcionales.

## Dictamen G0

| Gate | Resultado |
|------|-----------|
| G0 (auditoría) | Completo |
| G0.1 (decisiones BD-01…BD-05) | Aprobadas e incorporadas |
| **Dictamen final** | **`G0_APPROVED_WITH_BUSINESS_DECISIONS`** |

La arquitectura es viable reutilizando Outbound/salida (`warehouse_salida_tx`) y nuevas entidades `dispatch_pallets*` en Supabase. **G1** puede iniciarse tras aprobación explícita de implementación y rama limpia desde `main`.

Detalle normativo: `docs/architecture/TC-ERP-DSP-PALLET-001.md` (secciones BD y QA).

---

## G0.1 — Matriz de decisiones de negocio (aprobadas)

| ID | Tema | Decisión aprobada | Implicación diseño |
|----|------|-------------------|-------------------|
| **BD-01** | Consolidación | Un cliente y un destino por tarima. Un material SAP, una valoración (`VALORADO` \| `NOVALORADO`). Marca/modelo según **reglas contractuales del cliente**. Criterios **visibles y confirmados antes** del primer pistoleo (no inferidos del primer equipo). | Cabecera tarima con criterios obligatorios al abrir/confirmar; scan valida contra criterios fijados; tabla/catálogo reglas por cliente (G1). |
| **BD-02** | SAP post-cierre | Fotografía al **cierre** (material, valoración, marca, modelo, identificación). Si vivo ≠ foto → `REVALIDATION_REQUIRED`; bloqueo asignación Outbound; histórico inmutable; revisión supervisor con auditoría (antes/después). | Snapshots en ítems + cabecera al cerrar; job/compare pre-outbound; RPC `dispatch_pallet_supervisor_clear_revalidation_tx`. |
| **BD-03** | Reapertura | ABIERTA: edición normal. CERRADA: solo supervisor/admin + motivo. Vinculada a Outbound: desvincular autorizado antes de reabrir. Despacho confirmado: sin reapertura ordinaria. CANCELADA: historial conservado; **no reutilizar** `pallet_code`. | Estados `CERRADA`, `VINCULADA_OUTBOUND`, `DESPACHADA`, `CANCELADA`; transiciones en RPC. |
| **BD-04** | sessionStorage | Mantener intacta la tarima UI actual (`tc-erp.despacho.outbound-tarimas.v1`). Flujo Equipo Listo → Tarima solo en Supabase. **Sin** migración automática ni mezcla modalidades. | Tab/panel nuevo; **no** tocar handlers `handleArmarTarima` / `TARIMA_STORAGE_KEY` en G1 salvo bugfix. |
| **BD-05** | Inventario | Equipo Listo = única fuente elegible. Tarima no crea inventario ni muta OS en reserva. Reserva impide doble uso tarima / Master Box / otros despachos. | RPC atómico; unique `series_id` activo; coherencia `current_box_id` + ítems tarima. |

### Reglas de aceptación (G1)

| ID | Criterio |
|----|----------|
| RA-01 | No es posible pistolear en tarima sin haber confirmado cliente, destino, material, valoración y regla marca/modelo en UI. |
| RA-02 | Un equipo en Equipo Listo que entra a tarima desaparece de la cola y no puede entrar a otra tarima ni OB hasta liberarse. |
| RA-03 | Al cerrar tarima, cada ítem conserva snapshot; consultas históricas usan snapshot, no `series` vivo. |
| RA-04 | Tarima con `REVALIDATION_REQUIRED` no puede vincularse a Outbound hasta acción supervisor registrada. |
| RA-05 | Reapertura de tarima CERRADA sin rol supervisor/admin falla en RPC. |
| RA-06 | Tarima DESPACHADA no reabre por flujo estándar. |
| RA-07 | Código de tarima CANCELADA no se reasigna a nueva fila. |
| RA-08 | “Armar tarima” sessionStorage sigue agrupando solo OB; flujo Supabase no escribe en `sessionStorage`. |
| RA-09 | Master Box y tarima unitaria operan en paralelo sin regresión de tests T13+. |

### Restricciones de integridad (objetivo PostgreSQL)

| Restricción | Mecanismo |
|-------------|-----------|
| Un cliente/destino por tarima | NOT NULL + validación en `dispatch_pallet_open_tx` |
| Valoración única bucket | CHECK + `classifyValuationBucket` en RPC |
| Una reserva activa por serie | `UNIQUE (series_id) WHERE removed_at IS NULL` en `dispatch_pallet_items` + locks |
| No scan si criterios no confirmados | `criteria_confirmed_at IS NOT NULL` en cabecera |
| Código tarima único vitalicio | `UNIQUE (pallet_code)`; cancelados no borran fila |
| Despacho confirmado inmutable | `status = DESPACHADA` → deny reopen (salvo proceso excepcional fuera de alcance V1) |
| Histórico snapshot | UPDATE prohibido en columnas `*_snapshot_*` vía trigger o solo RPC |

### Escenarios QA (matriz G0.1)

| ID | Escenario | Resultado esperado |
|----|-----------|---------------------|
| QA-BD01-01 | Abrir tarima sin confirmar criterios → scan | Rechazo `CRITERIA_NOT_CONFIRMED` |
| QA-BD01-02 | Confirmar VALORADO + material X → scan con NOVALORADO | Rechazo consolidación |
| QA-BD01-03 | Confirmar marca/modelo según contrato → scan incompatible | Rechazo |
| QA-BD02-01 | Cerrar tarima → cambiar `series.material` en BD → intentar Outbound | `REVALIDATION_REQUIRED`, bloqueo |
| QA-BD02-02 | Supervisor autoriza revalidación con motivo | Permite Outbound; evento con old/new |
| QA-BD02-03 | Historial packing list tras cambio SAP | Muestra snapshot de cierre, no vivo |
| QA-BD03-01 | Bodega intenta reabrir CERRADA | Denegado |
| QA-BD03-02 | Supervisor reabre con motivo | ABIERTA + evento REOPEN |
| QA-BD03-03 | Tarima vinculada OB sin desvincular → reabrir | Denegado |
| QA-BD03-04 | Tarima DESPACHADA → reabrir | Denegado |
| QA-BD03-05 | Cancelar tarima → nuevo open mismo código | Denegado (código no reutilizable) |
| QA-BD04-01 | Armar tarima sessionStorage 2 OB | Sin cambio vs build actual |
| QA-BD04-02 | Tarima Supabase | No aparece en sessionStorage |
| QA-BD05-01 | Serie en tarima → scan OB | Rechazo |
| QA-BD05-02 | Serie en OB → scan tarima | Rechazo |
| QA-BD05-03 | Retiro tarima → serie vuelve a Equipo Listo si elegible | Visible en API listo |

---

## Git y línea base

| Concepto | Valor |
|---------|--------|
| Árbol auditado | `c:\Users\Usuario01\TC-ERP` (`src/` es la app activa; `web/` es copia) |
| Rama actual (sucia) | `fix/dev-env-001` @ `78d1447db3db3075d69aaa421d3905c088ff0485` |
| **SHA recomendado para implementación** | `main` @ `99428a3ee2e9018f0f080faf7478fe2923417bbf` |
| Rama sugerida | `feature/dsp-pallet-001` desde `main` (worktree aparte de G985 / PX-OBS / `fix/dev-env-001`) |

No se creó rama ni worktree en G0 (restricción de alcance).

---

## Resumen ejecutivo

| Área | Hallazgo |
|------|----------|
| Equipo Listo | SSOT en Taller: `in_central_warehouse` + auditoría `erp_audit_logs`; expuesto en Despacho vía `GET /api/v1/despacho/equipo-listo` |
| Outbound actual | Cajas `boxes` (`rack_location = OUTBOUND`, recepción `MANUAL_BOXES_DESPACHO`); pistoleo asigna `series.current_box_id` |
| Tarima hoy | Solo UI: agrupa IDs de Outbound en `sessionStorage` (`tc-erp.despacho.outbound-tarimas.v1`) — **no** reserva server-side |
| Master Box | Múltiples Outbound + modal de salida; `dispatch_type` UI `master_box` vs RPC `single_box` por caja |
| Reserva / estados | Trigger `series_sync_status_from_box_location`: OUTBOUND → `in_dispatch_warehouse` (sale de Equipo Listo) |
| Pistoleo | Validaciones ricas en React + update directo a `series` (sin RPC transaccional en Outbound) |
| SAP | Material/valoración en `series`; autorización despacho vía `sapValidationReader` + política `outboundMaterialValuationPolicy` |
| BD reutilizable | `boxes`, `series`, `dispatches`, `dispatch_items`, `dispatch_batches`, movimientos warehouse |

---

## 5.1 Equipo Listo (verificado)

### UI y rutas

| Pieza | Ruta |
|-------|------|
| Tab Despacho | `src/app/(erp)/despacho/page.tsx` → tab `equipo_listo` |
| Panel | `src/app/(erp)/despacho/EquipoListoPanel.tsx` |
| Layout | `src/app/(erp)/despacho/layout.tsx` |

### API

| Método | Ruta | Rol |
|--------|------|-----|
| `GET` | `/api/v1/despacho/equipo-listo` | `admin`, `supervisor`, `bodega` (`ROLES_BODEGA_DESPACHO`) |

Implementación: `src/app/api/v1/despacho/equipo-listo/route.ts` — delega en `queryWorkshopTasksPage(db, 'listo', …)`, `queryAllEquipoListo`, `fetchEquipoListoByTechnology`.

Cliente: `src/lib/api/despachoEquipoListo.ts` (paginación keyset, export por páginas).

### Servicios / RPC / SQL

| Función | Uso |
|---------|-----|
| `workshop_list_listo_os_page(p_cursor, p_limit)` | Paginación OS en cola listo (`supabase/migrations/248_…`, `249_…` keyset) |
| `count_workshop_os_all_tabs()` → clave `listo` | Total OS listo |
| `count_equipo_listo_by_technology()` | KPI por tecnología (`230_equipo_listo_by_technology.sql`) |
| `attachWorkshopAuditFlags(…, 'listo')` | Filtro TS post-query (`workshopTasksService.ts`) |

### Criterios de elegibilidad (entrada a la cola)

Una **OS** aparece en Equipo Listo si existe al menos una serie con:

1. `series.current_status = 'in_central_warehouse'`
2. `series.service_order_id IS NOT NULL`
3. Auditoría de taller en `erp_audit_logs` para `record_id = series.id` con acción en:
   - `INGRESO A TALLER`, `DIAGNÓSTICO INICIAL COMPLETADO`, `REPARACIÓN COMPLETADA`, `REPARACIÓN L3 COMPLETADA`, `CONTROL DE CALIDAD COMPLETADO`, `REACONDICIONADO COMPLETADO`, `TRASLADO MASIVO A TALLER`

Además, en servidor TS: `isWorkshopReadyInCentral()` descarta stock en bodega central **sin** paso por taller (`ingress_count` / rack bodega — ver `workshop.ts` y `attachWorkshopAuditFlags`).

**Ingreso a la cola:** transición QC/taller → `listo` → `in_central_warehouse` (p. ej. `workshop_operate_batch_tx` / flujo QC).

**Salida de la cola (sin despacho definitivo):**

- Asignación a caja con rack `OUTBOUND` / `DESPACHO` / `SALIDA*` → trigger pone `in_dispatch_warehouse` (deja de contar como listo).
- Despacho confirmado → `dispatched`, `current_box_id = NULL` (`warehouse_salida_tx`).

### Datos mostrados (UI)

- Filtros Excel por OS, S1–S4, tecnología, modelo, material, valoración, fecha.
- S1–S4: `adaptRow()` usa `all_sns[]` o `serial_number`; slots alineados con `equipmentSerialSlots.ts`.
- Material / valoración: columnas en fila enriquecida desde workshop read (mismos campos que inventario SAP).
- Paginación: 25 en UI; API hasta `BATCH_LIMITS.WORKSHOP_QUEUE_PAGE_OS`; búsqueda `q` multi-token (`workshopSearch.ts`, máx. 25 series).

### Identificación S1–S4

- SSOT presentación: `src/lib/sap/equipmentSerialSlots.ts` (`pickSapPrimarySerial`, `buildEquipmentSerialSlots`).
- Columnas BD: `series.serial_number`, `series.s2`, `series.s3`, `series.s4` (`09960000000000_series_material_sap_columns.sql`) con índices.
- **Gap:** pistoleo Outbound en `despacho/page.tsx` solo busca `ilike('serial_number', sn)` — **no** resuelve S2/S3/S4 en servidor ni en ese handler (sí lo hacen RPCs de historial despacho `327`–`329` para búsqueda).

---

## 5.2 Despacho actual (verificado)

### Superficie UI (`src/app/(erp)/despacho/page.tsx`)

| Tab | Función |
|-----|---------|
| `equipo_listo` | Inventario disponible (solo lectura operativa) |
| `warranty_pack` | KPIs garantía (`WarrantyPackPanel.tsx` → `/api/v1/warranty/summary`) |
| `operacion` | Outbound, pistoleo, tarima UI, nuevo despacho |
| `historial` | Historial agrupado (`useDespachoHistoryQuery.ts`, API v1 history) |

### Outbound / Master Box

- Creación cajas: `POST /api/v1/despacho/boxes` → `createOutboundBoxesBatch()` (`rack_location: 'OUTBOUND'`, `MANUAL_BOXES_DESPACHO`).
- Listado: `GET /api/v1/despacho/boxes` (abiertas, paginado).
- Items por caja: `GET /api/v1/despacho/boxes/[boxId]/items`.
- Pistoleo: update cliente `series` (`current_box_id`, opcional `material`/`valuation`); valida marca/modelo, SAP, material/valoración (`outboundMaterialValuationPolicy`), hermanas OS, capacidad.
- Retiro: `current_box_id = null` (cliente).
- Tipos despacho salida: `massive` | `individual` | `master_box` (UI); impresión conduce/etiquetas `DespachoSalidaModal.tsx`, `printOutboundLabel.ts`, `printOutboundDetalle.ts`.
- Confirmación despacho caja: `dispatchBoxFromWarehouse` → RPC `warehouse_salida_tx` (estado `dispatched`, cierra caja, `dispatch_items`, tipo `single_box`).

### Tarima (estado actual — no cumple RF)

- Constante `TARIMA_STORAGE_KEY`; tipo `OutboundTarima` con `boxIds[]`.
- “Armar tarima” exige ≥2 Outbound **ya creados**; no pistolea desde Equipo Listo.
- Sin persistencia server, sin reserva, sin historial, sin concurrencia.

### Historial / performance

- Migraciones `327`–`332`: RPC historial, búsqueda por serie/S2–S4, paginación por guía.
- Mapper: `src/app/api/v1/despacho/history/*`.

### Componentes reutilizables (propuesta)

| Componente / módulo | Reutilización tarima |
|--------------------|----------------------|
| `outboundMaterialValuationPolicy.ts` | Reglas material/valoración / IPTV |
| `equipmentSerialSlots.ts` | S1–S4 y coalesce material |
| `sapValidationReader` (desde integración SAP) | Bloqueo Obsoleto / no validado |
| `createOutboundBoxesBatch` / correlativo OB | Patrón de código; tarima necesita **correlativo propio** (TRM-/PAL-) |
| `DespachoSalidaModal` | Destino, cliente PX/CAC, guía, impresión |
| `warehouse_salida_tx` | Salida definitiva; extender o envolver para tarima cerrada |
| `dispatch_batches` | Lote opcional de salida (LS-YYYY-#####) |
| `DispatchBatchPanel.tsx` | Selector de lote |

### Riesgos actuales relevantes para tarima

| Riesgo | Evidencia |
|--------|-----------|
| Pistoleo sin RPC atómico | `despacho/page.tsx` `supabase.from('series').update` |
| Doble asignación concurrente | No `FOR UPDATE` en cliente |
| `master_box` no es valor enum SQL distinto | UI agrupa cajas; cada caja sigue `single_box` en RPC |
| Equipo Listo no valida “reservado” explícito | Exclusión vía estado `in_dispatch_warehouse` |

### Idempotencia / transacciones (despacho)

- `warehouse_salida_tx`: `p_idempotency_key`, lock `boxes` + series en caja (`117_…`, `119_…`).
- Movimientos: `warehouse_log_movement_internal`.
- Prevención doble despacho: serie pasa a `dispatched`; caja cerrada.

---

## 5.3 Integración SAP (solo lectura)

| Dato | Fuente autorizada en despacho |
|------|-------------------------------|
| Material | `series.material` (sincronizado desde flujo G985 / match en Integración SAP) |
| Valoración (lote) | `series.valuation` |
| Estado unidad | `series.sap_status` |
| Estado OS | `service_orders.sap_integration_status` |
| Marca / modelo | `series.brand_id` / `model_id` → catálogos |
| Tecnología | `models.technology_id` → `technologies` |
| Series normalizadas | `serial_number` + `s2`–`s4`; cruce G985 en tablas staging / inventario master (migraciones SAP **fuera de alcance** G0 pallet) |

Política despacho: `src/modules/despacho/outboundMaterialValuationPolicy.ts` (Valorado vs No valorado; IPTV multi-material).

**G0 no modifica G985** ni depende de migraciones 339/340 PX-OBS.

---

## 5.4 Base de datos (repo)

### Tablas reutilizables

| Tabla | Rol logístico |
|-------|----------------|
| `boxes` | Contenedor (hoy Outbound OB-*) |
| `series` | Equipo; `current_box_id`, material, valuation, estados |
| `box_series` | Legacy recepción; Outbound usa `current_box_id` principalmente |
| `dispatches` / `dispatch_items` | Despacho confirmado y líneas |
| `dispatch_batches` | Lote de salida opcional |
| `inventory_movements` / `warehouse_log_movement_internal` | Auditoría movimientos |
| `erp_audit_logs` | Elegibilidad Equipo Listo |

### No existen (verificado por búsqueda en repo)

- Tabla `pallets` / `tarimas` persistente.
- Reserva logística separada de `current_box_id`.
- Entidad “caja unitaria” 1:1 aparte de la serie (alineado con RF: no crear tabla de cajas unitarias).

### Enum existente

`dispatch_type`: `massive`, `individual`, `master_box`, `single_box` (`014_erp_legacy_bootstrap.sql`).

### Esquema repo vs prod/QA

- Inventario MCP repo: **323** migraciones listadas hasta `318_html_print_template_management.sql` en catálogo MCP (el árbol local incluye además migraciones no mergeadas G985/PX en rama `fix/dev-env-001`).
- **No se ejecutaron consultas DDL en prod/QA** en G0 (restricción + sin aprobación explícita de diff remoto).
- Gate G1: confirmar en prod presencia de `248`/`249` listo keyset, triggers `20260905004109`, RPC `warehouse_salida_tx` vigente, columnas `boxes.material`/`valuation` (`114`).

---

## Reglas funcionales — gap analysis

| RF | Estado actual | Gap |
|----|---------------|-----|
| RF-01 Creación tarima | Tarima UI ephemeral | ID único server, estado ABIERTA, metadatos cliente/destino/modalidad |
| RF-02 Pistoleo S1–S4 | Solo `serial_number` en Outbound | RPC resolución token → serie canónica + OS |
| RF-03 Elegibilidad | Parcial en cliente | Equipo listo + no `dispatched` + no otra reserva + SAP + conflictos Master Box |
| RF-04 Consolidación | Por caja OB | **BD-01:** criterios confirmados pre-scan; 1 cliente/destino/material/valoración; marca/modelo contractuales |
| RF-05 Reserva | `current_box_id` + trigger estado | Formalizar en RPC; distinguir disponible vs reservado en queries |
| RF-06 Retiro | Patrón Outbound en cliente | RPC + motivo auditado |
| RF-07 Cierre | Cierre caja al despacho, no al “llenado” | Cierre tarima previo a salida: etiqueta + packing list |
| RF-08 Despacho tarimas | Salida por caja OB | Escanear tarima → expandir series → reutilizar salida / lote |
| RF-09 Historial | Historial por despacho/guía | Índices por tarima_id, serie, OS, material |
| RF-10 Cambios SAP | No hay snapshot tarima | **BD-02:** snapshot al cierre; `REVALIDATION_REQUIRED` + supervisor; sin rewrite histórico |

---

## Matriz de estados (resumen)

Ver detalle en `docs/architecture/TC-ERP-DSP-PALLET-001.md`.

| Entidad | Estados propuestos |
|---------|-------------------|
| Tarima | `ABIERTA` → `CERRADA` → `VINCULADA_OUTBOUND` → `DESPACHADA`; `CANCELADA` terminal; flag `REVALIDATION_REQUIRED` (BD-02/03) |
| Serie en tarima abierta | `in_dispatch_warehouse` (reservada) |
| Serie tras salida | `dispatched` |

---

## Riesgos de regresión

1. Alterar pistoleo Outbound existente sin aislar modalidad `UNIT_PALLET`.
2. Cambiar triggers de `series` / `boxes` que afecten Bodega Central y Master Box.
3. Correlativos OB vs TRM mezclados en misma recepción manual.
4. Performance: tarimas con cientos de series — paginar contenido.
5. RLS: nuevas tablas/RPC deben usar `app_assert_any_role` coherente con `269_authz_rpc_enforce`.

---

## Plan de pruebas (G1 preview)

- Unit: consolidación BD-01 (pre-confirmación), valoración bucket, reglas contractuales cliente.
- Unit: comparador snapshot vs vivo (BD-02).
- Integración SQL: concurrencia; unique reserva (BD-05).
- Integración: escenarios **QA-BD01-01…QA-BD05-03** (tabla G0.1).
- E2E: confirmar criterios → pistoleo → cierre → (cambio SAP simulado) → revalidación supervisor → outbound.
- Regresión BD-04: sessionStorage tarima OB sin diff funcional; Master Box T13.

---

## Dependencias y bloqueadores (post G0.1)

| Ítem | Tipo |
|------|------|
| Decisiones BD-01…BD-05 | **Cerradas** |
| Rama limpia desde `main` | Git (G1) |
| RPC atómico pistoleo / reserva | Técnico (obligatorio BD-05) |
| Catálogo reglas contractuales marca/modelo por cliente | Datos maestros (G1) |
| Verificación esquema prod | Ops (solo lectura, G1) |
| G985 / 339–340 | **No bloqueante** para pallet |

---

## Estimación de complejidad (G1–G3)

| Fase | Tamaño | Notas |
|------|--------|-------|
| G1 Modelo + RPC core | L | 2–3 migraciones, 4–6 RPC, índices |
| G2 UI tarima + pistoleo | L | Nuevo panel; reutilizar políticas SAP |
| G3 Despacho + historial + impresión | M | Extender salida y búsquedas |
| G4 Certificación + regresión Master Box | M | Docker/QA, playwright opcional |

**Total:** **XL** (revalidación supervisor + reglas contractuales añaden ~0.5 sprint vs G0 inicial).

---

## Artefactos G0

| Documento | Ruta |
|-----------|------|
| Arquitectura propuesta | `docs/architecture/TC-ERP-DSP-PALLET-001.md` |
| Esta auditoría | `docs/audits/TC-ERP-DSP-PALLET-001-G0.md` |

**Fin G0 / G0.1 — dictamen `G0_APPROVED_WITH_BUSINESS_DECISIONS`. Implementación (G1) requiere kickoff explícito; sin código en este entregable.**