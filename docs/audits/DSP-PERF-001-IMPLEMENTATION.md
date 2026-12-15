# DSP-PERF-001 — Historial de Despacho (implementación)

| Campo | Valor |
|-------|--------|
| Rama | `feature/dsp-perf-001` |
| Commit base | `fb4778e` |
| Migraciones | `327`, `328`, `329` (aislado verificado; **no prod**) |
| SSOT código | Raíz `src/` + `package.json` (`web/` es espejo legacy) |
| Evidencia rendimiento | [`DSP-PERF-001-PERFORMANCE-EVIDENCE.md`](DSP-PERF-001-PERFORMANCE-EVIDENCE.md) |
| Dictamen | **FAIL** |

## Dictamen: FAIL

Criterios cumplidos en **aislado** con seed ~122 grupos / 800 equipos (ver evidencia). Pendiente para **READY_FOR_INDEPENDENT_VALIDATION**:

- Playwright T01–T23 completos contra UI aislada.
- Escalabilidad 1k / 10k / 50k despachos y concurrencia 5–20 usuarios.
- Prueba de integridad histórica con reingreso + reimpresión comparativa (iniciativa **DSP-HIST-001** si snapshot falta).
- Build Vercel completo en CI (no ejecutado en esta sesión).
- RLS probado con JWT `authenticated` vía PostgREST (bench SQL usó `service_role` en claims para `app_assert`).

No es **BLOCKED**: Docker aislado operativo; migraciones 327–329 aplicadas; script `npm run test:qa:dsp-perf-001` pasa objetivos p95 en muestra local.

---

## Causa raíz

- Listado original: todos los despachos + `dispatch_items` + `series` en JSON → timeout ~8.5s → HTTP 500.
- Contención (200 despachos, 48 series) generaba falsos negativos en búsqueda y antigüedad.

## Arquitectura corregida

1. **328**: `guide_key` almacenada; agrupación solo sobre `dispatches`; conteo `equipos` solo para IDs de la página.
2. **329**: búsqueda texto usa `brands` / `models` (no `cat_*`).
3. API keyset `pageSize` 25/50/100, `cursor`, `q`; cabeceras sin series.
4. UI: `useDespachoHistoryQuery`, historial lazy, paginación keyset.
5. Reimpresión: `dispatch_items` paginados (500) + chunks OS 80.

## Orden de despliegue

1. Aplicar migraciones **327 → 328 → 329** en Supabase.
2. Desplegar app (sin migración el endpoint responde **503 MIGRATION_REQUIRED** — intencional, sin fallback a 200).

Rollback app: commit anterior. Rollback DB: revertir funciones; columnas `guide_key` pueden permanecer (aditivo).

## Integridad histórica (DSP-HIST-001)

`dispatch_items` fija qué series salieron; reimpresión expande hermanos desde `series` / `service_orders` **actuales**. Riesgo: reingreso/cambio posterior puede alterar slots en reimpresión. No corregido en DSP-PERF-001 (sin snapshot).

## Pruebas ejecutadas

| Prueba | Resultado |
|--------|-----------|
| Unit (`despachoHistoryMapper`, `despachoHistoryCursor`) | 7 passed |
| `npm run test:qa:dsp-perf-001` (aislado) | targets OK (muestra 122 grupos) |
| Playwright T01–T23 | No ejecutado |
| TS archivos DSP | Sin errores (proyecto completo: errores preexistentes en `scripts/qa/*.mts`) |

## Archivos DSP-PERF-001 (commit)

Ver `git show --stat` del commit DSP-PERF-001 en esta rama.