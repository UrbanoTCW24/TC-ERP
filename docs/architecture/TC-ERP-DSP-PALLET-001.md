# TC-ERP-DSP-PALLET-001 — Arquitectura (Despacho por Tarima / Empaque unitario)

**Versión:** G0.1 — 2026-12-24 (decisiones BD-01…BD-05)  
**Relación:** Auditoría `docs/audits/TC-ERP-DSP-PALLET-001-G0.md`  
**Principio:** Equipo Listo es la única fuente de alimentación; sin inventario paralelo ni OS duplicadas.  
**Dictamen:** `G0_APPROVED_WITH_BUSINESS_DECISIONS`

---

## 1. Arquitectura actual verificada

```mermaid
flowchart TB
  subgraph Taller
    QC[Control de Calidad Aceptado]
    QC --> ICW["series.in_central_warehouse"]
    ICW --> EL[Cola Equipo Listo]
  end

  subgraph Despacho_UI
    EL --> ELPanel[EquipoListoPanel lectura]
    ELPanel -. no alimenta .-> OB
    OB[Crear Outbound OB-*]
    OB --> Scan[Pistoleo a caja]
    Scan --> IDW["in_dispatch_warehouse"]
    Scan --> Salida[DespachoSalidaModal]
    Salida --> WSTX[warehouse_salida_tx]
    WSTX --> DISP[dispatched + dispatches]
  end

  subgraph Tarima_UI_actual
    OB2[Varios Outbound]
    OB2 --> SS[sessionStorage tarimas]
    SS --> Salida
  end
```

**Puntos clave**

- **Equipo Listo** no es una tabla: es regla sobre `series` + `erp_audit_logs` (RPC `workshop_list_listo_os_page`).
- **Outbound** es fila en `boxes` con `rack_location = OUTBOUND` y recepción ficticia `MANUAL_BOXES_DESPACHO`.
- **Reserva operativa hoy:** `series.current_box_id` → trigger ubica en Bodega Despacho (`in_dispatch_warehouse`).
- **Master Box:** varias cajas OB agrupadas en UI; cada salida RPC sigue siendo por caja (`single_box`).
- **Tarima actual:** agrupación visual de cajas OB; **no** cumple flujo Equipo Listo → tarima → despacho.

---

## 2. Flujo propuesto (Empaque unitario en tarima)

```mermaid
flowchart TB
  EL[Equipo Listo in_central_warehouse]
  EL --> TOpen[Abrir tarima ABIERTA]
  TOpen --> TConfirm[Confirmar criterios BD-01]
  TConfirm --> TScan[Pistoleo S1-S4 RPC]
  TScan --> TVal{Elegible BD-05?}
  TVal -->|sí| TRes[Reserva transaccional]
  TRes --> IDW[in_dispatch_warehouse]
  TVal -->|no| Rej[Rechazo motivo]
  IDW --> TClose[Cerrar tarima + snapshot BD-02]
  TClose --> Label[Etiqueta + Packing List]
  TClose --> SAPChk{Divergencia SAP?}
  SAPChk -->|sí| Rev[REVALIDATION_REQUIRED]
  Rev --> Sup[Autorización supervisor]
  Sup --> Link[Vincular a Outbound]
  SAPChk -->|no| Link
  Link --> TSalida[Despacho / conduce]
  TSalida --> WSTX[warehouse_salida_tx o pallet_dispatch_tx]
  WSTX --> Hist[Historial inmutable]

  subgraph Paralelo_BD04
    MB[Master Box + OB]
    SS[sessionStorage tarima OB]
    MB --> SS
    MB --> WSTX
  end
```

**Modalidades**

| `packaging_mode` | Descripción | Convivencia |
|------------------|-------------|-------------|
| `MASTER_BOX` | Flujo actual (OB multi-equipo + agrupación master) | Sin cambios |
| `UNIT_PALLET` | 1 equipo = 1 unidad lógica; N unidades en tarima (Supabase) | Nuevo |
| `SESSION_TARIMA_OB` | Agrupa cajas OB en `sessionStorage` (BD-04) | **Sin cambios** |

