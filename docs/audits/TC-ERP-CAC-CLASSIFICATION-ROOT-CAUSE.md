# TC-ERP — CAC Classification Root Cause (G0–G1, G6)

**Fecha:** 2026-12-05  
**Rama de trabajo:** `fix/cac-classify-structured-failure`  
**Worktree:** `C:\Users\Usuario01\TC-ERP-cac-classify`  
**Baseline código:** `332989c767fd90e3bf0de3f96361ba7a6384eb53` (P1 workshop + classify `620a6e9`)  
**Producción app (referencia):** `332989c` + hotfix Taller `4a10683` vía CLI Vercel — **sin cambios CAC en ese hotfix**  
**Supabase prod (lectura G6):** `gpvocfptmsskgfpacadl` (itad-erp-guatemala)  
**Alcance:** Backoffice CAC classify — **no** Taller QC, **no** Hardening 308–310  

---

## G0 — Aislamiento

| Ítem | Estado |
|------|--------|
| Worktree limpio | `TC-ERP-cac-classify` @ `332989c` |
| Rama | `fix/cac-classify-structured-failure` |
| WIP otras ramas | Sin tocar (`security/hardening-master-plan`, `hotfix/workshop-qc-current-status`) |
| Migraciones Hardening 308–310 | No incluidas en baseline |
| Push / deploy / SQL prod | **Prohibido** en esta fase |
| Validación ejecutable | Diseñada para **Supabase aislado** (`dev:isolated` / harness classify en `src/modules/recepcion/server/`) |

---

## G1 — Mapa del flujo (as-is)

```mermaid
sequenceDiagram
  participant Op as Operador Backoffice
  participant CCG as completeCurrentGuides
  participant RG as reception_guides (browser)
  participant PEC as persistEquipmentOnComplete
  participant RPC as classify_equipment_batch_tx
  participant W as validated_write

  Op->>CCG: Finalizar guía(s)
  CCG->>RG: upsert CLASIFICADO (anticipado)
  CCG->>PEC: persistEquipmentOnComplete
  loop por sapGroup
    PEC->>RPC: classify (1 u por chunk)
    alt v_valid_units = 0
      RPC-->>PEC: RAISE EXCEPTION (pierde errors[])
    else partial/full write
      RPC->>W: INSERT OS/series
      RPC-->>PEC: JSON errors[] + service_orders[]
    end
  end
  alt osCreatedCount < expected
    CCG-->>Op: Toast error (guía NO clasificada)
  else éxito
    CCG->>RG: upsert CLASIFICADO (otra vez)
    CCG->>CCG: updateReception CLASIFICADA
  end
```

### Superficie de llamadas a `classify_equipment_batch_tx`

| Consumidor | Ruta | Notas |
|------------|------|--------|
| Browser Backoffice | `persistEquipmentOnComplete` → `classifyEquipmentBatch` → `runClassifyEquipmentBatchChunked` | **Principal CAC**; Supabase browser JWT |
| API | `POST /api/v1/backoffice/classify-equipment-batch` | Mismo runner; útil para pruebas / futuro server-first |
| Tests integración | SQL directo / harness `classifyMigrationHarness` | PG aislado |
| Legacy | `createServiceOrders` si falta `reception_guide_id` | Camino degradado; no usa batch TX canónico |

No hay otros callers de producción detectados en `src/` para este RPC (grep 2026-12-05).

### Límites transaccionales (PostgreSQL)

| Fase | Función | Mutaciones | Eventos dominio |
|------|---------|------------|-----------------|
| Preflight | `classify_equipment_batch_tx` (303+) | Solo locks (`pg_advisory_xact_lock`), arrays `v_errors` | No |
| Rechazo total preflight | `v_valid_units = 0` → **RAISE** | **Ninguna** persistida (rollback implícito) | No |
| Escritura | `classify_equipment_batch_tx_validated_write` | OS, series, ciclos, movimientos según migraciones | Tras write en 303+ |
| Post-write | `classify_equipment_batch_tx_emit_cac_events` + `emit_domain_event` | Outbox/eventos | Sí, **solo si hubo write** |

