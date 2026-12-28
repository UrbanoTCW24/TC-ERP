# CAC — Hotfix performance P0 (diciembre 2026)

| Campo | Valor |
|-------|--------|
| **Prod** | `gpvocfptmsskgfpacadl` |
| **Guía** | `420963771-1` (39 recibidos) |
| **Síntoma** | RPC `classify_equipment_batch_tx` 504 · PG `57014` · ~101–125 s Vercel |
| **Migración** | `352_cac_series_active_service_order_index_predicates.sql` |
| **Dictamen objetivo** | `CAC_PRODUCTION_PERFORMANCE_RESOLVED` (tras apply prod + clasificación real) |

## Causa

`series_active_service_order` (cuerpo 318 re-aplicado por 351) sin predicados explícitos → seq scan (~62k cost). Con `IS NOT NULL` + `<> ''` en columnas normalizadas → índices parciales (~3 cost).

## Apply

1. QA: `352` + `EXPLAIN (ANALYZE, BUFFERS)` sobre `series_active_service_order('serie-ejemplo')`
2. Pruebas 1 / 5 / 10 / 39 equipos
3. Prod: solo con GO + backup (sin cambios en este doc hasta Antonio)

## API (app)

`POST /api/v1/backoffice/classify-equipment-batch` devuelve `outcome`:

- `success` · `partial_success` (HTTP 200)
- `infrastructure_timeout` (HTTP 504, sin reintentos ciegos en olas siguientes)
- `rejected_all` / `error` (HTTP 422)

## No tocar

G985 finalize · KPI · Tarimas · Reportes · datos históricos