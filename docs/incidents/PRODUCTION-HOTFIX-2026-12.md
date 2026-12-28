# Producción — Hotfix P0 (diciembre 2026)

**Base app:** `develop` @ `8ed97e28`+ · migraciones `349`–`351`  
**Ejecución prod:** 2026-12-28 — ver `artifacts/incidents/PRODUCTION-HOTFIX-EXECUTION-2026-12-28.json`
**Dictamen:** `TC_ERP_PRODUCTION_INCIDENTS_RESOLVED` — cierre formal: [P0-INCIDENTS-CLOSURE-2026-12.md](./P0-INCIDENTS-CLOSURE-2026-12.md)

## P0-01 — QC / Equipo listo

| | |
|---|---|
| **Causa** | `305` sobrescribió `trg_series_cac_ingreso_requires_prediag` incluyendo `OLD.in_validation` |
| **Corrección** | `349_hotfix_p0_01_restore_qc_listo_prediag_trigger.sql` (= cuerpo `306`) |
| **Rollback SQL** | Re-aplicar solo la función de `305_prediag_bodega_ingreso_messages_and_guard.sql` líneas 3–33 (**no recomendado**) |
| **Validación** | Transición `in_validation` → `in_central_warehouse` sin prediag; prediag sigue obligatorio en ingreso bodega CAC/PX |

Series referencia: `230886302839`, `230852774157` (guía REC-800212).

## P0-02 — KPI 42P10

| | |
|---|---|
| **Causa** | PK `kpi_event_ledger` solo `audit_id`; código usa `onConflict: audit_id,proceso,metrica,dimension_key` |
| **Corrección** | `350_hotfix_p0_02_kpi_event_ledger_composite_pk.sql` (= `256` + preflight duplicados) |
| **Rollback** | Solo con backup + ventana; restaurar PK `(audit_id)` **fallará** si existen varias métricas por audit |
| **Validación** | `npm run test:unit` → `kpiLedgerIdentity.test.ts`; feed KPI sin 42P10 |

## P0-03 — CAC guía 420963771-1

| | |
|---|---|
| **RPC** | `classify_equipment_batch_tx` → `classify_equipment_batch_tx_validated_write` (317/318) |
| **Estado** | **CERRADO** — apply `351` en prod; ver cierre formal |

Consultas diagnóstico (solo lectura en prod):

```sql
-- Recepción / guía
SELECT id, guide_number, status FROM public.receptions WHERE guide_number ILIKE '%420963771%';

-- Unidades SAP vs clasificadas
SELECT st.id, st.status, st.expected_units
FROM public.sap_transfers st
JOIN public.receptions r ON r.id = st.reception_id
WHERE r.guide_number ILIKE '%420963771%';

-- Errores recientes classify (erp_audit / domain_events si aplica)
```

**Corrección:** `351_hotfix_p0_03_restore_cac_classify_318_perf.sql` (cuerpo 318; prod tenía `validated_write` sin `serial_normalized` tras 317>318).

- Causa demostrada: timeout/seq-scan en classify masivo + guía sin OS (`420963771-1`, 39 recibidas, 0 OS).
- SQL diagnóstico: `docs/incidents/P0-03-CAC-420963771-1-diagnostic.sql`
- Validación operativa: reclasificar lote en UI tras apply 351.

## G985 — series contradictorias

Incidencia registrada. **No** relajar validación ni borrar reglas de material/valoración. Evidencia en auditorías PX/G985 existentes.

## Orden apply prod (GO único)

1. Backup / ventana acordada  
2. `349_hotfix_p0_01_restore_qc_listo_prediag_trigger.sql` → smoke QC (in_validation → in_central_warehouse)  
3. `350_hotfix_p0_02_kpi_event_ledger_composite_pk.sql` → sync KPI / feed audit (sin 42P10)  
4. P0-03: aplicar migración/código adicional solo tras repro en QA aislado  

Sin `db push` masivo. Sin desactivar triggers. Sin UPDATE manual en series históricas.

---

## Cierre operativo (2026-12-28 — Antonio)

**Dictamen:** `TC_ERP_PRODUCTION_INCIDENTS_RESOLVED`

| Módulo | Resultado |
|--------|-----------|
| Taller / QC / Equipo listo | Operativo (P0-01) |
| KPI sync | Recuperado; PK compuesta; 500 evt/lote, 0 dup compuesta (P0-02) |
| CAC classify | Operativo post-351; guía `420963771-1`: 5 OS (`TC-105791`–`105795`) + bandeja |

**Observaciones pendientes (estabilización 5 días hábiles):** ver [P0-INCIDENTS-CLOSURE-2026-12.md](./P0-INCIDENTS-CLOSURE-2026-12.md) — OBS-01 rendimiento CAC · OBS-02 KPI histórico · OBS-03 23505/dedup · OBS-04 G985.