# TC-ERP ↔ TC-LAB — Fase 1.3 (cierre técnico y preparación transaccional)

**Fecha cierre:** 2026-11-29  
**Consolidación funcional aceptada:** commit `3e20248` (`feat(lab-certification): phase 1.3 tech scope and temporal gate`)  
**Precedente auditoría:** `b7d9768` (1.2), implementación Fase 1 `802b5cf63507522536ebea3f443db629fd1482c4`  
**Estado operativo:** informativo; **Gate 01 prod BLOCKED**. **Sin** push / merge / deploy / migraciones prod / cambios RPC prod.

---

## 0. Reglas de negocio congeladas

| Regla | Estado |
| :--- | :---: |
| Obligatorias: ONT, EMTA DOCSIS 3.0, EMTA DOCSIS 3.1 | **CONGELADO** |
| Corte `2026-11-29` (America/Guatemala) | **CONGELADO** |
| Sin retroactividad / sin regularización histórica | **CONGELADO** |
| Otras tecnologías sin bloqueo por cert. lab | **CONGELADO** |
| SSOT único en `domain/`; exenciones ≠ PASS | **CONGELADO** |

No ampliar tecnologías ni alcance funcional hasta autorización Fase 2.

---

## 1. Auditoría de integración

### 1.1 UUID catálogo `technologies` (prod)

Consulta read-only `gpvocfptmsskgfpacadl` (2026-11-29):

| `technologies.name` | UUID prod | UUID en `labGateTechnologyScope.ts` |
| :--- | :--- | :---: |
| ONT | `301ed19a-1bf6-4745-bdfe-fe8b97b625b2` | **MATCH** |
| EMTA 3.0 | `cdb3b1eb-3cac-43f8-aadb-288f24d02fd7` | **MATCH** |
| EMTA 3.1 | `5a9cf06e-182e-4d77-9b34-c58c8a5f4e2f` | **MATCH** |
| IPTV (control) | `6b304962-e74c-4346-a767-3167f55812e1` | fuera de `ELIGIBLE_ID_SET` |
| STB-HFC (control) | `0e01afbc-8cdf-4065-b518-f234079613aa` | fuera de alcance |
| DTH (control) | `66fb667e-6350-41f5-bc37-90a0f03be577` | fuera de alcance |

**Dictamen UUID prod:** **PASS**

### 1.2 Prod vs staging

| Proyecto Supabase | Rol | `technologies` |
| :--- | :--- | :--- |
| `gpvocfptmsskgfpacadl` | Prod TC-ERP | **Presente** |
| `lyhswvbchbgxhimmivim` | Otro proyecto | **No existe tabla** |
| `lgtpleuvpaohrrgdkkkx` | ITAD Guatemala | **No existe tabla** |

No hay espejo staging TC-ERP con catálogo comparable en los proyectos accesibles. La paridad staging ↔ prod de UUIDs queda **pendiente de entorno staging TC-ERP dedicado** (no inventar IDs).

**Dictamen staging:** **BLOCKED** (sin mirror)

### 1.3 Motor único GET / batch / UI

| Consumidor | Resolución de política |
| :--- | :--- |
| `GET /api/v1/workshop/lab-certification` | `validateLabGateForSeries` → `validateLabGateFromRuns` |
| `POST .../lab-certification/batch` | `validateLabGateBatch` → `validateLabGateFromRuns` (por equipo canónico) |
| `OperationDrawer` | Solo API; sin reglas de dominio en cliente |
| `LabCertificationStatus` / `LabCertificationBatchStatus` | Render de `LabValidationResult` / `LabBatchSummary` |

No hay imports de `labGateTechnologyScope` / `labGateEffectiveFrom` fuera del módulo `lab-certification` (salvo tests).

**Dictamen motor único:** **PASS**

### 1.4 Configuración temporal en servidor

- `LAB_GATE_EFFECTIVE_FROM` leído en `readLabGateEffectiveFromDate()` (solo rutas API servidor → dominio).
- Valor **inválido** (no `YYYY-MM-DD`): **fallback** a default `2026-11-29` — no abre exención legacy silenciosa (mantiene o endurece corte).
- Ciclo `confidence: low` o `source: series.created_at` → `REQUIRES_REVIEW` (sin exención automática).
- `labGateEffectiveFromUtcInstant` con fecha corrupta lanza error; no se usa en path de exención.

