# TC-ERP ↔ TC-LAB — Fase 1 (consulta diagnóstico) + cierre Fase 0

**Estado:** ENTREGA PARA REVISIÓN INDEPENDIENTE  
**Fecha:** 2026-11-29  
**Dictamen Fase 1 (código informativo):** **PASS** — consulta UI/API aislada implementada; **sin** gate transaccional.  
**Dictamen producción / Gate 01:** **BLOCKED** (sin cambios en `workshop_operate_batch_tx`).  
**Referencia Fase 0:** [`TC-ERP-LAB-DIAGNOSTIC-GATE-PHASE-0.md`](./TC-ERP-LAB-DIAGNOSTIC-GATE-PHASE-0.md)  
**SHA base repo (pre-commit local):** `84d224304464b2b59ef88cfe5d54f6d439de2db3` — cambios Fase 1 en working tree (pendiente commit explícito del equipo).

---

## 1. Cierre verificaciones Fase 0 (solo lectura)

**Entorno:** proyecto Supabase `gpvocfptmsskgfpacadl` (TC-ERP compartido). **Sin** DDL/DML.

### 1.1 `ont_runs` — DDL efectivo

| Columna | Tipo | Nullable |
| :--- | :--- | :--- |
| `run_id` + `measurement_key` | text (PK compuesto) | NO |
| `station`, `operator`, `verdict`, `model`, `device_type`, `serial`, `mac`, … | text | NO (defaults `''`) |
| `throughput` | jsonb | NO (`[]`) |
| `recorded_at` | timestamptz | NO |
| `report_json` | jsonb | NO (`{}`) |
| `kind`, `local_run_id`, `tool_number`, `tool_version` | text | mixto |

