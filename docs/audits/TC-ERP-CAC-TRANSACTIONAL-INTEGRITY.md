# TC-ERP — CAC Transactional Integrity Design (G2–G5)

**Estado:** Propuesta aprobada para implementación (pre-código)  
**Baseline:** `332989c` · Rama `fix/cac-classify-structured-failure`  
**Sin SQL productivo hasta release gate explícito**

---

## 1. Objetivos

- Una sola verdad operativa: guía CAC clasificada **iff** inventario (OS + series + SAP) coincide con el manifest.  
- Errores de negocio **estructurados**, trazables (`correlation_id`, `code`, `active_os`).  
- Reintentos e idempotencia **sin** duplicar OS/series/eventos/KPI.  
- Sin debilitar identidad S1–S4, RLS ni guards de OS activa.

---

## 2. Contrato RPC propuesto (G2)

### 2.1 Respuesta exitosa HTTP (PostgREST `data`)

Siempre JSON objeto (nunca `null`):

```json
{
  "service_orders": [],
  "series_ids": [],
  "units_processed": 0,
  "units_skipped": 3,
  "errors": [
    {
      "code": "ACTIVE_MAIN_SERIAL_RACE",
      "main_serial": "ZTEATV45503069491",
      "serial": "ZTEATV45503069491",
      "serial_slot": "S1",
      "active_os": "TC-12345",
      "active_status": "INGRESADO",
      "error": "Serie duplicada: … orden TC-12345 …"
    }
  ],
  "classification_outcome": "rejected_all"
}
```

| `classification_outcome` | Significado |
|----------------------------|-------------|
| `success_all` | `units_skipped = 0`, hay `service_orders` |
| `success_partial` | `units_processed > 0` y `units_skipped > 0` |
| `rejected_all` | `units_processed = 0`, `errors.length > 0` |
| `rejected_empty_input` | Sin unidades válidas (mantener mensaje claro) |

### 2.2 Cambio SQL (migración nueva, p. ej. `304_cac_classify_structured_total_rejection.sql`)

Reemplazar bloque:

```sql
IF jsonb_array_length(v_valid_units) = 0 THEN
  RAISE EXCEPTION ...
END IF;
```

Por:

```sql
IF jsonb_array_length(v_valid_units) = 0 THEN
  RETURN jsonb_build_object(
    'service_orders', '[]'::jsonb,
    'series_ids', '[]'::jsonb,
    'units_processed', 0,
    'units_skipped', v_skipped,
    'errors', v_errors,
    'classification_outcome', 'rejected_all'
  );
END IF;
```

**Verificación previa al merge (hecha en auditoría):**

- Preflight no llama `validated_write` → sin OS/series/movimientos/eventos.  
- Locks advisory son transaccionales; `RETURN` libera al commit.  
- `emit_domain_event` solo post-write → sin eventos en rechazo total.

### 2.3 Qué sigue siendo `RAISE EXCEPTION`

| Caso | Motivo |
|------|--------|
| `auth.uid() IS NULL` | Auth — no enmascarar como éxito |
| Payload inválido (`p_units` vacío/null) | Error cliente |
| Fallos en `validated_write` (único, FK, RLS interno) | Error técnico; rollback TX |
| Errores no capturados en writer | Integridad |

### 2.4 Compatibilidad frontend (G17)

- Cliente actual ya parsea `errors[]` si `data` existe.  
- Añadir lectura opcional de `classification_outcome` (no rompe clientes viejos).  
- API `POST /api/v1/backoffice/classify-equipment-batch` devuelve mismo shape.

---

## 3. Presentación de errores (G3)

### Fuente de verdad

1. `skippedErrors[]` / `errors[]` del payload → `humanizeClassifySkipError`.  
2. `humanizeClassifyEquipmentError` **solo** si PostgREST `error` sin JSON estructurado.

### Reglas

| Código | Título UI | Mostrar OS |
|--------|-----------|------------|
| `ACTIVE_MAIN_SERIAL_RACE` | Serie ya registrada en TC | Sí, si `active_os` en payload |
| `PARTIAL_SERIAL_MATCH` | Conflicto identidad S1–S4 | Sí |
| `EQUIPMENT_IDENTITY_MISMATCH` | Conflicto identidad S1–S4 | Sí |
| `BATCH_DUPLICATE_*` | Duplicado en el mismo lote | **No** inventar OS |
| `INVALID_MAIN_SERIAL` | No se pudo clasificar | No |
| Permisos / RLS | Sin permiso para clasificar | No |