**Dictamen config temporal:** **PASS**

---

## 2. Gates de preparación (G1–G7)

### G1 — Entorno aislado Supabase QA

| Ítem | Evidencia |
| :--- | :--- |
| Script documentado | `docs/audits/TC-ERP-ISOLATED-DB-GATE.md`, `npm run supabase:isolated:reset` |
| PG tests 289 | `workshopOperateBatchTx.pg.test.ts` requiere `ISOLATED_SUPABASE_*` |
| Auth + JWT real | No ejecutado en esta sesión |

**Dictamen G1:** **BLOCKED** — recuperar stack aislado con Auth antes de mutaciones JWT.

---

### G2 — Seguridad y alcance de serie

**Implementado hoy (`assertSeriesIdsInWorkshopScope`):**

- Filtra `current_status` en pipeline taller (in_workshop, in_qc, …).
- **No** filtra: cliente, recepción, cola operador, OS, agencia.

**Autorización API lab-certification:**

- JWT + `ROLES_TALLER` + `userCanAccessWorkshopTab('diagnostico','view')`.
- Pruebas: `labCertificationRoutes.security.test.ts` (401/403/404/400) — **mock**, no JWT real.

**Modelo de cola real:** `workshopTasksService` aplica filtros por recepción/guía en listados; **no** reutilizado en lab-certification.

**Dictamen G2:** **BLOCKED** para Gate 01 — requiere extensión de scope (cola/recepción) + E2E JWT en G1.

---

### G3 — Reconciliación RPC (sin cambios prod)

Referencia: [`TC-ERP-LAB-DIAGNOSTIC-GATE-PHASE-1.2.md`](./TC-ERP-LAB-DIAGNOSTIC-GATE-PHASE-1.2.md).

| Hecho | Estado |
| :--- | :--- |
| Prod usa `workshop_operate_series_batch_tx` (279) | Verificado 1.2 |
| Repo `src` invoca `workshop_operate_batch_tx` (289) | Divergencia documentada |
| Sin fallback automático 279↔289 | Cumplido |
| Sin modificación RPC prod | Cumplido |
| Contrato TS oracle 289 | `workshopOperateBatchTx.contract.test.ts` **PASS** (3) |
| PG efímero G1–G4 | **BLOCKED** sin `ISOLATED_*` |

**Dictamen G3:** **BLOCKED** (reconciliación staging); diseño **PASS**.

---

### G4 — Operaciones / lotes mixtos

**Fase 1.3 (política informativa):**

- Evaluación **por equipo** en batch (`validateLabGateFromRuns` en loop canónico).
- Matriz: `labGateMandatoryMatrix.test.ts` — ONT/EMTA/IPTV/STB/DTH, legado, reingreso, lote mixto ONT+IPTV (**15 tests PASS**).

**Fase 2 (transaccional, no implementado):**

- `POST /api/v1/workshop/operate-batch` **no** invoca gate lab hoy.
- Comportamiento deseado: rechazo **por serie** / resultado parcial según contrato RPC 279 (expansión hermanas por OS); equipos `NOT_APPLICABLE_TECHNOLOGY` no deben fallar el lote por lab.
- **Riesgo:** si el gate se añade solo en API sin RPC, bypass vía cliente legacy; ancla correcta = pre-check por `series_id` en servidor **antes** de RPC o función SQL satélite.

**Dictamen G4:** **PASS** (informativo + diseño); **BLOCKED** (transaccional).

---

### G5 — Rendimiento

| Prueba | Resultado (2026-11-29 local) |
| :--- | :--- |
| Bench lógica 1…1000 equipos | `labCertificationBatch.bench.test.ts` — 6 tests, ~257 ms file total |
| Batch real Supabase 100–1000 | **No ejecutado** (sin QA aislado) |
| N+1 `resolveIngressCycleStart` | Deuda: hasta 25× por batch API |

**Dictamen G5:** **PARTIAL** — bench dominio **PASS**; red/DB **BLOCKED**.

---

### G6 — QA visual

Checklist: [`docs/audits/qa/TC-LAB-UI-QA.md`](./qa/TC-LAB-UI-QA.md) — estado **PENDING** (sin capturas).

Estados UI implementados: PASS/FAIL, legado, fuera de alcance, requiere revisión, vencida (`EXPIRED`), contadores batch.

