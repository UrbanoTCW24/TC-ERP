# CHG-P0 — Workshop QC `current_status` en fila de cola

## Incidente

Confirmación en **Control de Calidad** bloqueada con «está en desconocido» pese a `series.current_status = in_validation` en PostgreSQL (OS TC-30761, TC-30817).

## Causa raíz (G1)

| Capa | Hallazgo |
|------|----------|
| API cola Taller | `workshopTasksService` expone `current_status` en items agrupados |
| `adaptWorkshopRow` | Copiaba `current_status` solo a `etapa` (texto UI), **no** al objeto fila |
| Guard cliente P1 | `selectionMatchesWorkshopTab` exige `row.current_status === in_validation` |
| Selección masiva / individual | Ambas usan el mismo objeto fila → `current_status` siempre vacío → falso mismatch |
| `operate-batch` | No se alcanzaba en prod por bloqueo previo en UI |

Baseline productivo: `332989c767fd90e3bf0de3f96361ba7a6384eb53` (worktree `hotfix/workshop-qc-current-status`).

Vercel: no verificado en esta sesión (MCP 403 `synergycores`); alinear SHA con dashboard antes de promover.

## Corrección (G2)

- `workshopQueueRowCurrentStatusFromApi(t)` → `current_status` en retorno de `adaptWorkshopRow`
- Tipo `WorkshopQueueRow` incluye `current_status`
- Sin inferencia desde `etapa`, sin default `in_validation`, guard intacto

## Pruebas

`src/modules/workshop/shared/workshopQcCurrentStatus.p0.test.ts` — matriz G3 [1]–[11].

## Despliegue

Hotfix atómico UI (mismo release que prod P1). Sin migraciones SQL.