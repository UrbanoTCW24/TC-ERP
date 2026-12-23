# TC-ERP ↔ TC-LAB — Fase 1.2 (reconciliación RPC y validación integral)

**Fecha:** 2026-11-29  
**Commit implementación Fase 1 referencia:** `802b5cf63507522536ebea3f443db629fd1482c4`  
**Alcance:** auditoría, pruebas en repo, consultas read-only prod; **sin** Gate 01, **sin** cambios RPC/migraciones prod, **sin** push.

---

## Dictamen por componente

| Componente | Dictamen |
| :--- | :---: |
| Documentación / reconciliación RPC | **PASS** |
| Identidad DUT (lógica TS + tests) | **PASS** |
| Seguridad API (roles + pipeline) | **CONDITIONAL** — gap ámbito usuario/cliente |
| E2E JWT real + screenshots | **BLOCKED** — pendiente entorno QA |
| Cuantificación vigencia completa (prod) | **PARTIAL** — proxy SQL `serial_number` solo |
| Bench Supabase lote real 500–1000 | **BLOCKED** — solo bench lógica + diseño 1 consulta ont |
| Gate 01 / Fase 2 | **BLOCKED** |
| Producción | **BLOCKED** |

**Dictamen global Fase 1.2:** **PASS** (auditoría entregada) con **BLOCKED** en prerrequisitos de Fase 2.

---

## 1. Consolidación documental (§1 instrucción)

`TC-ERP-LAB-DIAGNOSTIC-GATE-PHASE-1.1.md` ya referencia SHA `802b5cf63507522536ebea3f443db629fd1482c4`. Sin amend del commit `802b5cf`.

Commit Fase 1.2 (este entregable): documentación + pruebas de validación — ver SHA al final de este archivo.

---

## 2. Comparación RPC 279 vs 289

### 2.1 Presencia por entorno

| Entorno | Evidencia |
| :--- | :--- |
| **Producción** (`gpvocfptmsskgfpacadl`) | `schema_migrations.name = workshop_operate_return_tx` (279). Función: `workshop_operate_series_batch_tx`. **No** existe `workshop_operate_batch_tx`. |
| **Repositorio `supabase/migrations`** | `289_workshop_operate_batch_tx.sql` (DRAFT, ~16700 bytes, MD5 archivo `56AD0C40618B9509F089A8D1F1A4D813`). |
| **Repositorio `web/supabase/migrations`** | `279_workshop_operate_return_tx.sql` (alineado prod). |
| **Aislamiento** | 289 aplicable vía harness `workshopOperateEphemeralHarness.ts`; 279 en `.supabase-isolated-work`. |

### 2.2 ¿Por qué 289 no está en producción?

1. **No publicada:** no hay fila de migración `289` / `workshop_operate_batch_tx` en `supabase_migrations.schema_migrations`.
2. **Prod desplegó 279** como paquete `workshop_operate_return_tx` (20261026235434).
3. **289 es rediseño Fase 1 auditoría** (G1–G4, `cat_diagnostics.allowed_outcomes`, JWT `authenticated`, tabla `workshop_operate_idempotency`) aún en rama de integridad, no promovido a prod.
4. **Riesgo operativo:** cambio de firma, permisos e idempotencia incompatible con clientes legacy.

### 2.3 Firmas y contratos

| Aspecto | **279 `workshop_operate_series_batch_tx`** | **289 `workshop_operate_batch_tx`** |
| :--- | :--- | :--- |
| Catálogo seleccionado | `p_selected_ids uuid[]` | `p_diagnostics text[]` |
| Actor | `p_actor_id`, `p_actor_role`, `p_actor_name` + `workshop_resolve_actor_id` | `auth.uid()`; rechaza `service_role` |
| Idempotencia | **Obligatoria** `p_idempotency_key text`; `workshop_claim_idempotency` | UUID opcional; tabla `workshop_operate_idempotency` |
| Transiciones | Tabla `workshop_operate_transitions` + `workshop_manual_transitions` | CASE hardcoded + **G1** `cat_diagnostics.allowed_outcomes` |
| Expansión hermanas | Lógica en SQL (targets por OS en 279 body) | `p_series_ids` + expansión en INSERT targets (líneas 197–218) |
| Lock | `FOR UPDATE` sobre targets | `FOR UPDATE` ordenado por `id` |
| Audit | `user_agent = rpc/workshop_operate_series_batch_tx` | `rpc/workshop_operate_batch_tx` |
| Grants | **Solo `service_role`** (authenticated revocado) | **`authenticated`** (service_role revocado) |
| Límite lote | 120 series en SQL | Depende de caller (API 40) |

### 2.4 Clientes TypeScript / despliegue efectivo

| Árbol | RPC invocada | Cliente Supabase |
| :--- | :--- | :--- |
| **`web/src/modules/workshop/server/workshopOperateService.ts`** (patrón prod histórico) | `workshop_operate_series_batch_tx` | **admin** (`service_role`) |
| **`src/modules/workshop/server/workshopOperateService.ts`** (rama auditoría) | `workshop_operate_batch_tx` | **JWT usuario** (`userClient.rpc`) |