---

## 2.1 Decisiones de negocio (BD-01 — BD-05)

Véase matriz completa en `docs/audits/TC-ERP-DSP-PALLET-001-G0.md` § G0.1. Resumen normativo:

| ID | Regla |
|----|-------|
| BD-01 | Cliente + destino únicos; un material; valoración `VALORADO` o `NOVALORADO`; marca/modelo según contrato; **confirmación explícita** antes del primer scan. |
| BD-02 | Snapshot al cierre; divergencia → `REVALIDATION_REQUIRED`; bloqueo Outbound hasta supervisor; auditoría old/new; **no** actualizar histórico. |
| BD-03 | Reapertura supervisor/admin en CERRADA; desvincular OB antes; DESPACHADA sin reapertura ordinaria; CANCELADA sin reuso de código. |
| BD-04 | sessionStorage legacy intacto; tarima Supabase en flujo separado. |
| BD-05 | Solo Equipo Listo; sin inventario/OS nueva; anti-doble reserva global. |

---

## 3. Modelo de datos propuesto

### 3.1 Cabecera dedicada + líneas (aprobado G0.1)

Criterios de consolidación en cabecera **antes** del pistoleo (`criteria_confirmed_at`, `criteria_confirmed_by`). No se deriva silenciosamente del primer equipo.

```text
dispatch_pallets
  id uuid PK
  pallet_code text UNIQUE NOT NULL          -- TRM-2026-00042; no reuso si CANCELADA (BD-03)
  status text CHECK (
    ABIERTA | CERRADA | VINCULADA_OUTBOUND | DESPACHADA | CANCELADA
  )
  revalidation_status text DEFAULT 'OK'
    CHECK (OK | REVALIDATION_REQUIRED | CLEARED_BY_SUPERVISOR)
  packaging_mode text DEFAULT 'UNIT_PALLET'
  client_id uuid NOT NULL                   -- BD-01: único cliente
  destination text NOT NULL                 -- BD-01: único destino
  capacity int NULL
  -- Criterios BD-01 (confirmados pre-scan)
  material_sap text NOT NULL
  valuation_bucket text NOT NULL            -- VALORADO | NOVALORADO
  brand_id uuid NOT NULL                    -- o política contractu almacenada en metadata
  model_id uuid NOT NULL
  client_contract_rule_id uuid NULL         -- ref. reglas contractuales marca/modelo
  criteria_confirmed_at timestamptz NOT NULL
  criteria_confirmed_by uuid NOT NULL
  -- Vínculo outbound / despacho
  linked_outbound_box_id uuid NULL REFERENCES boxes(id)
  dispatch_id uuid NULL REFERENCES dispatches(id)
  -- Cierre BD-02 (cabecera snapshot agregado opcional)
  closed_by uuid, closed_at timestamptz
  cancelled_at timestamptz NULL
  metadata jsonb DEFAULT {}
  opened_by uuid, opened_at timestamptz

dispatch_pallet_items
  id uuid PK
  pallet_id uuid FK dispatch_pallets ON DELETE RESTRICT
  series_id uuid FK series
  service_order_id uuid NOT NULL
  UNIQUE (series_id) WHERE removed_at IS NULL   -- BD-05
  -- Snapshot BD-02 al CIERRE (inmutable vía trigger)
  snapshot_material text
  snapshot_valuation text
  snapshot_brand_id uuid
  snapshot_model_id uuid
  snapshot_serial_number text
  snapshot_s2 text, snapshot_s3 text, snapshot_s4 text
  snapshot_sap_status text
  snapshot_taken_at timestamptz
  added_by uuid, added_at timestamptz
  removed_at timestamptz NULL
  removed_by uuid NULL
  removal_reason text NULL

dispatch_pallet_events
  id uuid PK
  pallet_id uuid
  event_type text    -- CRITERIA_CONFIRMED, SCAN_ADD, SCAN_REMOVE, CLOSE, REOPEN,
                     -- OUTBOUND_LINK, OUTBOUND_UNLINK, REVALIDATION_REQUIRED,
                     -- REVALIDATION_CLEARED, DISPATCH_CONFIRMED, CANCEL
  payload jsonb      -- incluye old/new en revalidación (BD-02)
  actor_id uuid
  created_at timestamptz

dispatch_client_contract_rules   -- BD-01 marca/modelo por cliente (G1)
  id uuid PK
  client_id uuid NOT NULL
  rule_code text NOT NULL
  allowed_brand_ids uuid[]        -- o JSON de pares marca/modelo
  allowed_model_ids uuid[]
  effective_from / effective_to
```

