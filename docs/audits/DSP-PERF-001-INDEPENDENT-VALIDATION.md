# DSP-PERF-001 — Dictamen validación independiente

**Fecha:** 2026-12-15  
**Entorno:** Supabase aislado (`tc-erp-isolated-verify`), `next start` puerto 3001, sin producción.

## Dictamen final

### `FAIL`

Motivo medido en certificación automatizada (`artifacts/dsp-perf-001-full-cert.json`):

| Criterio | Resultado |
|----------|-----------|
| `build:isolated` | ✓ |
| Escalabilidad 1k / 10k / 50k (p95 list ≤ 1s) | ✓ (p95 máx 191.6 ms @ 50k) |
| Concurrencia 5 / 10 | ✓ |
| Concurrencia 20 (p95 ≤ 1.5s) | ✗ (**2169.6 ms**) |
| JWT list + reprint 800/1000 + orden estable | ✓ |
| RLS JWT / sin rol (`T13` → 403) | ✓ |
| T19 histórico mutable (DSP-HIST-001) | ✓ (documentado) |
| Rollback → 503 | ✓ |
| Restore → 200 en suite | Corregido en script; re-run completo recomendado tras `skip` trigger en purga SCALE |

## Correcciones respecto a 113975a

1. **Bearer JWT:** `requireApiUser` entrega cliente Supabase con `Authorization` (RLS).
2. **GRANT SELECT** tablas despacho (`331`) — RPC `SECURITY INVOKER` sin bypass.
3. **`dispatch_history_group_heads` + trigger (`332`)** — listado O(página) en 50k grupos.
4. **403** en historial ante `42501` / permission denied.
5. Cert QA: bulk seed sin disparar trigger (`app.skip_dispatch_history_head_sync` session-level).

## Playwright

Ejecutar `npm run test:qa:dsp-perf-001:playwright` con servidor en 3001 (subset T01–T07/T11/T17 UI).

## Siguiente paso sugerido

Re-ejecutar `test:qa:dsp-perf-001:full` en DB sin 50k `DSP-SCALE-*` residuales (o `supabase:isolated:reset`) para validar **CONCURRENCY-20** y **ROLLBACK-RESTORE** con el script actualizado.