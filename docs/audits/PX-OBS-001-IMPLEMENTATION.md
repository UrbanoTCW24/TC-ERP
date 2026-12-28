# PX-OBS-001 — Recepción PX Obsoletos + validación SAP

**Rama sugerida:** `feature/px-obs-001`  
**Migraciones:** `325`–`326`, correctivas `333`–`336`  
**Dictamen implementación:** `FUNCTIONAL_PASS` (smoke aislado) · `READY_FOR_INDEPENDENT_VALIDATION` (pendiente GATE 8 masivo 80 y no regresión UI Vigentes/CAC)

---

## 1. Correcciones OBS-VAL (333–336)

| ID | Entrega |
|----|---------|
| OBS-VAL-001 | `px_reception_prediag_readiness` exime `inventory_destination = 'OBSOLETE'` (333) |
| OBS-VAL-002 | `finalize_px_reception_prep_one_box_tx` asigna `OBSOLETO` vs `BODEGA_CENTRAL` (333) |
| OBS-VAL-003 | `sap_g985_publish_inventory_snapshot` dedupe + conflicto; catálogo obsoleto rechaza duplicados inconsistentes (333) |
| OBS-VAL-004 | Trigger `trg_receptions_px_destination_guard` + bypass en `set_px_reception_destination_tx` (333) |
| OBS-VAL-005 | Log `capture_rejected_sap` tras RPC en `pxReceptionCapture.ts` (fuera de transacción revertida) |
| OBS-VAL-006 | Rollback borrador `supabase/rollbacks/333_px_obs_corrections_rollback.sql` (verificar en aislado antes de prod) |
| — | `replace_sap_obsolete_catalog_tx`: `DELETE … WHERE true` (334) |
| — | `GRANT EXECUTE` finalize + lookup catálogo primero / G985 solo si OS `sap_integration_status = 'Obsoleto'` (335) |
| — | `route_classified_px_reception_to_inventory`: quitar `boxes.updated_at` inexistente (336) |

## 2. Prueba funcional inicial (aislado)

**Comando:** `npm run test:qa:px-obs-001:functional`  
**Stack:** Supabase `127.0.0.1:54331` / Postgres `54332`  
**Evidencia:** `artifacts/px-obs-001-functional.json` (`verdict: PASS`, 2026-12-16)

| Paso | Resultado |
|------|-----------|
| Carga catálogo SAP (3 series) | 3 aceptadas en `sap_obsolete_serial_catalog` |
| Recepción PX + destino OBSOLETE | OK |
| Pistoleo 3 válidas | 3 `active` |
| Serie inexistente SAP | `SAP_NOT_REGISTERED` |
| Duplicado | Rechazado (`DUPLICATE` / `BOX_FULL`) |
| Pre-diagnóstico | 0 exigido (`px_reception_prediag_readiness.ok = true`) |
| Prep caja | `rack_location = OBSOLETO` |
| Finalize | 3 OS, 3 series `obsolete` |
| Taller / Bodega Central | 0 en flujo obsoleto |

**Última corrida:** recepción `3d3d1251-1971-472e-9125-65dc3c8c6bf1` — 3 OS, 3 ingresos obsoletos, 1 rechazo SAP auditado.

## 3. Pruebas unitarias

```text
npm run test:unit -- pxObsoleteSapValidation.test.ts pxRpcErrorMapping.test.ts
→ 17 passed
```

## 4. No ejecutado (NO VERIFICADO)

| Requerimiento | Motivo |
|---------------|--------|
| GATE 8 — 70/80 series, varias cajas | Script masivo pendiente |
| Playwright UI Recepción PX obsoleto | Fuera de smoke RPC |
| PX Vigentes / CAC regresión en UI | No corrida en esta sesión |
| Rollback 325+333 en clon DB | Solo borrador SQL |

## 5. Archivos núcleo PX-OBS-001

- SQL: `325`, `326`, `333`, `334`, `335`, `336`, rollbacks `325`, `333`
- App: `pxReceptionCapture.ts`, `pxRpcErrorMapping.ts`, catálogo obsoleto UI/API, `parseSapObsoletoCatalogFile.ts`
- QA: `scripts/qa/px-obs-001-functional.mts`

## 6. Aplicación en aislado

Tras `npm run supabase:isolated:reset`, aplicar en orden hasta `336` (reset incluye migraciones del repo si están en workdir aislado). Si el historial local diverge, aplicar correctivas con `psql -f` como en validación.

## 7. Dictamen

- **FUNCTIONAL_PASS** — smoke obligatorio inicial (catálogo → captura → prep → finalize → OS/bodega obsoleta) en aislado.
- **READY_FOR_INDEPENDENT_VALIDATION** — con reservas: masivo 80, no regresión Vigentes/CAC y rollback verificado.

No desplegar en producción sin aprobación explícita.