**Reserva (BD-05):** `dispatch_pallet_scan_add_tx` actualiza vínculo en `dispatch_pallet_items` y, si el diseño físico lo exige, un `boxes` contenedor tarima (`rack_location = PALLET`) compartido para triggers `in_dispatch_warehouse` — sin crear filas de “caja unitaria” por equipo.

### 3.2 Alternativa B (`boxes` solo como contenedor físico)

Descartada como modelo principal; solo contenedor opcional para triggers de ubicación. Semántica de negocio vive en `dispatch_pallets*`.

### 3.3 Sin tabla de “caja unitaria”

Cada equipo conserva identidad = `series.id`; la “caja” unitaria es la propia serie / OS (RF §7).

---

## 4. Matriz de estados

### 4.1 Tarima (`dispatch_pallets.status`) — BD-03

| Estado | Agregar | Retirar | Cerrar | Vincular OB | Despachar | Reabrir |
|--------|---------|---------|--------|-------------|-----------|---------|
| `ABIERTA` | Sí* | Sí | Sí | No | No | N/A |
| `CERRADA` | No | No | No | Sí† | Sí† | Supervisor/admin + motivo |
| `VINCULADA_OUTBOUND` | No | No | No | Ya vinculada | Sí† | Solo tras `OUTBOUND_UNLINK` autorizado |
| `DESPACHADA` | No | No | No | No | Hecho | **No** (ordinaria) |
| `CANCELADA` | No | No | No | No | No | No; código **no** reutilizable |

\* Requiere `criteria_confirmed_at` (BD-01).  
† Bloqueado si `revalidation_status = REVALIDATION_REQUIRED` (BD-02).

### 4.1b Sub-estado revalidación (BD-02)

| Valor | Significado |
|-------|-------------|
| `OK` | Snapshots alineados con vivo o aún ABIERTA sin chequeo outbound |
| `REVALIDATION_REQUIRED` | Divergencia detectada; **bloquea** asignación Outbound |
| `CLEARED_BY_SUPERVISOR` | Supervisor autorizó continuar; evento con old/new |

```mermaid
stateDiagram-v2
  [*] --> ABIERTA
  ABIERTA --> CERRADA: close_tx + snapshots
  CERRADA --> REVALIDATION_REQUIRED: sap_drift_detected
  CERRADA --> VINCULADA_OUTBOUND: link OB
  REVALIDATION_REQUIRED --> CLEARED: supervisor_clear
  CLEARED --> VINCULADA_OUTBOUND: link OB
  VINCULADA_OUTBOUND --> DESPACHADA: dispatch_tx
  ABIERTA --> CANCELADA: cancel
  CERRADA --> ABIERTA: reopen supervisor
  VINCULADA_OUTBOUND --> CERRADA: unlink authorized
  CANCELADA --> [*]
  DESPACHADA --> [*]
```

### 4.2 Serie (durante tarima)

| Fase | `current_status` | En Equipo Listo |
|------|------------------|-----------------|
| Elegible | `in_central_warehouse` | Sí |
| En tarima abierta | `in_dispatch_warehouse` | No |
| Despachada | `dispatched` | No |

### 4.3 Coexistencia Master Box

