# CAC — Hotfix performance P0 (diciembre 2026)

| Campo | Valor |
|-------|--------|
| **Prod** | `gpvocfptmsskgfpacadl` |
| **Guía** | `420963771-1` (39 recibidos) |
| **Síntoma** | RPC `classify_equipment_batch_tx` 504 · PG `57014` · ~101–125 s Vercel |
| **Migración** | `352_cac_series_active_service_order_index_predicates.sql` |
| **Dictamen** | `CAC_PRODUCTION_PERFORMANCE_RESOLVED` (2026-12-28) |
| **Commit Vercel** | `7ae1fc99` → https://tc-erp.vercel.app |
| **Migración prod** | `352` aplicada en `gpvocfptmsskgfpacadl` |

## Causa

`series_active_service_order` (cuerpo 318 re-aplicado por 351) sin predicados explícitos → seq scan (~62k cost). Con `IS NOT NULL` + `<> ''` en columnas normalizadas → índices parciales (~3 cost).

## Validación

- **QA:** `352` + `EXPLAIN` → Index Only Scan `idx_series_serial_normalized_active_lookup`
- **Prod post-352:** `series_active_service_order('48575443B8E967A8')` ~31 ms (1 fila)
- **352 ⊃ 322:** `OFFSET 0` + predicados `IS NOT NULL` / `<> ''` (test `cacSeriesActiveServiceOrder352.migration.test.ts`)
- **Guía `420963771-1`:** 12 OS conciliadas; clasificar **solo pendientes** (~27)

## API (app)

`POST /api/v1/backoffice/classify-equipment-batch` devuelve `outcome`:

- `success` · `partial_success` (HTTP 200)
- `infrastructure_timeout` (HTTP 504, sin reintentos ciegos en olas siguientes)
- `rejected_all` / `error` (HTTP 422)

## No tocar

G985 finalize · KPI · Tarimas · Reportes · datos históricos