**Conclusión G2 preliminar:** sustituir `RAISE` por `RETURN` JSON en rechazo total **no** deja OS/series/eventos huérfanos **dentro del RPC**, porque `validated_write` no se invoca. Requiere migración nueva (sin tocar 308–310 hardening).

### Pérdida de información (causa raíz #1)

En `303_cac_classify_domain_events_in_tx.sql`:

```sql
IF jsonb_array_length(v_valid_units) = 0 THEN
  RAISE EXCEPTION 'No hay equipos para clasificar. %',
    coalesce(v_errors->0->>'error', 'Validación fallida.');
END IF;
```

PostgREST expone `error.message` plano. El cliente en `classifyEquipmentBatchOnce`:

- Rama `error` → `humanizeClassifyEquipmentError(error.message)`  
- **No** recibe `errors[]` con `code`, `active_os`, `active_status`, `serial_slot`.

El camino estructurado (`mapClassifyRpcPayload` + `humanizeClassifySkipError`) **solo** se usa cuando el RPC devuelve **200 + JSON**.

### Presentación engañosa (causa raíz #2)

`humanizeClassifyEquipmentError` colapsa mensajes con heurística `isDuplicateClassifyError` + `looksLikeTcInventoryDuplicate` hacia:

> «La serie X ya tiene una orden de servicio abierta **en el sistema**»

aunque el texto RPC original pudiera ser:

- `Serie duplicada: … ya está registrada con la orden **TC-NNNNN** (estado …)` (debe mostrar OS), o
- `está repetida en este mismo lote` (duplicado local, **no** OS en planta), o
- `pertenece a otra identidad de equipo activa` (`PARTIAL_SERIAL_MATCH`).

El toast del incidente (**sin** `Ref. soporte`) indica camino **legacy** (`humanizeClassifyEquipmentError`), no `humanizeClassifySkipError` (post-`620a6e9`).

### Integridad de guía (causa raíz #3)

`completeCurrentGuides.ts`:

1. **L330–353:** `reception_guides.status = 'CLASIFICADO'` **antes** de `persistEquipmentOnComplete`.  
2. Si classify falla → `return` en L386–390 con «La guía NO quedó clasificada».  
3. La fila en `reception_guides` **permanece CLASIFICADO** (transacción browser independiente).  
4. `updateReception(... CLASIFICADA)` y segundo upsert de guías (L448+) **no se ejecutan** en ese abort.

Criterio actual `osCreatedCount === expectedUnits` **no** considera:

- OS ya existentes idempotentes (`findReconciledOpenServiceOrder`).  
- Clasificación parcial entre múltiples `sapGroup`.  
- Éxito RPC con `units_skipped > 0` pero JSON válido.  
- Fallo de red **después** de commit RPC pero antes de actualizar guía.

### Idempotencia y concurrencia (G5 — as-is)

| Mecanismo | Rol |
|-----------|-----|
| `uniq_service_orders_active_main_serial` | Una OS abierta por `main_serial` |
| `series_active_service_order` | Resolución por `serial_normalized` + fallback `main_serial` |
| Advisory locks `classify_identity:*` | Orden determinista anti-deadlock en batch |
| `findReconciledOpenServiceOrder` | Ghost-success tras timeout / identity mismatch |
| Chunk size 1 + merge | Concurrencia limitada (`CLASSIFY_MAX_CONCURRENCY = 3`) |

Reintentos legítimos con misma recepción/SAP/S1–S4 pueden reutilizar OS; conflictos reales deben preservarse.

### Efectos secundarios fuera del RPC

| Artefacto | ¿Rollback si classify falla? |
|-----------|------------------------------|
| `reception_guides` early CLASIFICADO | **No** |
| `reception_guides` en tray CAC | Puede quedar desalineado |
| `receptions.status` | No actualizado si abort temprano |
| KPI / domain_events | No emitidos si no hay write |

---

## G6 — Incidente lote `70355409` / `ZTEATV45503069491`

**Clasificación evidencia:** **INSUFFICIENT EVIDENCE** para OS fantasma persistente; **SUSPECTED** duplicado en lote o rechazo total vía RAISE + mensaje legacy.