| Situación | Resultado esperado |
|-----------|-------------------|
| Serie en OB (`current_box_id` OB) | Rechazo tarima |
| Serie en tarima | Rechazo pistoleo OB |
| Serie `dispatched` | Rechazo ambos |
| Hermana OS en otro contenedor | Rechazo (misma regla que Outbound hoy) |

---

## 5. Matriz de permisos (objetivo G1)

Roles base alineados con `ROLES_BODEGA_DESPACHO` y `269_authz_rpc_enforce`:

| Acción | admin | supervisor | bodega | otros |
|--------|-------|------------|--------|-------|
| Ver Equipo Listo | ✓ | ✓ | ✓ | según ERP modules |
| Abrir tarima | ✓ | ✓ | ✓ | |
| Pistoleo / retiro | ✓ | ✓ | ✓ | |
| Cerrar tarima | ✓ | ✓ | ✓ | |
| Reabrir tarima CERRADA | ✓ | ✓ | **no** (BD-03) | denegado |
| Desvincular OB / limpiar revalidación | ✓ | ✓ | no | denegado |
| Confirmar despacho tarima | ✓ | ✓ | ✓ | |
| Ver historial tarima | ✓ | ✓ | ✓ | lectura amplia |

RPC: `PERFORM app_assert_any_role('admin','supervisor','bodega')` + RLS lectura autenticada.

---

## 6. Contratos API / RPC (propuesta)

### 6.1 HTTP (Next.js `src/app/api/v1/despacho/pallets/…`)

| Método | Ruta | Descripción |
|--------|------|-------------|
| `POST` | `/api/v1/despacho/pallets` | Crear tarima ABIERTA (cliente, destino, capacidad opcional) |
| `POST` | `/api/v1/despacho/pallets/[id]/confirm-criteria` | BD-01: material, valoración, marca/modelo + regla contractual |
| `GET` | `/api/v1/despacho/pallets` | Listar abiertas/cerradas (paginado, filtros) |
| `GET` | `/api/v1/despacho/pallets/[id]` | Detalle + contadores |
| `GET` | `/api/v1/despacho/pallets/[id]/items` | Series paginadas (S1–S4, material, OS) |
| `POST` | `/api/v1/despacho/pallets/[id]/scan` | Body: `{ token, idempotencyKey }` |
| `POST` | `/api/v1/despacho/pallets/[id]/remove` | Body: `{ seriesId, reason }` |
| `POST` | `/api/v1/despacho/pallets/[id]/close` | Cierre + snapshots |
| `POST` | `/api/v1/despacho/pallets/[id]/reopen` | BD-03: supervisor/admin + motivo |
| `POST` | `/api/v1/despacho/pallets/[id]/link-outbound` | Vincular tarima cerrada a OB (bloqueado si revalidation) |
| `POST` | `/api/v1/despacho/pallets/[id]/unlink-outbound` | Desvincular antes de reabrir |
| `POST` | `/api/v1/despacho/pallets/[id]/clear-revalidation` | BD-02: supervisor + motivo + payload old/new |
| `POST` | `/api/v1/despacho/pallets/dispatch` | Escanear `pallet_code` + datos conduce → salida |
| `GET` | `/api/v1/despacho/pallets/lookup` | Por serie / OS / material (historial) |

`maxDuration` ≥ 60 en scan batch; paginación obligatoria en items.

### 6.2 RPC PostgreSQL (obligatorio para concurrencia)

