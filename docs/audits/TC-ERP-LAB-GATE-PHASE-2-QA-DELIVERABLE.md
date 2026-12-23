# Gate 01 — Fase 2 (QA aislado) — Entregable

**Estado:** implementado en repo local. **Prod BLOCKED.** Sin push/merge/deploy.

## Alcance cumplido

- Validación RUN TC-LAB en **Diagnóstico → Reacondicionado / Reparación** únicamente.
- Control administrativo: `GATE:INITIAL_DIAGNOSTIC` + `transactional_gate_authorized` (QA).
- Autoridad **PostgreSQL** en `workshop_operate_batch_tx` (297); fail-fast TS en `workshopOperateService`.

## Archivos principales

| Archivo | Rol |
| :--- | :--- |
| `supabase/migrations/297_lab_gate_diagnostic_workshop_tx_isolated.sql` | Funciones gate + RPC parcheada |
| `src/modules/lab-certification/application/assertLabGateDiagnosticOperate.ts` | Pre-RPC |
| `src/modules/lab-certification/domain/labGateDiagnosticTransition.ts` | Reglas salida PASS |
| `src/modules/lab-certification/domain/labGateBlockedException.ts` | 422 LAB_GATE_BLOCKED |
| `src/modules/workshop/server/workshopOperateService.ts` | Integración |
| `src/app/(erp)/produccion/taller/components/OperationDrawer.tsx` | UX bloqueo |
| `scripts/lab-gate-qa-enable-transactional.ps1` | Activar flag TX en QA |

## Prod 279 (documentación mínima)

En producción sigue `workshop_operate_series_batch_tx` (279). Paridad requerida antes de cutover:

1. Tras expansión de series y validaciones G1 existentes, **antes de UPDATE**, ejecutar el equivalente a `lab_gate_evaluate_initial_diagnostic` por cada serie target para `DIAGNÓSTICO INICIAL COMPLETADO` + `reacondicionado`/`reparacion`.
2. Misma semántica de exención (tecnología, ciclo legado, enforcement off).
3. `RAISE` con prefijo `LAB_GATE_BLOCKED: series <uuid> — <mensaje>`.
4. **No aplicar** en prod sin autorización separada.

## Resultados de prueba (validación final Gate 01, QA aislado)

| Suite | Resultado |
| :--- | :--- |
| `src/modules/lab-certification` (unit) | **88/88 PASS** |
| `test:integration:lab-gate-diagnostic-operate` | **7/7 PASS** (297 + `labGateTsSqlParity` + adaptador 279) |
| Migraciones 297 + 298 en reset aislado | **OK** (298 = referencia contrato 279, no prod) |

Matriz detallada: [`GATE-01-VALIDATION-FINAL.md`](./GATE-01-VALIDATION-FINAL.md).

## QA — comandos

```bash
npm run supabase:isolated:reset   # aplica 297
powershell -File scripts/lab-gate-qa-enable-transactional.ps1 -Mode on
npm run test:unit -- src/modules/lab-certification/domain/labGateDiagnosticTransition.test.ts src/modules/lab-certification/application/assertLabGateDiagnosticOperate.test.ts
npm run test:integration:lab-gate-diagnostic-operate
npm run test:integration:lab-gate-policy
```

## Dictamen preparación producción

| Criterio | QA | Prod |
| :--- | :--- | :--- |
| Gate 01 Diagnóstico | **PASS** (con migración 297 + pruebas) | **BLOCKED** |
| RPC 279 alineada | `298` + test `lab_gate_assert_diagnostic_workshop_batch` | **PENDIENTE** en prod |
| `transactional_gate_authorized` | Script controlado QA | **false** |