**Conclusión:** la aplicación **desplegada desde `web/`** alinea con **prod 279**. El árbol **`src/`** de la rama de auditoría **no coincide con prod** y fallaría si se desplegara sin 289.

Endpoints consumidores: `POST /api/v1/workshop/operate-batch` (ambos árboles).

### 2.5 Alternativas (sin selección ni deploy)

#### A. Consolidar sobre **279** + extensión Lab Gate

| | |
| :--- | :--- |
| **Idea** | Añadir `validate_lab_gate` invocado desde 279 o pre-check TS; alinear `src` con `web` RPC. |
| **Pros** | Paridad prod inmediata; grants conocidos. |
| **Contras** | G1 `allowed_outcomes` sigue en TS; Gate en SQL requiere parche 279. |
| **Migración** | Migración incremental `2XX_lab_gate_on_279.sql` (no ejecutar sin aprobación). |
| **Rollback** | Drop función auxiliar; sin tocar operate core. |
| **Pruebas** | Extender `workshopOperateReturnTx.pg.test.ts` + gate lab aislado. |

#### B. Migrar a **289** en ventana controlada

| | |
| :--- | :--- |
| **Idea** | Aplicar 289 en staging → piloto → prod; retirar 279 operate path. |
| **Pros** | SSOT outcomes en SQL; JWT nativo; idempotencia unificada. |
| **Contras** | Cambio permisos; operación batch debe usar JWT; 279 obliga idempotency key distinta. |
| **Rollback** | Mantener 279 en paralelo hasta cutover; restaurar función desde dump. |
| **Pruebas** | G1–G4 PG suite ya esbozada en `workshopOperateBatchTx.pg.test.ts`. |

#### C. RPC canónica nueva **v3** (solo si A y B insuficientes)

| | |
| :--- | :--- |
| **Idea** | `workshop_operate_v3_tx` absorbiendo transiciones 279 + G1 289 + hook lab. |
| **Pros** | Diseño único. |
| **Contras** | Mayor costo; triple mantenimiento transitorio. |
| **Recomendación** | **No** abrir C salvo fallo de parity A/B documentado. |

**Recomendación arquitectónica (preliminar, no ejecutar):** **A corto plazo** (alinear `src`→279 + gate lab como función/satélite), **B medio plazo** si negocio confirma cutover 289 en staging verde.

---

## 3. Seguridad `lab-certification`

### 3.1 Controles implementados

- JWT (`requireApiUser`).
- Rol operacional (`ROLES_TALLER`).
- Tab diagnóstico (`userCanAccessWorkshopTab(..., 'view')`).
- `assertSeriesIdsInWorkshopScope`: serie en estados pipeline taller.
- `ont_runs` solo server-side (`getSupabaseServerClient`).

### 3.2 Gap identificado (§3 instrucción)

**`assertSeriesIdsInWorkshopScope` NO valida ámbito por usuario/cliente/recepción.** Cualquier técnico con tab Diagnóstico y UUID de serie en pipeline puede consultar lab de esa serie aunque no esté en su cola visible.

| Control faltante | Impacto Fase 2 |
| :--- | :--- |
| Filtro por permisos de cola / recepción / agencia | Riesgo **info disclosure** entre operaciones |
| Rate limiting batch | Abuso de lectura masiva ont_runs |

**Dictamen seguridad:** **CONDITIONAL PASS** informativo Fase 1; **FAIL** para Gate 01 hasta scope alineado a `workshop/tasks` ACL.

### 3.3 Pruebas ejecutadas

| Caso | Mecanismo | Resultado |
| :--- | :--- | :--- |
| Sin JWT | `labCertificationRoutes.security.test.ts` | 401 |
| Sin rol taller | mock | 403 |
| Sin tab diagnóstico | mock | 403 |
| Serie fuera pipeline | mock | 404 |
| Gate inválido | Zod | 400 |
| JWT real | — | **BLOCKED** |
| Expirado | — | **BLOCKED** |
| Cross-client | — | **BLOCKED** (sin modelo tenant explícito en serie) |

Comando: `npm run test:unit -- src/modules/lab-certification/application/labCertificationRoutes.security.test.ts`

---

## 4. Identidad DUT

| Regla | Evidencia |
| :--- | :--- |
| S1–S4 + MAC en aliases | `equipmentSerialAliases.ts` + tests |
| Una evaluación por OS (dedupe) | `dedupeCanonicalSeriesIds` |
| UI taller agrupa por `service_order_id` (`workshopGroupKey`) | Mismo modelo de equipo físico |
| Dos OS distintas → dos canonical ids | `dutIdentityPolicy.test.ts` |
| Corrida otro serial → INVALID | test |
| **Límite:** dos equipos físicos distintos en misma OS (modelo datos raro) se colapsan a una OS | Documentar con negocio |

---

## 5. Vigencia y cuantificación (prod read-only)