| RPC | Responsabilidad |
|-----|-----------------|
| `dispatch_pallet_open_tx(...)` | Código TRM, fila ABIERTA sin criteria confirmados |
| `dispatch_pallet_confirm_criteria_tx(...)` | BD-01: fija criterios + `criteria_confirmed_at` |
| `series_resolve_scan_token(p_token text)` | Match `serial_number` \| `s2` \| `s3` \| `s4` |
| `dispatch_pallet_scan_add_tx(...)` | Rechaza si criteria no confirmados; valida BD-01/BD-05 |
| `dispatch_pallet_remove_tx(...)` | Liberar reserva si ABIERTA |
| `dispatch_pallet_close_tx(...)` | CERRADA; escribe snapshots BD-02 en ítems |
| `dispatch_pallet_check_sap_drift_tx(...)` | Compara vivo vs snapshot; puede setear `REVALIDATION_REQUIRED` |
| `dispatch_pallet_clear_revalidation_tx(...)` | BD-02 supervisor |
| `dispatch_pallet_link_outbound_tx(...)` | BD-03; falla si revalidation pendiente |
| `dispatch_pallet_unlink_outbound_tx(...)` | BD-03 previo a reopen |
| `dispatch_pallet_reopen_tx(...)` | BD-03 supervisor/admin; motivo obligatorio |
| `dispatch_pallet_cancel_tx(...)` | CANCELADA; preserva historial |
| `dispatch_pallet_dispatch_tx(...)` | DESPACHADA; `dispatches`/`dispatch_items` |

**Idempotencia:** tabla `rpc_idempotency_keys` o patrón existente en `warehouse_log_movement_internal` (misma clave → misma respuesta).

**Errores estables:** `CRITERIA_NOT_CONFIRMED`, `NOT_IN_EQUIPO_LISTO`, `ALREADY_RESERVED`, `SAP_BLOCKED`, `CONSOLIDATION_MISMATCH`, `PALLET_CLOSED`, `SIBLING_CONFLICT`, `REVALIDATION_REQUIRED`, `OUTBOUND_LINK_BLOCKED`, `REOPEN_FORBIDDEN`, `PALLET_CODE_NOT_REUSABLE`.

---

## 7. Elegibilidad (RF-03) — reglas en servidor

Un token es aceptado solo si:

1. Resuelve a serie(s) OS vía `series_resolve_scan_token`.
2. `current_status = in_central_warehouse` **o** ya en la misma tarima (re-scan).
3. Pasa filtro Equipo Listo (auditoría taller — misma lista de acciones que `248`).
4. `sapValidationReader.authorize(..., 'dispatch')` equivalente SQL (Obsoleto bloqueado).
5. Material y `valuation_bucket` coinciden con criterios **confirmados** (BD-01).
6. Marca/modelo cumplen reglas contractuales del cliente (BD-01).
7. `current_box_id` IS NULL o = contenedor tarima (no OB master ni otra tarima).
8. Hermanas de OS no en otro contenedor activo.

---

## 8. Consolidación (RF-04 / BD-01)

### Flujo UI obligatorio

1. Operador crea tarima (`ABIERTA`) con **cliente** y **destino**.
2. Pantalla muestra y exige confirmación de: material SAP, valoración (`VALORADO` / `NOVALORADO`), marca y modelo (según reglas contractuales cargadas para ese cliente).
3. `POST …/confirm-criteria` → `criteria_confirmed_at`.
4. Solo entonces se habilita pistoleo.

### Validación en scan

- Material escaneado (desde `series`) debe ser igual al criterio (un solo material; **no** modo IPTV multi-material en tarima salvo futura decisión explícita — BD-01 exige un material).
- Valoración clasificada con `classifyValuationBucket` debe coincidir con `valuation_bucket`.
- Marca/modelo de la serie deben satisfacer `dispatch_client_contract_rules` (o par fijo si la regla es 1:1).

---

## 9. Cambios SAP post-cierre (RF-10 / BD-02)

### Momento snapshot

Al ejecutar `dispatch_pallet_close_tx`, por cada ítem activo persistir en columnas `snapshot_*`: material, valoración, `brand_id`, `model_id`, `serial_number`, `s2`–`s4`, `sap_status`.

### Detección de divergencia

Antes de `link_outbound` o en job explícito `dispatch_pallet_check_sap_drift_tx`:

- Comparar campos vivos en `series` (+ catálogo marca/modelo) vs `snapshot_*`.
- Si cualquier campo relevante difiere → `revalidation_status = REVALIDATION_REQUIRED` + evento `REVALIDATION_REQUIRED` con `{ field, snapshot_value, live_value }`.

