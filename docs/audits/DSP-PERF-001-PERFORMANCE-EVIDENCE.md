# DSP-PERF-001 — Evidencia de rendimiento (aislado)

Actualizado: 2026-12-15T23:43:36Z (certificación `npm run test:qa:dsp-perf-001:full`)

## Entorno

- Supabase aislado: API `127.0.0.1:54331`, DB `127.0.0.1:54332`
- Next producción local: `build:isolated` + `next start -p 3001` (`.env.isolated.qa`)
- Migraciones DSP: **327–332** (incl. `dispatch_history_group_heads`, grants `authenticated`, `work_mem` list RPC)
- Artefacto JSON: `artifacts/dsp-perf-001-full-cert.json`

## Escalabilidad list RPC (`list_despacho_history_groups_page`, page 25)

| Despachos seed (`DSP-SCALE-*`) | p50 ms | p95 ms | Objetivo p95 ≤ 1000 ms |
|-------------------------------|--------|--------|-------------------------|
| 1 000 | 59.6 | 167.4 | ✓ |
| 10 000 | 39.4 | 64.2 | ✓ |
| 50 000 | 172.0 | 191.6 | ✓ |

## Concurrencia (20 conexiones PG, mismo RPC)

| Usuarios paralelos | p95 ms | Objetivo p95 ≤ 1500 ms |
|--------------------|--------|-------------------------|
| 5 | 285.8 | ✓ |
| 10 | 583.9 | ✓ |
| 20 | **2169.6** | ✗ |

## EXPLAIN (50k, cabeceras por `guide_key`)

- Check `EXPLAIN-GROUP-GUIDE-KEY-50K`: **ExecutionTime ≈ 212 ms** (conteo sobre `dispatch_history_group_heads` filtrado por `DSP-SCALE-%`).

## API JWT / reimpresión

- `T01-API-LIST-JWT`: HTTP 200 (~2.0 s con datos mega en DB).
- Reimpresión 800 / 1000 equipos: conteos correctos, orden estable (`series_id` ASC), p95 reprint ≤ 3 s.

## Histórico mutable (DSP-HIST-001)

- `T19-HIST-MUTABLE`: material en reimpresión sigue **serie viva** (`PLASTIC` → `MUTATED-HIST` tras `UPDATE series`).

## Dictamen cert

**FAIL** — único fallo de umbral medido: **CONCURRENCY-20** (p95 2169 ms > 1500 ms). Rollback 503 verificado; restore en suite corregido (limpieza SCALE + índice migraciones); re-ejecución completa pendiente de DB sin carga SCALE bloqueante.