**Dictamen G6:** **BLOCKED**

---

### G7 — Regresión

```bash
npm run test:unit -- src/modules/lab-certification
# Test Files  12 passed (12) | Tests  68 passed (68)

npm run test:unit -- src/modules/workshop/server/workshopOperateService.rpc.test.ts \
  src/modules/workshop/server/workshopOperateBatchTx.contract.test.ts \
  src/shared/authz/workshopTabPermissions.test.ts
# Test Files  3 passed (3) | Tests  11 passed (11)
```

**Regresiones detectadas:** ninguna en suites anteriores.

**Dictamen G7:** **PASS**

---

## 3. Preparación Fase 2 (sin implementar bloqueo)

### 3.1 Puntos de inserción del gate transaccional

| # | Ubicación | Uso Fase 2 |
| :---: | :--- | :--- |
| 1 | `validateLabGateForSeries` / dominio | Reutilizar como pre-check; `transactionalBlock: true` cuando autorizado |
| 2 | `POST /api/v1/workshop/operate-batch` | Antes de `operateWorkshopSeriesBatch`; bloquear con mensaje por serie |
| 3 | `workshopOperateService.operateWorkshopSeriesBatch` | Alternativa: un solo punto si todas las rutas pasan por ahí |
| 4 | RPC 279 (prod) o 289 (staging) | Enforcement autoritativo por target; sin fallback cruzado |
| 5 | `workshopStagePrerequisites.ts` | Hoy solo auditoría de etapas; **no** sustituye gate lab |
| 6 | `OperationDrawer` | Hoy informativo; no deshabilitar guardar hasta flag Fase 2 |

### 3.2 Bypass a cerrar

- Operación masiva sin pasar por API Next.
- RPC directo con `service_role` (patrón prod 279).
- Consulta lab sin scope G2 (info disclosure entre colas).

### 3.3 No bloquear obtención de certificación

| Gate | Obligatoriedad futura |
| :--- | :--- |
| `INITIAL_DIAGNOSTIC` | PASS/FAIL vigente; permitir completar diagnóstico para ir a lab |
| Recepción / identificación / pistoleo | **Sin** gate lab |
| Reparación / reacond. / QC / despacho | Candidatos a bloqueo solo para tech+ciclo obligatorio |

Reglas congeladas 1.3 siguen aplicando (tech + fecha + gate).

---

## 4. Archivos clave (commit `3e20248`)

```
src/modules/lab-certification/domain/labGateTechnologyScope.ts
src/modules/lab-certification/domain/labGateEffectiveFrom.ts
src/modules/lab-certification/domain/labGateMandatory.ts
src/modules/lab-certification/domain/lab-certification.policy.ts
src/modules/lab-certification/application/validateLabGate.ts
src/modules/lab-certification/application/validateLabGateBatch.ts
src/modules/lab-certification/components/LabCertification*.tsx
src/modules/lab-certification/domain/labGateMandatoryMatrix.test.ts
docs/audits/TC-ERP-LAB-DIAGNOSTIC-GATE-PHASE-1.3.md
```

---

## 5. Dictamen consolidado Fase 1.3

| Área / Gate | Dictamen |
| :--- | :---: |
| Reglas congeladas + motor dominio | **PASS** |
| Integración UUID prod + motor único | **PASS** |
| G1 Entorno aislado | **BLOCKED** |
| G2 Seguridad scope + JWT real | **BLOCKED** |
| G3 RPC staging | **BLOCKED** |
| G4 Mixto informativo | **PASS** |
| G4 Mixto transaccional | **BLOCKED** |
| G5 Rendimiento DB | **PARTIAL** |
| G6 QA visual | **BLOCKED** |
| G7 Regresión | **PASS** |
| Gate 01 producción | **BLOCKED** |
| Inicio automático Fase 2 | **BLOCKED** |

**Dictamen global Fase 1.3 (cierre técnico):** **PASS** con prerrequisitos **BLOCKED** documentados para autorización independiente de Fase 2.

---

## 6. Stop

Desarrollo detenido. Fase 2 requiere autorización explícita y cierre G1–G3 como mínimo.

**Seguimiento:** Fase 1.2 RPC — [`TC-ERP-LAB-DIAGNOSTIC-GATE-PHASE-1.2.md`](./TC-ERP-LAB-DIAGNOSTIC-GATE-PHASE-1.2.md)