### Bloqueo y desbloqueo

- **Bloquear** `link_outbound` y cualquier asignación a Outbound mientras `REVALIDATION_REQUIRED`.
- Supervisor ejecuta `clear_revalidation` con motivo; registrar usuario, fecha, valores anteriores (snapshot) y nuevos (vivo) en `dispatch_pallet_events`.
- **No** `UPDATE` de columnas `snapshot_*` tras el cierre (integridad histórica).
- Packing list e historial leen **snapshot**, no valores vivos.

---

## 9.1 BD-04 — Convivencia sessionStorage

| Modalidad | Persistencia | Origen equipos |
|-----------|--------------|----------------|
| Tarima OB (legacy) | `sessionStorage` `tc-erp.despacho.outbound-tarimas.v1` | Cajas OB ya armadas |
| Tarima unitaria (nueva) | Supabase `dispatch_pallets*` | Equipo Listo → scan |

- G1: nuevo tab/panel **sin** modificar `handleArmarTarima`, `dissolveTarima`, `TARIMA_STORAGE_KEY`.
- No importar/exportar entre modalidades.

---

## 9.2 BD-05 — Reserva e inventario

- Elegibilidad = misma regla Equipo Listo + `current_status = in_central_warehouse` + sin reserva activa en `dispatch_pallet_items` u OB (`current_box_id` hacia OUTBOUND/PALLET).
- Reserva **no** inserta OS nueva ni mueve inventario a otra bodega lógica: solo vínculo tarima + transición a `in_dispatch_warehouse` vía contenedor/trigger existente.
- Retiro en ABIERTA libera ítem y, si aplica, devuelve elegibilidad a Equipo Listo.

---

## 10. Seguridad y concurrencia

| Escenario | Control |
|-----------|---------|
| Dos operadores, misma serie | `SELECT … FOR UPDATE` en RPC scan |
| S2 vs S1 mismo equipo | `series_resolve_scan_token` → misma fila |
| Doble clic / reintento HTTP | `p_idempotency_key` |
| Master Box vs tarima | Unique partial `dispatch_pallet_items(series_id)` + check `current_box_id` |
| Cierre concurrente | `FOR UPDATE` cabecera tarima |
| Doble despacho | Transacción salida + estado `dispatched` (patrón `warehouse_salida_tx`) |
| Bypass cliente | Prohibir updates directos; revocar GRANT ampliado si existiera |

Ampliar trigger `series_sync_status_from_box_location` solo si se usa `boxes` con rack `PALLET`.

---

## 11. Rendimiento

- Índices: `dispatch_pallet_items(pallet_id)`, `(series_id) WHERE removed_at IS NULL`, búsqueda por `pallet_code`.
- Reutilizar índices `idx_series_s2/s3/s4` para resolución token.
- Paginación items tarima (50–100); nunca cargar cola Equipo Listo completa en tarima.
- Contadores: `COUNT(*)` en SQL o columna `item_count` mantenida en trigger.
- Historial: patrón `327–329` (funciones SECURITY DEFINER + grants authenticated).

---

## 12. Inventario de archivos a tocar (G1+)

### Nuevos (previsto)

| Área | Archivos |
|------|----------|
| SQL | `supabase/migrations/3xx_dispatch_pallet_*.sql` |
| API | `src/app/api/v1/despacho/pallets/**` |
| UI | `src/app/(erp)/despacho/PalletPanel.tsx` (o tab en `page.tsx`) |
| Dominio | `src/modules/despacho/application/pallet/*`, políticas consolidación |
| Tests | `*.test.ts` políticas + contratos RPC (vitest + SQL fixtures) |
| Impresión | Extender `printOutboundDetalle.ts` / nueva plantilla packing list tarima |

### Existentes — solo integración cuidadosa (no romper Master Box)

