# P0 Performance Recovery — Benchmark

Baseline productivo (app): `f7794e830d1823d10f232bb23efe28925c39ba97`

## Objetivos P95

| Endpoint | Objetivo P95 | Baseline reportado (prod) | Candidato | Estado |
|----------|--------------|---------------------------|-----------|--------|
| workshop/tasks | ≤ 2.0 s | 9.70 s | Medir con `scripts/qa/p0-workshop-api-benchmark.mts` | NOT_TESTED |
| workshop/counts | ≤ 1.2 s | 3.80 s | Idem + migración 321 en DB | NOT_TESTED |
| workshop/locate | ≤ 0.8 s | 1.38 s | Idem (serie exacta) | NOT_TESTED |
| workshop/queue | ≤ 0.8 s | 0.78 s | Idem | NOT_TESTED |

## Cómo medir (sin registrar credenciales)

```powershell
$env:P0_BENCH_BASE="https://tc-erp.vercel.app"
$env:P0_BENCH_COOKIE="<pegar cookie en terminal local; no commitear>"
$env:P0_BENCH_RUNS="5"
npx --yes tsx scripts/qa/p0-workshop-api-benchmark.mts
```

Salida: `.tmp-p0-workshop-api-benchmark.json` (P50/P95/max por endpoint).

## Cambio funcional esperado (candidato app)

- Apertura de pestaña Taller: **1** request `GET /api/v1/workshop/tasks` (25 filas) + facets/filter-values bajo demanda.
- Sin descarga de hasta 5000 OS al navegador.

## Migración 321

Equivalencia SQL: `scripts/qa/workshop-migration-321-equivalence.mts` (requiere `DATABASE_URL` aislado).