### Consultas prod (solo lectura, 2026-12-05)

| Comprobación | Resultado |
|--------------|-----------|
| `series` por serial exacto / sufijo `69491` / slots S2–S4 | **0 filas** para `ZTEATV45503069491` |
| `service_orders.main_serial` normalizado | **0** OS abiertas |
| `series_active_service_order('ZTEATV45503069491')` | **Vacío** |
| `sap_transfer_documents` / `reception_guides` por `70355409` | **0** (puede ser etiqueta UI de lote SAP distinta del número persistido) |

**No** se asume OS inexistente en el momento del click: el conflicto pudo ser transitorio, duplicado en grilla del mismo lote, o serial en otra posición S1–S4 compartiendo identidad.

### Acción operativa hasta fix

1. Repetir classify con DevTools → respuesta RPC completa.  
2. Si tras fix estructurado: usar `Ref. soporte` (`code`, `OS=`, `corr=`).  
3. Revisar grilla CAC por **misma serie en dos filas** o S2–S4 cruzadas.

---

## Decisiones de diseño (resumen — detalle en TRANSACTIONAL-INTEGRITY)

1. **G2:** Migración: rechazo total → JSON estructurado; mantener `RAISE` para auth, permisos, fallos técnicos inesperados en `validated_write`.  
2. **G3:** Cliente: si `errors?.length` en body aunque HTTP 200, nunca degradar a heurística OS genérica.  
3. **G4:** Eliminar CLASIFICADO anticipado; criterio de cierre basado en verificación servidor (manifest vs OS/series) + idempotencia.  
4. **Fase 2 opcional:** RPC `finalize_cac_guide_classification_tx` que una classify + estado guía + recepción en una TX (evaluar alcance).

**Siguiente paso:** implementación en worktree aislado + matriz G7 (ver `TC-ERP-CAC-REGRESSION-EVIDENCE.md`).

---

## Commit 1 — Implementado (RC1, sin deploy)

**Migración:** `312_cac_classify_structured_total_rejection.sql` (evita colisión **311** Hardening y **308–310**).

### Contrato JSON — rechazo total preflight (después)

```json
{
  "rejected_all": true,
  "classification_outcome": "rejected_all",
  "service_orders": [],
  "series_ids": [],
  "errors": [ { "code": "PARTIAL_SERIAL_MATCH", "main_serial": "…", "active_os": "TC-…", "error": "…" } ],
  "units_processed": 0,
  "units_skipped": 1,
  "correlation_id": "<p_correlation_id | reception_id>"
}
```

**Antes:** PostgREST `error` + mensaje plano `No hay equipos para clasificar. …` (sin `errors[]`).

**Sin cambio:** éxito total, éxito parcial (`service_orders.length > 0` + `errors[]`), `RAISE` en auth / `p_units` vacío / fallos en `validated_write`.

### Cliente (`mapClassifyRpcPayload`)

- Detecta `rejected_all` y expone `rejectedAll` + `error` / `skippedErrors` (no trata como éxito).
- `persistEquipmentOnComplete` sigue con `osCreatedCount === 0` si no hay `data`.
- API `POST /api/v1/backoffice/classify-equipment-batch` devuelve HTTP **200** con `error` + `rejectedAll: true` — **no** es clasificación exitosa.

### Compatibilidad despliegue

| Orden seguro | Notas |
|--------------|-------|
| SQL **311** + app con runner actualizado | Recomendado (atomico) |
| Solo SQL 311 sin app | Mejor que antes (JSON), pero consumidores legacy solo ven mensaje en body |
| Solo app sin SQL | Sin cambio (sigue RAISE) |

**Gate RC1 (2026-12-05):** dictamen **PARTIAL** — colisión ledger `311` Hardening vs CAC; función certificada OOB en aislado; ver `TC-ERP-CAC-RC1-FULLSTACK-CERTIFICATION.md`.

**Commit 2 pendiente:** cierre transaccional de guías (`completeCurrentGuides` early CLASIFICADO) — **no incluido en RC1**.