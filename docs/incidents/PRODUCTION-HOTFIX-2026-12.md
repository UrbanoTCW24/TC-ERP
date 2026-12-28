# Producción — Hotfix P0 (diciembre 2026)

**Base app:** `develop` @ `9ce37a39` + migraciones `349`–`350` (P0-03: SQL diagnóstico; migración `351+` cuando QA cierre causa)
**Dictamen objetivo:** `TC_ERP_PRODUCTION_INCIDENTS_RESOLVED` (tras apply en prod con GO único)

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
| **Estado** | Investigación prod **sin SQL destructivo**; reproducir en QA aislado |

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

**Siguiente numeración:** `351_*` reservada; aplicar solo tras causa demostrada en QA (no atribuir a KPI sin evidencia).

- SQL diagnóstico: `docs/incidents/P0-03-CAC-420963771-1-diagnostic.sql`
- Script QA: `npx tsx scripts/qa/incident-cac-classify-isolated.mts`

## G985 — series contradictorias

Incidencia registrada. **No** relajar validación ni borrar reglas de material/valoración. Evidencia en auditorías PX/G985 existentes.

## Orden apply prod (GO único)

1. Backup / ventana acordada  
2. `349_hotfix_p0_01_restore_qc_listo_prediag_trigger.sql` → smoke QC (in_validation → in_central_warehouse)  
3. `350_hotfix_p0_02_kpi_event_ledger_composite_pk.sql` → sync KPI / feed audit (sin 42P10)  
4. P0-03: aplicar migración/código adicional solo tras repro en QA aislado  

Sin `db push` masivo. Sin desactivar triggers. Sin UPDATE manual en series históricas.