> **Actualización Fase 1.3:** la obligatoriedad de certificación aplica solo a ciclos con ingreso **≥ 2026-11-29 (GT)**. El inventario en diagnóstico anterior al corte queda **fuera** de regularización masiva. Ver [`TC-ERP-LAB-DIAGNOSTIC-GATE-PHASE-1.3.md`](./TC-ERP-LAB-DIAGNOSTIC-GATE-PHASE-1.3.md).

### 5.1 Población

- Series `in_workshop`: **4306** (distinct `serial_number` plano: 4306).

### 5.2 Proxy (solo `upper(serial_number)` ↔ `ont_runs.serial`, sin S2–S4 ni ciclo)

| Clase proxy | Conteo |
| :--- | ---: |
| Algún PASS en SN plano | 18 |
| Algún FAIL en SN plano | 15 |
| Sin fila ont en SN plano | 4272 |
| `ingress_count > 1` en diagnóstico | 0 |

**Interpretación:** la mayoría en diagnóstico **no** tiene corrida visible por SN primario; muchas corridas pueden estar en **S2/S3/MAC** o faltar sync. **No** sustituye política `validateLabGate` (ciclo + aliases).

### 5.3 UNKNOWN

- Causas: sin ancla `INGRESO A TALLER` / dispersión; `ingress_count > 1` sin auditoría; ciclo no inferido.
- Plan: mejorar correlación S2–S4; no fabricar corridas; job offline join (propuesto en Fase 0).

### 5.4 Política Fase 2 (fail-closed)

| Estado | Gate 01 |
| :--- | :--- |
| PASS/FAIL vigente | Permitir |
| UNKNOWN | **Bloquear** |
| STALE / MISSING / INVALID / NOT_RUN / ABORTED | **Bloquear** |

---

## 6. Rendimiento

### 6.1 Bench lógica (Vitest, sin Supabase)

Archivo: `labCertificationBatch.bench.test.ts`  
Tamaños: 1, 50, 100, 250, 500, 1000 equipos.  
Diseño: **1 carga ont** en batch real; bench valida O(n) filtrado en memoria.

| n | Tiempo total aprox. (última corrida) |
| :---: | :---: |
| 1000 | ~248 ms (batería completa en un test file) |

Sin P95/P99 en red real — **BLOCKED** hasta stack aislado con `.env` `ISOLATED_SUPABASE_*`.

### 6.2 N+1

| Consulta | Batch API |
| :--- | :--- |
| `series` | 1× `.in(id)` |
| `ont_runs` | 1× OR aliases |
| Ciclo (`resolveIngressCycleStart`) | **N×** (hasta 25 equipos API) — deuda conocida |

---

## 7. UI/UX y E2E

| Ítem | Estado |
| :--- | :--- |
| Individual / masivo / refresh | Implementado; evidencia visual **PENDING** |
| Screenshots | [`docs/audits/qa/TC-LAB-UI-QA.md`](./qa/TC-LAB-UI-QA.md) |
| E2E Playwright | **No** en repo |
| JWT real contra API | **BLOCKED** |

---

## 8. Regresión

```bash
npm run test:unit -- src/modules/lab-certification
npm run test:unit -- src/modules/workshop/server/workshopOperateService.rpc.test.ts src/modules/workshop/server/workshopOperateBatchTx.contract.test.ts
```

| Suite | Tests | Resultado |
| :--- | ---: | :---: |
| lab-certification | **37** | PASS |
| workshop RPC contract (289 oracle) | 3 | PASS |
| workshopOperateService.rpc (289 nombre) | 2 | PASS |
| Checklist transaccional 14/14 Gate 01 | — | **No contabilizado** |
| PG `workshop_operate_batch_tx` | — | Requiere `ISOLATED_SUPABASE_*` |

---

## 9. Plan Fase 2 y rollback (solo diseño)

1. Decisión arquitectónica A vs B (comité).  
2. Staging: aplicar migración elegida + `validate_lab_gate`.  
3. Piloto 2 semanas diagnóstico obligatorio informativo ya en prod UI.  
4. Activar gate RPC solo con feature flag.  
5. **Rollback:** flag off; función gate `OR true` en emergencia; revert migración desde backup función.

---

## 10. Archivos añadidos en Fase 1.2 (validación)

- `src/modules/lab-certification/application/labCertificationRoutes.security.test.ts`
- `src/modules/lab-certification/application/labCertificationBatch.bench.test.ts`
- `src/modules/lab-certification/domain/dutIdentityPolicy.test.ts`
- `docs/audits/TC-ERP-LAB-DIAGNOSTIC-GATE-PHASE-1.2.md`
- `docs/audits/qa/TC-LAB-UI-QA.md`

---

## 11. Stop

Desarrollo detenido. Fase 2 requiere autorización explícita.

**Commit Fase 1.2 (documentación + tests validación):** rama `audit/architecture-integrity-2026-10-29`, mensaje `docs(lab-certification): phase 1.2 RPC audit and validation` — implementación Fase 1 permanece en `802b5cf63507522536ebea3f443db629fd1482c4`.