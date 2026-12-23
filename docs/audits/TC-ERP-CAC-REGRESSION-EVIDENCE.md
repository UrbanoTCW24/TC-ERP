# TC-ERP — CAC Regression Evidence (G7–G8)

**Estado:** Commit 1 ejecutado en worktree aislado — **2026-12-05**  
**Entorno:** Ephemeral PG (`C:\BioTime\pgsql`) + Vitest; QA `classify-error-presentation-isolated.mts`

---

## Matriz G7 — Commit 1

| ID | Escenario | Resultado | Evidencia |
|----|-----------|-----------|-----------|
| CAC-01 | Clasificación completa exitosa | **PASS** | Integration: disjoint serial sets, idempotent retry |
| CAC-02 | Rechazo total estructurado | **PASS** | `rejected_all`, `errors[]`, sin throw PostgREST |
| CAC-03 | Clasificación parcial | **PASS** | in-batch `units_processed=1`, `units_skipped=1` |
| CAC-04 | Duplicado mismo lote | **PASS** | `BATCH_SERIAL_CROSS_EQUIPMENT` + presentation script |
| CAC-05 | S1 / serie en OS activa | **PASS** | `PARTIAL_SERIAL_MATCH` + `active_os` en payload |
| CAC-06 | S2–S4 partial match | **PASS** | SHARED secondary cases + QA script |
| CAC-07 | Identity mismatch | **PASS** | `EQUIPMENT_IDENTITY_MISMATCH` structured |
| CAC-08 | Reintento tras éxito parcial | **PASS** | Runner merge test |
| CAC-09 | Doble submit simultáneo | **PASS** | concurrent identical retries |
| CAC-10 | Dos operadores misma guía | **DEFER** | Sin fixture multi-sesión en RC1 |
| CAC-11 | Pérdida respuesta post-commit | **PASS** | reconcile timeout tests (runner) |
| CAC-12 | Fallo upsert `reception_guides` | **OUT OF SCOPE** | Commit 2 |
| CAC-13 | Error SQL writer | **PASS** | Auth RAISE + writer path sin preflight write |
| CAC-14 | Sin rol recepción | **DEFER** | API 403 — handler sin cambio RC1 |
| CAC-15 | Rechazo total sin mutaciones | **PASS** | CAC-15 integration snapshot before/after |
| CAC-16 | Auditoría + domain_events | **PASS** | Preflight return no llama writer ni `emit_cac_events` |
| CAC-17 | Frontend anterior | **PASS** | HTTP 200 + `error` / sin `data`; `rejectedAll` explícito en runner |
| CAC-18 | Guía ya clasificada válida | **DEFER** | Commit 2 |
| CAC-19 | Múltiples guías `completeCurrentGuides` | **OUT OF SCOPE** | Commit 2 |
| CAC-20 | Incidente ZTE / lote 70355409 | **PASS** | Fixture equivalencia structured reject (CAC-15 serial) |

**ACTIVE_MAIN_SERIAL_RACE (writer):** cubierto por QA presentation + skip codes; preflight usa `PARTIAL_SERIAL_MATCH` / `EQUIPMENT_IDENTITY_MISMATCH` según caso.

---

## G8 — Comandos ejecutados (2026-12-05)

```text
npm run test:unit -- --run src/modules/recepcion/server/cacClassifyStructuredTotalRejection.migration.test.ts
npm run test:unit -- --run src/modules/sap-transfer/infrastructure/rpc/classify-equipment-batch-runner.test.ts
npm run test:unit -- --run src/modules/sap-transfer/client/classifySkipErrorPresentation.test.ts
npx vitest run --config vitest.classify-integration.config.ts src/modules/recepcion/server/classifyEquipmentSharedSerial.integration.test.ts
npx tsx scripts/qa/classify-error-presentation-isolated.mts
```

| Comando | Resultado |
|---------|-----------|
| migration test 311 | PASS (2) |
| runner.test.ts | PASS (11) |
| classifySkipErrorPresentation | PASS (5) |
| classifyEquipmentSharedSerial.integration | PASS (23) |
| classify-error-presentation-isolated.mts | PASS |

### Gate RC1 full-stack (2026-12-05)

| Artefacto | Resultado |
|-----------|-----------|
| `scripts/qa/rc1-sql-certify.mts` | PASS (post OOB apply función CAC en aislado) |
| `scripts/qa/rc1-http-contract-gate.mts` | **11/11 PASS** |
| Ephemeral `classifyEquipmentSharedSerial` | 23/23 |
| `run-classify-fullstack.ps1` | HTTP auth 5 FAIL (DB compartida); repair + adapter PASS |
| `npm run build` | PASS |
| `npx tsc --noEmit` (repo) | FAIL preexistente; paths RC1 CAC sin errores |

Detalle: [TC-ERP-CAC-RC1-FULLSTACK-CERTIFICATION.md](./TC-ERP-CAC-RC1-FULLSTACK-CERTIFICATION.md).

---

## Contrato consumidor — resumen

| Consumidor | Rechazo total RC1 |
|------------|-------------------|
| Browser Backoffice | `batchRes.error` set; `data` vacío; toast vía `humanizeClassifySkipError` |
| API JSON | `{ error, rejectedAll, skippedErrors, unitsProcessed: 0 }` |
| Integración PG | `result.rejected_all === true` (sin excepción SQL) |