- Siempre anexar `Ref. soporte` (`formatClassifySupportReference`).  
- **Prohibido** mapear duplicado de lote a «OS abierta en el sistema» (regresión test CAC-04 vs CAC-05).

### Ajuste cliente

En `classifyEquipmentBatchOnce`: si `data` parseado tiene `errors?.length > 0` y `!service_orders?.length`, tratar como resultado estructurado (no rama `error` PostgREST).

---

## 4. Cierre transaccional de guía (G4)

### 4.1 Problema actual

Escritura distribuida:

1. Browser: `reception_guides` CLASIFICADO (early)  
2. RPC classify (server TX)  
3. Browser: `reception_guides` + `receptions` (late)  

No hay atomicidad global → inconsistencia visible.

### 4.2 Fase P0 (mínimo, sin RPC nuevo de finalize)

| Paso | Cambio |
|------|--------|
| A | **Eliminar** upsert anticipado L330–353 en `completeCurrentGuides`. |
| B | Introducir `evaluateCacGuideClassificationOutcome()` (TypeScript puro, testeable): |

Entrada:

- `expectedUnits` por manifest (`guideItems` × series válidas).  
- Resultados acumulados por `sapGroup`: `{ created, reconciled, skipped, errors, diagnostic }`.  
- Consulta opcional post-RPC: OS existentes para `(reception_id, sap_transfer_id, main_serial set)` vía reconcile helper.

Salida:

- `canMarkGuideClassified: boolean`  
- `reason: 'all_units_linked' | 'partial_failure' | 'business_reject' | 'technical_error'`  
- `linkedUnitCount` (incluye idempotent reuse, no solo `osCreatedCount++`).

| C | Solo si `canMarkGuideClassified`: upsert `reception_guides` CLASIFICADO + `updateReception` CLASIFICADA. |
| D | Si falla: mantener / revertir guía a estado pendiente (`PENDIENTE` o equivalente existente — **sin nuevo enum**). |

### 4.3 Fase P1 (preferente servidor)

Nuevo RPC propuesto (diseño, no implementado aún):

`finalize_cac_guide_classification_tx(p_reception_id, p_guide_numbers[], p_manifest jsonb, p_correlation_id)`

Una transacción:

1. Validar permisos / rol recepción.  
2. Invocar lógica classify (o validar ya clasificado idempotente).  
3. Actualizar `reception_guides` + flags recepción.  
4. Emitir eventos dominio una vez.

Rollback total si cualquier unidad requerida falla (política «todo o nada» por guía, configurable por manifest).

**Orden despliegue:** P0 cliente + migración structured failure primero; P1 RPC finalize en RC separado.

### 4.4 Escenarios G4 cubiertos

| Escenario | P0 | P1 |
|-----------|----|----|
| Reintento tras éxito parcial | Reconcile + count linked | Idempotente en TX |
| Dos operadores misma guía | Locks RPC + advisory | Lock recepción/guía |
| Red caída post-commit RPC | Polling reconcile + no CLASIFICADO sin verify | TX única |
| Fallo upsert guía tras RPC OK | Guía pendiente + mensaje «inventario OK, reintente cerrar guía» | Mismo TX |

---

## 5. Idempotencia y concurrencia (G5)

**Preservar:**

- Índice `uniq_service_orders_active_main_serial`.  
- Preflight S1–S4 en 303.  
- `findReconciledOpenServiceOrder` para ghost success.

**Pruebas obligatorias (extracto G7):** CAC-08, CAC-09, CAC-10, CAC-15, CAC-16.

**KPI / domain_events:** asserts en integración — sin segundo `equipment.batch_classified` para mismo `correlation_id` + manifest hash (extender 302/303 si hace falta clave dedup documentada en RC).

---

## 6. Rollback y riesgos

| Riesgo | Mitigación |
|--------|------------|
| Cliente viejo ignora `classification_outcome` | Sigue leyendo `errors[]` / `service_orders` |
| Falsos positivos «guía no clasificada» tras P0 | Reconcile counts + mensaje operativo |
| Migración RPC | Solo reemplaza RAISE por RETURN en rama sin write |
| Rollback app | Revertir deploy; DB compatible (función reemplazable) |

---

## 7. Commits planificados (G9)

1. `fix(cac): preserve structured classification failures` — SQL + runner + tests CAC-02,15,17  
2. `fix(cac): enforce transactional guide completion` — completeCurrentGuides + evaluator + tests CAC-01,03–12,18,19  
3. `test(cac): certify classification integrity and retries` — matriz G7 + evidencia en REGRESSION-EVIDENCE  