| Archivo | Tipo de cambio |
|---------|----------------|
| `src/app/(erp)/despacho/page.tsx` | Nuevo tab tarima Supabase; **BD-04:** no alterar tarima sessionStorage ni pistoleo OB |
| `src/app/(erp)/despacho/DespachoSalidaModal.tsx` | Aceptar tarimas cerradas además de OB |
| `src/lib/database/warehouse.ts` | Wrapper salida tarima |
| `src/modules/despacho/outboundMaterialValuationPolicy.ts` | Extraer helper compartido tarima/OB |
| `src/lib/sap/equipmentSerialSlots.ts` | Reutilizar sin cambio |

---

## 13. Plan de migración y rollback

### Migración forward

1. Crear tablas `dispatch_pallets`, `dispatch_pallet_items`, `dispatch_pallet_events`.
2. Secuencia / función `next_pallet_code()` (estilo `next_dispatch_batch_number`).
3. RPC scan/close/dispatch con asserts de rol.
4. Grants `authenticated` SELECT + EXECUTE RPC (patrón `331`).
5. Feature flag `DISPATCH_UNIT_PALLET_V1` (env) — UI oculta hasta QA PASS.
6. Deploy app + migración en ventana acordada.
7. Capacitación: dos modalidades coexisten (BD-04); tarima Supabase ≠ tarima sessionStorage OB.

### Rollback

1. Flag off → UI solo Master Box.
2. Tarimas ABIERTAS: script ops libera `current_box_id` / items (si aplica).
3. Drop RPC → tablas (solo si sin despachos vinculados); preferir dejar tablas lectura histórica.

---

## 14. Plan de pruebas y escenarios QA (G0.1)

### Casos base (T01–T14)

| ID | Caso |
|----|------|
| T01 | Crear tarima ABIERTA (cliente + destino) |
| T02 | Rechazo scan sin confirm-criteria |
| T03 | Confirm-criteria → pistoleo S1 |
| T04 | Pistoleo S3 misma OS |
| T05 | Rechazo serie no listo |
| T06 | Rechazo Obsoleto SAP |
| T07 | Rechazo material o valoración ≠ criterio |
| T08 | Rechazo marca/modelo fuera de contrato |
| T09 | Concurrencia doble scan misma serie |
| T10 | Retiro y re-eligibilidad Equipo Listo |
| T11 | Cierre + snapshots en ítems |
| T12 | Divergencia SAP → REVALIDATION_REQUIRED → bloqueo OB |
| T13 | Supervisor clear-revalidation → link OB |
| T14 | Despacho → DESPACHADA; reopen denegado |
| T15 | Regresión Master Box + sessionStorage tarima (BD-04) |

### Escenarios QA-BD (referencia cruzada)

Detalle en auditoría § G0.1: **QA-BD01-01…QA-BD05-03** (17 escenarios).

---

## 15. Estimación y dictamen arquitectónico

| Criterio | Valor |
|----------|-------|
| Complejidad global | **XL** |
| Riesgo regresión Master Box / sessionStorage | Medio (mitigable: flag + panel aislado BD-04) |
| Alineación BD-01…BD-05 | Alta en diseño 3.1 |
| Dictamen | **`G0_APPROVED_WITH_BUSINESS_DECISIONS`** — listo para kickoff G1 |

---

## Referencias código (anclas)

- Equipo Listo API: `src/app/api/v1/despacho/equipo-listo/route.ts`
- Cola listo SQL: `supabase/migrations/248_workshop_list_listo_page_sync.sql`
- Pistoleo Outbound: `src/app/(erp)/despacho/page.tsx` (`handleScanToBox`)
- Política material/valoración: `src/modules/despacho/outboundMaterialValuationPolicy.ts`
- Salida definitiva: `warehouse_salida_tx` (`117_warehouse_salida_close_box.sql`)
- Sync ubicación: `20260905004109_enforce_dispatch_warehouse_location.sql`
- Tarima ephemeral: `TARIMA_STORAGE_KEY` en `despacho/page.tsx`