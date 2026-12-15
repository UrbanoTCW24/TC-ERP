# DSP-PERF-001 — Evidencia de rendimiento (aislado)

Generado: 2026-12-15T19:56:26.364Z

## Entorno

- DB: `127.0.0.1:54332`
- Migraciones: 327, 328 aplicadas
- Muestra seed: 120 guías + mega 800 equipos (2 cabeceras) + guía antigua 400 días

## Objetivos (local aislado)

| Métrica | p50 ms | p95 ms | p99 ms | Objetivo | OK |
|---------|--------|--------|--------|----------|-----|
| Listado página 1 | 20.3 | 31.4 | 32.1 | p95 ≤ 1000 | ✓ |
| Página con cursor | 9.7 | 22.4 | 28.6 | p95 ≤ 800 | ✓ |
| Búsqueda serial pos 800 | 18.8 | 35.9 | 42.8 | p95 ≤ 500 | ✓ |

## Funcional (T03–T05 extracto)

- Grupos únicos recorridos keyset: **122** (5 páginas)
- Guía antigua DSP-PERF-OLD-001: **1** hit(s)
- Serial equipo #800: **1** hit(s); SQL equipos mega: **800** (esperado 800)

## EXPLAIN list (primeras líneas)

```
Result  (cost=0.00..0.26 rows=1 width=32) (actual time=42.478..42.480 rows=1 loops=1)
  Buffers: shared hit=731
Planning Time: 0.026 ms
Execution Time: 42.508 ms
```

JSON completo: `artifacts/dsp-perf-001-isolated.json`
