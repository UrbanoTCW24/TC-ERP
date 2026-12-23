# Gate 01 — Validación final (QA aislado)

**Base:** commit `bb29aee` + validación `cierre-gate01-qa`.  
**¿Listo para desplegar a producción?** **NO.** Gate 01 productivo **BLOCKED**; migraciones 297/298 **solo QA**; RPC 279 **no parcheada** en prod.

## Matriz de actividades (1–10)

| # | Actividad | Evidencia | Estado |
| :--- | :--- | :--- | :--- |
| 1 | Paridad TS ↔ SQL (PASS/MISSING) | `labGateTsSqlParity.pg.test.ts` | **PASS** (criterios núcleo; TS aplica más reglas de reporte que SQL) |
| 2 | Fuente `ont_runs` ONT / EMTA 3.0 / 3.1 | Tabla `ont_runs` + tecnologías en catálogo 294 | **PASS** en QA (datos según seed/imports del lab) |
| 3 | Timeout `labCertificationRoutes.security` | `beforeAll` preload rutas | **PASS 5/5** |
| 4 | Funcional Diagnóstico ERP aislado | PG + API `operate-batch`; UI: capturas pendientes | **PASS** automatizado; **UI manual** pendiente |
| 5 | PASS → puede continuar sin certificado manual | `ont_runs` consultado por API/SQL; sin input manual | **PASS** |
| 6 | Rechazo → permanece `in_workshop` | PG `LAB_GATE_BLOCKED` sin UPDATE | **PASS** |
| 7 | API + RPC directa | `assertLabGateDiagnosticOperate` + RPC 297 | **PASS** |
| 8 | L3 y otras tecnologías | Tests PG `l3`; exención `NOT_APPLICABLE_TECHNOLOGY` | **PASS** |
| 9 | Adaptación mínima 279 | `298_lab_gate_279_adapter_isolated.sql` + test batch | **PASS** QA (referencia prod) |
| 10 | Activación QA no habilita prod | `lab_gate_qa_set_transactional_authorized` exige `lab_gate.qa_tx=1` | **PASS** |

## Regresión ejecutada

- `lab-certification` unitarios: **88/88 PASS** (tras fix policy routes).
- `test:integration:lab-gate-diagnostic-operate`: **7/7 PASS** (operate + paridad).

## Capturas Diagnóstico (pendiente operador)

Guardar en `docs/audits/evidence/`:

1. `gate01-diagnostico-pass-habilitado.png` — PASS en panel + Guardar habilitado.
2. `gate01-diagnostico-blocked-missing.png` — banner rojo + Guardar deshabilitado.
3. `gate01-diagnostico-l3-sin-bloqueo.png` — L3 con lab FAIL pero operación permitida (gate off o no aplica).

Comandos:

```powershell
npm run dev:isolated
powershell -File scripts/lab-gate-qa-enable-transactional.ps1 -Mode on
```

## Producción

| Criterio | QA | Prod |
| :--- | :--- | :--- |
| Gate transaccional | Piloto aislado OK | **BLOCKED** |
| Deploy / push | Local | **NO autorizado** |
| 279 | Función `lab_gate_assert_diagnostic_workshop_batch` documentada | Pendiente cutover |