**Índices:** `ont_runs_serial_idx`, `ont_runs_serial_recorded_idx`, `ont_runs_recorded_at_idx`, `ont_runs_run_id_lab_validation_uidx` (parcial LAB-###-####), PK `(run_id, measurement_key)`.

### 1.2 RLS y acceso

| Hallazgo | Valor |
| :--- | :--- |
| `relrowsecurity` | **true** |
| Políticas `pg_policy` | **0 filas** |
| Implicación ERP | Lectura vía **service role** (`getSupabaseServerClient`); PostgREST usuario sin políticas explícitas no es SSOT de acceso lab. |

### 1.3 Distribución `verdict` (prod)

| Veredicto | Conteo |
| :--- | ---: |
| PASS | 3816 |
| FAIL | 364 |
| SKIPPED | 12 |
| INCONCLUSIVE | 10 |
| NOT_RUN | 9 |

### 1.4 Calidad / stubs (heurística SQL)

| Métrica | Valor |
| :--- | ---: |
| PASS/FAIL con `serial` + `report_json` > 500 bytes | 2676 |
| `NOT_RUN` | 9 |
| `json` < 800 bytes | 1487 |
| PASS/FAIL sin columna `serial` | 30 |

**`certificate_sheet.approved`:** en PASS/FAIL, `true`=2384, `false`=321; ningún sheet sin clave `approved` en esa muestra. Uso **UI/PDF**, no gate Fase 1.

**`labComplete` (CHG-017):** permanece criterio de **riqueza de PDF**, no obligatorio para política Gate 01 (alineado a decisión §1.1).

### 1.5 Tecnologías TC-LAB (device_type en PASS/FAIL)

Principalmente modelos Huawei ONT (`HG8145X6-10`, `HG8245W5-6T`, …), DOCSIS/EMTA (`Docsis 3.1`, `EMTA`). Coexisten literales `ont` / `emta` en minúsculas (normalizar en UX).

### 1.6 `workshop_operate_batch_tx`

| Entorno | Función presente |
| :--- | :--- |
| Repo (`supabase/migrations/289_*.sql`) | Sí (marcada DRAFT) |
| Prod `gpvocfptmsskgfpacadl` | **No** (`pg_proc` vacío) |

Taller en prod sigue camino legacy hasta aplicación de 289 en ventana autorizada.

### 1.7 Vigencia por ciclo

| Fuente | Uso Fase 1 |
| :--- | :--- |
| `warehouse_movements` (`DISPERSION_CAJA`) | `resolveIngressCycleStart` |
| `erp_audit_logs` (`INGRESO A TALLER`, traslados) | idem |
| `series.ingress_count` | UI + contexto; si `>1` sin ancla temporal → `vigencyStatus: UNKNOWN` |
| `series.created_at` | fallback solo ingreso 1 |

**Limitación documentada:** no hay columna “inicio de ciclo N” en `series`; vigencia se infiere de movimiento/auditoría. Correlación serial ERP↔lab requiere `normalizeSerial` + S1–S4 (auditoría muestreo amplio pendiente de script dedicado).

---

## 2. Implementación Fase 1

### 2.1 Archivos creados

```text
src/modules/lab-certification/
  domain/lab-certification.types.ts
  domain/lab-certification.policy.ts
  domain/labRunValidity.ts
  domain/pickLabRunForGate.ts
  domain/equipmentSerialAliases.ts
  domain/pickLabRunForGate.test.ts
  domain/labRunValidity.test.ts
  application/validateLabGate.ts
  infrastructure/ontRunsRepository.ts
  infrastructure/resolveIngressCycleStart.ts
  components/LabCertificationStatus.tsx
src/app/api/v1/workshop/lab-certification/route.ts
docs/audits/TC-ERP-LAB-DIAGNOSTIC-GATE-PHASE-1.md
```

### 2.2 Archivos modificados

- `src/app/(erp)/produccion/taller/components/OperationDrawer.tsx` — consulta automática al abrir diagnóstico individual; bloque **informativo**.

### 2.3 Contrato API

**`GET /api/v1/workshop/lab-certification`**

| Query | Tipo | Obligatorio |
| :--- | :--- | :--- |
| `seriesId` | uuid | Sí |
| `gate` | `INITIAL_DIAGNOSTIC` \| `QUALITY_CONTROL` \| `DISPATCH` | No (default `INITIAL_DIAGNOSTIC`) |

**Auth:** JWT usuario + rol taller (`ROLES_TALLER`).

**Respuesta:** `LabValidationResult` + `{ phase: 1, informationalOnly: true }`.

Campos destacados:

- `labVerdict` — resultado técnico PASS/FAIL del laboratorio.
- `policyCompliant` — cumpliría Gate 01 (vigencia + evidencia).
- `vigencyStatus` — `OK` \| `STALE` \| `UNKNOWN`.
- `transactionalBlock` — siempre `false` en Fase 1.
- `allowed` — iguala `policyCompliant` (sin efecto en guardar diagnóstico).

**Errores:** 403 sin rol; 400 validación; 500 fallo consulta.

### 2.4 Reglas implementadas (alineadas §1)

- PASS y FAIL con evidencia **mínima** (no `labComplete`).
- NOT_RUN / SKIPPED / INCONCLUSIVE → no cumplen política.
- Stubs (`report_json` ínfimo sin estructura) → `INCOMPLETE`.
- Selección por **`recorded_at` DESC** (`pickLabRunForGate`); **no** `pickPreferredOntRun`.
- Corridas anteriores al inicio de ciclo → `STALE`.
- Ciclo no confiable → `UNKNOWN` (no cumple política informativa).

### 2.5 UI/UX

En **Taller → Diagnóstico** (equipo individual):

- Banner “Validación TC-LAB” con resultado lab vs política.
- Corrida, fecha, estación, perfil, vigencia, mensaje.
- Enlace a `/reportes/ont-runs`.
- Botón “Actualizar”.
- Aviso explícito: Fase 1 no bloquea “Guardar diagnóstico”.

**Evidencia visual:** capturar en QA local (drawer con PASS/FAIL/MISSING). No se adjunta screenshot en repo (pendiente QA manual).

---

## 3. Pruebas

### 3.1 Automatizadas

```bash
npm run test:unit -- src/modules/lab-certification
```

| Resultado | 10/10 PASS |
| :--- | :--- |

Cubre: FAIL reciente vs PASS antiguo, STALE por ciclo, FAIL/PASS evidencia mínima, NOT_RUN, INVALID DUT, MISSING, vigencia UNKNOWN.

### 3.2 Matriz requerida §6 (Fase 1)

| # | Escenario | Fase 1 |
| :---: | :--- | :--- |
| 1 | PASS válida | Unit + API (manual) |
| 2 | FAIL válida | Unit |
| 3 | FAIL condición técnica DUT | Política: FAIL + evidencia mínima (sin labComplete) |
| 4 | Sin corrida | Unit MISSING |
| 5 | Abortada | Veredictos SKIPPED/INCONCLUSIVE → ABORTED en política |
| 6 | NOT_RUN | Unit |
| 7 | Stub | Unit INCOMPLETE |
| 8 | Otro DUT | Unit INVALID |
| 9 | Ciclo anterior | Unit STALE |
| 10 | FAIL reciente vs PASS viejo | Unit |
| 11 | Hermanos S1–S4 | Aliases vía `equipmentSerialAliases` (unit indirecto; E2E pendiente) |
| 12 | Error comunicación | API devuelve `LAB_QUERY_FAILED` |
| 13 | Cambio consecutivo de serial | `useEffect` resetea estado al cambiar `selectedForOperation` |
| 14 | Acceso no autorizado | API 403 sin rol taller |
| 15 | Sin regresión diagnóstico | Sin cambio en `operate-batch` / RPC |

**Gate 01 transaccional (ítems 1–12 del checklist de 14):** **no evaluados** — BLOCKED hasta Fase 2.

---

## 4. Riesgos y limitaciones

| Riesgo | Mitigación / siguiente paso |
| :--- | :--- |
| RPC 289 ausente en prod | Fase 2 coordinar ventana migración antes de gate SQL |
| RLS `ont_runs` sin políticas | Mantener solo server-side; revisar antes de exponer RLS a `authenticated` |
| Correlación serial imperfecta | Script SQL correlación S2–S4; posible API solo por `seriesId` |
| Vigencia inferida | Documentar falsos UNKNOWN en reingresos sin auditoría |
| Duplicado `web/src` | Espejo no actualizado en Fase 1 (solo `src/`) |

---

## 5. Restricciones respetadas

- [x] Sin cambios `workshop_operate_batch_tx`
- [x] Sin gate transaccional
- [x] Sin QC/despacho
- [x] Sin migraciones prod
- [x] Sin alterar `ont_runs`
- [x] Política única en módulo `lab-certification`

---

## 6. Próximo paso (Fase 2) — requiere aprobación independiente

1. Enganche `validate_lab_gate` en RPC / migración nueva en **DB aislada**.  
2. Auditoría `lab_run_id` en `erp_audit_logs`.  
3. Re-ejecutar checklist 14/14.  
4. Plan transición equipos sin historial lab.

**Detener desarrollo aquí** hasta dictamen independiente sobre este entregable.