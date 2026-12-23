# TC-ERP ↔ TC-LAB — Fase 1.4 (administración dinámica de políticas)

**Fecha cierre técnico:** 2026-11-30  
**Commit consolidación Fase 1.4:** `6fc5ac7ceb0d26c7609e167055660c86d61dc5a3` — `feat(lab-certification): phase 1.4 dynamic lab gate policy admin` (local, sin push)  
**Cierre dictamen independiente (working tree):** migración `295_lab_gate_policy_tx_isolated.sql` + servicio RPC + RLS 295 + pruebas concurrencia/G5 (sin commit automático).  
**Recuperación G1:** 2026-11-29 (sesión validación integral)  
**Rama:** `audit/architecture-integrity-2026-10-29` (commit local, sin push)  
**Baseline funcional:** commits `3e20248` (Fase 1.3 tech + temporal), `d1e693d` (cierre doc 1.3)  
**Precedente auditoría:** [`TC-ERP-LAB-DIAGNOSTIC-GATE-PHASE-1.3.md`](./TC-ERP-LAB-DIAGNOSTIC-GATE-PHASE-1.3.md)  
**Estado operativo:** informativo (seed y defaults); **Gate 01 prod BLOCKED**. **Sin** push / merge / deploy / migraciones prod / RPC prod.

**Cadena commits locales (post-`6fc5ac7`):** `91113e0` (migr. 290–292 QA) · `055606f` (atomicidad compensada) · `76be286` (dev:isolated + integración).

### Leyenda de dictamen

| Etiqueta | Significado |
| :--- | :--- |
| **PASS unitario** | Vitest dominio/mock sin PG ni Next |
| **PASS integración** | PG aislado 54331/54332 o API mock |
| **PASS transaccional** | Transacción SQL única verificada (RPC 295) |
| **PARTIAL** | Evidencia incompleta (p. ej. un 401 sin suite JWT completa) |
| **FAIL** | Criterio incumplido con evidencia |
| **BLOCKED** | Dependencia externa no satisfecha |

### Tablero de cierre

| Ítem | Dictamen |
| :--- | :---: |
| Perfil Next.js aislado | **PASS integración** — `npm run dev:isolated`, puerto **3001**, `.next-isolated`, guard anti-prod, banner QA |
| Atomicidad configuración | **PASS transaccional (QA)** — RPC `admin_update_lab_gate_policy_tx` (295); compensación JS **≠** garantía transaccional |
| RLS / PostgREST vs RBAC | **PASS integración** — 295; usuario sin rol no lee; admin sí |
| Concurrencia PUT | **PASS integración** — `labGatePolicyConcurrency.pg.test.ts` (VERSION_CONFLICT + 1 activa) |
| JWT real y seguridad API | **PASS integración** — 7/7 `npm run test:integration:lab-gate-jwt` (vitest.isolated.config.ts) |
| QA visual panel | **PARTIAL** — usuario `lab-gate-visual-admin@isolated.test`; capturas UI pendientes de sesión browser estable |
| Reconciliación RPC 279/289 | **PASS integración** (diseño documentado §15); sin implementar bloqueo |
| G5 rendimiento PG carga política | **PASS integración** — 100–1000× `loadActiveLabGateRuntimePolicy` (&lt;250 ms/iter) |
| Gate 01 transaccional | **NO AUTORIZADO** |

---

## 0. Reglas de negocio congeladas (heredadas 1.3)

| Regla | Estado |
| :--- | :---: |
| Catálogo obligatorio: ONT, EMTA 3.0, EMTA 3.1 (UUID prod en `labGateTechnologyScope.ts`) | **CONGELADO** |
| Corte `2026-11-29` (America/Guatemala); sin retroactividad | **CONGELADO** |
| IPTV / STB / DTH no elegibles vía configuración admin | **CONGELADO** (CHECK SQL + dominio) |
| SSOT dominio; exenciones / no obligatorio ≠ PASS ficticio | **CONGELADO** |
| Bloqueo transaccional solo con `transactional_gate_authorized` (Fase 2) | **CONGELADO** |

---

## 1. Objetivo Fase 1.4

Módulo **Configuración → Políticas operativas → Certificación de laboratorio** para activar/desactivar obligatoriedad por tecnología y operación **sin redeploy**, con auditoría, RBAC y un **único motor** (`lab-certification.policy.ts` + `resolveDynamicMandatory`).

Desactivar la obligatoriedad **no** impide consultas de certificación ni borra historial.

---

## 2. Arquitectura

```
┌─────────────────────────────────────────────────────────────────┐
│ UI: configuracion/politicas-operativas/certificacion-laboratorio │
└────────────────────────────┬────────────────────────────────────┘
                             │ GET/PUT
┌────────────────────────────▼────────────────────────────────────┐
│ API: /api/v1/admin/lab-gate-policy (+ /audit)                    │
│      requireApiUser + roleGuard (server-side)                    │
└────────────────────────────┬────────────────────────────────────┘
                             │
┌────────────────────────────▼────────────────────────────────────┐
│ labGatePolicyService — PUT → RPC 295 (transacción única)           │
└────────────────────────────┬────────────────────────────────────┘
                             │
┌────────────────────────────▼────────────────────────────────────┐
│ lab_gate_* tables (migración 294 — solo aislado)                  │
└────────────────────────────┬────────────────────────────────────┘
                             │ load active version
┌────────────────────────────▼────────────────────────────────────┐
│ labGatePolicyRepository → LabGateRuntimePolicy                     │
└────────────────────────────┬────────────────────────────────────┘
                             │
┌────────────────────────────▼────────────────────────────────────┐
│ validateLabGate / validateLabGateBatch → validateLabGateFromRuns   │
│   static: labGateMandatory + labGateEffectiveFrom + tech scope     │
│   dynamic: resolveDynamicMandatory(runtimePolicy)                  │
└───────────────────────────────────────────────────────────────────┘
```

**Principio:** no segundo motor. `policyCompliant` evalúa runs de lab; la obligatoriedad administrativa es ortogonal (`gateMandatory` / `transactionalEnforcementActive`).

### 2.1 Obligatoriedad efectiva (cadena AND)

Para exigir PASS en bloqueo futuro (Fase 2) deben cumplirse **simultáneamente**:

1. Gate transaccional implementado y `transactional_gate_authorized = true`.
2. Interruptor general activo (`general_obligation_enabled`).
3. Modo `mandatory` (no `informational`).
4. Tecnología en catálogo autorizado (`labGateTechnologyScope.ts`).
5. Tecnología habilitada en política activa.
6. Operación con `block_when_mandatory = true`.
7. Ciclo operativo sujeto a `effective_from` (misma semántica que `labGateEffectiveFrom`).

Hoy **(1)** y enforcement RPC están en **false** por diseño; el producto sigue informativo.

### 2.2 Contingencia lectura de configuración

| `loadedFrom` | Comportamiento |
| :--- | :--- |
| `database` | Política activa versionada |
| `default` | `createDefaultLabGateRuntimePolicy()` — informativo, oblig. global off |
| `unavailable` | Misma base que default; metadato para diagnóstico — **no** se asume “política desactivada” como excusa para inventar PASS |

**Pérdida de conexión / config inválida / sin versión activa:** el motor cae a default/unavailable; una obligatoriedad autorizada en BD **no** queda silenciosamente desactivada por error de lectura — se trata como indisponibilidad de configuración, no como exención. Sin PASS ficticio.

**Configuración inválida en admin PUT:** rechazo en RPC (CHECK catálogo, fecha mínima, conteo tecnologías) sin mutar versión activa.

RPC 279/289 (Fase 2) deben leer política + versión **dentro de la misma transacción** que el cambio de estado operativo; el panel admin ya versiona vía 295.

### 2.3 Ciclos abiertos al reactivar tecnología

Semántica heredada 1.3: la fecha de aplicación se evalúa por **inicio de ciclo de ingreso** (`ingressCycleStart`). Reactivar una tecnología en admin **no** retroactiva ciclos ya iniciados antes del corte ni regulariza histórico. Reingresos posteriores al corte quedan sujetos a política estática + dinámica vigente en el momento de la consulta.

### 2.4 Matriz tecnología desactivada / reactivada (sin cambio de semántica)

Evaluación temporal: `ingressCycleStart` vs `effective_from` (2026-11-29 America/Guatemala). Obligatoriedad dinámica además exige interruptor global + modo `mandatory` + tecnología habilitada en versión activa + `transactional_gate_authorized` (hoy false).

| Ciclo de ingreso | Tecnología OFF en política activa | Tecnología ON en política activa |
| :--- | :--- | :--- |
| Inicio **antes** del corte | Estático: legado / no retroactivo | Dinámico solo si ciclo sujeto a corte |
| Inicio **en** período OFF admin | `NOT_APPLICABLE_TECHNOLOGY` / consulta permitida; **no** PASS ficticio | Misma fila si OFF |
| Inicio **después** de reactivar | N/A (OFF no aplica a nuevos si OFF) | Dinámico según política vigente al consultar |
| Tecnología fuera de catálogo (IPTV/STB/DTH) | Siempre exenta vía scope; no bloqueada por fallo de lectura | Igual |

**Desactivación global (`general_obligation_enabled=false` o modo `informational`):** consultas de certificación siguen; no se inventa PASS; equipos fuera de alcance no se bloquean.

---

## 3. Persistencia (migración 294 — aislado)

**Archivo:** `supabase/migrations/294_lab_gate_policy_isolated.sql`

| Tabla | Propósito |
| :--- | :--- |
| `lab_gate_settings` | Versión, activa, interruptor global, modo, `effective_from`, `transactional_gate_authorized`, actor, motivo |
| `lab_gate_technology_policies` | ON/OFF por UUID (CHECK solo 3 IDs prod) |
| `lab_gate_operation_policies` | Preparación por código de operación / gate |
| `lab_gate_policy_audit` | Snapshots anterior/nuevo, motivo, acción |

**Seed inicial seguro:** `general_obligation_enabled=false`, `informational`, `transactional_gate_authorized=false`, operaciones con `block_when_mandatory=false`.

**RLS (294 + 295):** SELECT `authenticated` **solo** si `app_lab_gate_policy_can_read()` (admin/supervisor/gerencia enum o GERENTE GENERAL). Auditoría: admin/supervisor. Escritura: RPC `admin_update_lab_gate_policy_tx` (service_role desde API); sin INSERT/UPDATE authenticated directo.

**RPC QA (295):** una transacción — permiso actor, `expected_version`, advisory lock, desactivación previa, nueva versión, tecnologías/operaciones, auditoría, verificación de una sola activa; `transactional_gate_authorized` **no modificable** por ruta admin (se copia de versión activa).

**Prod:** migración **no aplicada** en esta fase.

---

## 4. Matriz RBAC

Definición: `src/modules/lab-certification/domain/labGatePolicyPermissions.ts`

| Acción | Roles |
| :--- | :--- |
| Consultar configuración | `admin`, `supervisor`, `gerencia` |
| Modificar configuración | `admin` |
| Activar/desactivar obligatoriedad global (PUT) | `admin` |
| Consultar auditoría | `admin`, `supervisor` |

PUT exige `changeReason` no vacío (`labGatePolicyService`). UI puede ocultar controles; **403** en API sin rol.

| Permiso conceptual (spec §9) | Implementación |
| :--- | :--- |
| Consultar configuración | GET policy + `LAB_GATE_POLICY_ROLES_READ` |
| Modificar configuración | PUT + `LAB_GATE_POLICY_ROLES_WRITE` |
| Activar obligatoriedad | Campo `general_obligation_enabled` + modo `mandatory` (admin) |
| Desactivar obligatoriedad | Mismos campos |
| Consultar auditoría | GET `/audit` + `LAB_GATE_POLICY_ROLES_AUDIT` |

---

## 5. API de configuración

| Método | Ruta | Descripción |
| :--- | :--- | :--- |
| GET | `/api/v1/admin/lab-gate-policy` | DTO administrativo + estado actual |
| PUT | `/api/v1/admin/lab-gate-policy` | Nueva versión activa (desactiva anterior), audit |
| GET | `/api/v1/admin/lab-gate-policy/audit` | Historial paginado |

Módulo authz log: `config` / `lab_gate_policy_read` | `lab_gate_policy_write`.

**Nota:** `transactional_gate_authorized` **no acepta** valor del cliente en PUT: el servidor conserva el flag de la versión activa (o `false` si no hay fila). La UI no envía el campo y el toggle está deshabilitado. Manipulación JSON con `transactional_gate_authorized: true` → persistencia sigue en **false** (`labGatePolicyService.test.ts`).

---

## 6. Interfaz administrativa

| Ruta | Componente |
| :--- | :--- |
| `src/app/(erp)/configuracion/politicas-operativas/certificacion-laboratorio/page.tsx` | Panel política TC-LAB |
| Enlace | `src/app/(erp)/configuracion/page.tsx` → “Certificación TC-LAB” |

Contenido: interruptor global, modo informativo/obligatorio, fecha de aplicación (visualización alineada a dominio), tecnologías ONT/EMTA 3.0/3.1, operaciones preparatorias, última modificación, historial (audit), confirmación + motivo al guardar.

---

## 7. Integración motor central

| Archivo | Rol Fase 1.4 |
| :--- | :--- |
| `domain/labGateRuntimePolicy.ts` | DTO runtime, `resolveDynamicMandatory`, defaults seguros |
| `infrastructure/labGatePolicyRepository.ts` | Carga versión activa |
| `application/labGatePolicyService.ts` | Admin CRUD versionado |
| `domain/labGateMandatory.ts` | Recibe `runtimePolicy` |
| `domain/lab-certification.policy.ts` | `validateLabGateFromRuns(..., runtimePolicy)`; `labGatePolicyVersion`, `transactionalEnforcementActive` |
| `application/validateLabGate.ts` / `validateLabGateBatch.ts` | Carga política en servidor |

Catálogo tecnológico sigue acotado en **`labGateTechnologyScope.ts`**; ampliación requiere cambio de código + autorización funcional.

---

## 8. Configuración por operación (preparación)

Códigos en migración y dominio (sin bloqueo productivo mientras flags en false):

| Código | Uso |
| :--- | :--- |
| `GATE:INITIAL_DIAGNOSTIC` | Diagnóstico — **no** bloqueo productivo Fase 1.4 seed |
| `WORKSHOP:REPARACIÓN COMPLETADA` | Reparación |
| `WORKSHOP:REACONDICIONADO COMPLETADO` | Reacondicionamiento |
| `WORKSHOP:CONTROL DE CALIDAD COMPLETADO` | Calidad |
| `GATE:QUALITY_CONTROL` / `GATE:DISPATCH` | Gates QC / despacho |

Recepción, identificación y ejecución de pruebas en laboratorio **sin** gate de obligatoriedad en esta fase.

---

## 9. Pruebas y evidencia QA

### 9.1 Suites ejecutadas (2026-11-29 local, commit Fase 1.4 local)

```bash
npm run test:unit -- src/modules/lab-certification src/shared/authz/workshopTabPermissions.test.ts
# Test Files  16 passed (16) | Tests  85 passed (85)
```

Incluye:

- `labGateRuntimePolicy.test.ts` — obligatoriedad admin sin `transactional_gate_authorized` → `transactionalEnforcementActive` **false**.
- `labGatePolicyService.test.ts` — fecha mínima, UUID rechazado, flag transaccional ignorado.
- `labGatePolicyRoutes.security.test.ts` — 401/403 GET/PUT/audit (mock JWT).
- `labGateTemporalPolicy.test.ts`, `labGateMandatoryMatrix.test.ts` (15), batch, bench.
- Regresión `workshopTabPermissions.test.ts` (6).

### 9.2 Entorno aislado verificado (G1 — recuperado)

| Verificación | Evidencia |
| :--- | :--- |
| Docker | Client/Server 29.2.0, Desktop 4.59.0; WSL `docker-desktop` disponible |
| Identidad stack | `assert-isolated-supabase-target.ps1` → `tc-erp-isolated-verify`, **PG 54332**, API **54331**, Studio **54333** |
| Sin prod | URL aislada `127.0.0.1`; guard rechaza `gpvocfptmsskgfpacadl` |
| Contenedores | `supabase_db_tc-erp-isolated-verify` en `0.0.0.0:54332->5432/tcp` |
| Migración 294 | Log `.tmp-isolated-start-g1b.log`: `Applying migration 294_lab_gate_policy_isolated.sql` |

**Cadena de migraciones 290–294 (primer fallo y corrección en working tree, no prod):**

| Orden | Migración | Fallo inicial | Resolución en QA aislado |
| :---: | :--- | :--- | :--- |
| 291 | `291_lab_tools_rls.sql` | `register_or_update_tool` inexistente | Grants condicionados con `to_regprocedure` |
| 292 | `292_fix_zte_zxv10_iptv_120_series.sql` | Marca ZTE ausente en catálogo seed | `NOTICE` + `RETURN` (sin backfill en aislado) |
| 294 | `294_lab_gate_policy_isolated.sql` | — | Aplicada tras 290–293 |

**No se omitieron migraciones;** no se aplicó 294 fuera de orden.

**SQL post-reset (representativo):**

```text
lab_gate_settings activa: general_obligation_enabled=f, enforcement_mode=informational, transactional_gate_authorized=f
lab_gate_* : RLS enabled (4 tablas)
CHECK IPTV: INSERT tecnología 6b304962… → rechazo
```

Screenshot Studio aislado: [`docs/audits/evidence/g1-supabase-studio-isolated-54333.png`](./evidence/g1-supabase-studio-isolated-54333.png)

### 9.3 Integración PostgreSQL + persistencia

```bash
# ISOLATED_SUPABASE_URL=http://127.0.0.1:54331 + keys de `supabase status --workdir .supabase-isolated-work`
npm run test:integration:lab-gate-policy
# Test Files  5 passed (5) | Tests  18 passed (18)  — 2026-11-30, post-295
```

| Escenario | Resultado |
| :--- | :---: |
| Seed 294 / RPC 295 presente / CHECK catálogo | **PASS integración** |
| Toggle tecnología + versión + auditoría (RPC) | **PASS integración** |
| Fecha &lt; 2026-11-29 / UUID IPTV | **PASS integración** |
| `transactional_gate_authorized` inmutable en PUT | **PASS unitario + integración** |
| PostgREST anon INSERT | **PASS integración** |
| RLS: sin rol → 0 filas; admin → lectura | **PASS integración** |
| Concurrencia misma `expected_version` | **PASS integración** (1 OK, 1 `VERSION_CONFLICT`, 1 activa) |
| Carga política ×100–1000 (G5) | **PASS integración** |
| Atomicidad compensada JS | **FAIL como PASS transaccional** — sustituida por 295 |

**Nota:** la compensación del commit `055606f` permanece en historial git pero **no** es la garantía vigente; `updateLabGatePolicy` delega solo en RPC.

### 9.4 JWT / API Next (E2E)

| Escenario | Resultado |
| :--- | :---: |
| API `/api/v1/admin/lab-gate-policy` sin JWT | **PASS** (mock unitario) |
| API con roles | **PASS** (mock unitario) |
| JWT real → rutas Next admin (`:3001`) | **PARTIAL** — usar `npm run dev:isolated` + `LAB_GATE_E2E_BASE_URL=http://127.0.0.1:3001` |
| Panel ERP screenshots ONT / EMTA 3.0 / 3.1 | **BLOCKED** — sesión operador + capturas no ejecutadas en este cierre |

**Perfil obligatorio E2E:** `npm run dev:isolated` (puerto **3001**, `.next-isolated`, Supabase **54331**). No usar `:3000` con `.env.local` prod para dictamen de seguridad.

Suite: `labGatePolicyJwt.isolated.test.ts` (omitida si falta `LAB_GATE_E2E_BASE_URL`).

### 9.5 Regresión unitaria

```bash
npm run test:unit -- src/modules/lab-certification src/shared/authz/workshopTabPermissions.test.ts
# Test Files  17 passed | Tests  86 passed | 4 skipped (JWT E2E preparados)
```

### 9.6 Cobertura requisito §11 (dominio / mocks)

| Escenario | Evidencia |
| :--- | :--- |
| Interruptor global desactivado / default | `createDefaultLabGateRuntimePolicy`, seed SQL, matrix tests |
| Modo informativo | Default + seed |
| Tecnologías individuales ONT / 3.0 / 3.1 | Matrix + scope tests |
| Tecnologías excluidas (IPTV, STB, DTH) | `labGateTechnologyScope.test.ts` |
| Combinaciones y lotes mixtos | `labGateMandatoryMatrix`, batch tests |
| Ciclos antes/después corte | `labGateTemporalPolicy.test.ts` |
| Sin bloqueo transaccional sin flag | `labGateRuntimePolicy.test.ts` |
| API sin JWT / sin rol | `labCertificationRoutes.security.test.ts`, `labGatePolicyRoutes.security.test.ts` |
| Campo transaccional manipulado | `labGatePolicyService.test.ts` |

**Pendiente en G1:** JWT real, modificaciones concurrentes E2E, admin API contra Supabase aislado, `labGatePolicy294.pg.test.ts`.

---

## 10. Estrategia de rollback

| Nivel | Acción |
| :--- | :--- |
| UI / API | Revertir archivos Fase 1.4; rutas workshop siguen usando default runtime |
| Dominio | Sin migración aplicada: `loadedFrom: default` conserva comportamiento 1.3 |
| DB aislado | Desactivar fila activa e insertar versión restaurando snapshot en `lab_gate_policy_audit`; o drop tablas `lab_gate_*` y re-ejecutar seed del bloque DO en 294 |
| Prod | **No aplicar** 294 hasta cierre G1–G3 + autorización |

---

## 11. Gates G1–G7 (sin resolver por 1.4)

| Gate | Dictamen Fase 1.4 |
| :--- | :---: |
| G1 Entorno aislado QA | **PASS integración** — 294+295 en PG 54332 |
| G2 Scope + JWT real API ERP | **PARTIAL** — mecanismo `dev:isolated`; suite JWT no integral en este cierre |
| G3 RPC staging 279/289 | **PASS integración (diseño)** — §15; sin cambio prod |
| G4 Mixto transaccional | **BLOCKED** — Gate 01 |
| G5 Rendimiento DB | **PASS integración** — carga política 100–1000; bench dominio **PASS unitario** |
| G6 QA visual panel ERP | **BLOCKED** |
| G7 Regresión unitaria | **PASS unitario** (86) + **PASS integración** (18 PG) |
| Gate 01 producción | **BLOCKED** |
| Panel admin sustituye G1–G3 | **NO** |

---

## 12. Dictamen por componente

| Componente | Dictamen | Notas |
| :--- | :---: | :--- |
| Migración 294 (diseño + seed) | **PASS** | Solo aislado |
| Modelo versionado + auditoría | **PASS transaccional (QA)** | RPC 295 + `expected_version` |
| RBAC API | **PASS** | Roles en dominio + `requireApiUser` |
| Motor único + `resolveDynamicMandatory` | **PASS** | Sin PASS ficticio |
| Estado inicial informativo | **PASS** | Global off, transaccional off |
| UI administrativa | **PASS** (código) | G6 visual pending |
| Tests dominio + regresión | **PASS** | 85/85 |
| Protección `transactional_gate_authorized` | **PASS** | Servidor ignora payload |
| Integración PG 294/295 + persistencia/RLS/concurrencia | **PASS integración** | 18 tests |
| RLS PostgREST alineado RBAC | **PASS integración** | Migración 295 |
| JWT real API Next + panel screenshots | **PARTIAL / BLOCKED** | `:3001` disponible; capturas pendientes |
| Despliegue / prod | **BLOCKED** | Sin push/merge/deploy |
| Fase 2 transaccional | **BLOCKED** | No iniciada |

**Dictamen global Fase 1.4 (cierre 2026-11-30):** **PASS condicionado a QA visual** — transaccional 295, PG 18/18, JWT 7/7, unitarios 86; **BLOCKED** Gate 01 / Fase 2 impl. Preparación Fase 2: [`TC-ERP-LAB-GATE-PHASE-2-PREPARATION.md`](./TC-ERP-LAB-GATE-PHASE-2-PREPARATION.md).

### Evidencia JWT (7/7, sin skips)

```bash
npm run dev:isolated   # :3001 + .env.isolated.qa
npm run test:integration:lab-gate-jwt
```

| Caso | Resultado |
| :--- | :---: |
| 401 sin JWT | PASS |
| 403 sin rol | PASS |
| 200 admin + transaccional false | PASS |
| Supervisor lectura / PUT 403 | PASS |
| Audit supervisor / viewer 403 | PASS |
| PUT ignora `transactional_gate_authorized` | PASS |
| `VERSION_CONFLICT` con `expected_version` obsoleta | PASS |

### Impedimentos resueltos en cierre

- Vitest excluía `*.isolated.test.ts` → `vitest.isolated.config.ts` + `run-lab-gate-jwt-isolated.ps1`.
- Next leía roles desde prod → `app-config`/`server` perfil aislado + migración **296** `GRANT SELECT user_roles TO service_role` (QA).
- Cliente `.env.local` vs aislado → `scripts/dev-isolated.ps1` genera `.env.isolated.qa` + `DOTENV_CONFIG_OVERRIDE`.

### 15. Reconciliación RPC 279 / 289 (diseño objetivo — sin implementar)

| Dimensión | Contrato **prod** vigente (279 `workshop_operate_series_batch_tx`) | Contrato **repo/aislado** (289 `workshop_operate_batch_tx`) | **Objetivo Fase 2** |
| :--- | :--- | :--- | :--- |
| Identidad actor | JWT usuario; rechaza `service_role` en productivo histórico | JWT + validaciones 269 | Mismo usuario en gate y mutación estado |
| Autorización | Roles operacionales + assert RPC | Enforced por defecto (269) | `app_assert_any_role` + permiso taller |
| Lab gate | Consulta previa / no transaccional con política versionada | Idem en app layer | **SELECT política activa FOR UPDATE** en misma TX que operate |
| Atomicidad serie/lote | Por serie / expansión OS | Lote `p_diagnostics` | Idempotencia + sin mezcla PASS parcial ficticio |
| Auditoría | Movimientos taller | + outbox patterns | Audit gate con `settings.version` y snapshot |
| Política TC-LAB | Dominio TS | `validateLabGate*` + runtime | Versión de `lab_gate_settings` leída en TX 279/289 unificada |
| Rollback | Fail por serie | Fail batch según contrato | Preservar estado workshop si gate falla |

**Restricción respetada:** RPC productivas 279/289 **no modificadas** en este cierre.

### 14.1 Impedimentos pendientes

1. Ejecutar `LAB_GATE_E2E_BASE_URL=http://127.0.0.1:3001 npm run test:integration:lab-gate-jwt` con `dev:isolated` activo.
2. Capturas panel: toggles ONT / EMTA 3.0 / 3.1, persistencia tras recarga, permisos, historial.
3. Commit local aislado de 295 + servicio (sin push) cuando el revisor autorice.

---

## 13. Archivos clave (commit Fase 1.4 local + cierre 295 working tree)

```
supabase/migrations/294_lab_gate_policy_isolated.sql
supabase/migrations/295_lab_gate_policy_tx_isolated.sql
src/modules/lab-certification/domain/labGateRuntimePolicy.ts
src/modules/lab-certification/domain/labGatePolicyPermissions.ts
src/modules/lab-certification/infrastructure/labGatePolicyRepository.ts
src/modules/lab-certification/application/labGatePolicyService.ts
src/modules/lab-certification/domain/labGateMandatory.ts
src/modules/lab-certification/domain/lab-certification.policy.ts
src/modules/lab-certification/application/validateLabGate.ts
src/modules/lab-certification/application/validateLabGateBatch.ts
src/app/api/v1/admin/lab-gate-policy/route.ts
src/app/api/v1/admin/lab-gate-policy/audit/route.ts
src/app/(erp)/configuracion/politicas-operativas/certificacion-laboratorio/page.tsx
src/app/(erp)/configuracion/page.tsx
src/modules/lab-certification/domain/labGateRuntimePolicy.test.ts
docs/audits/TC-ERP-LAB-DIAGNOSTIC-GATE-PHASE-1.4.md
```

---

## 14. Stop

Desarrollo Fase 1.4 detenido. Sin push, merge, deploy, migración prod ni activación Gate 01.

**Seguimiento:** Fase 1.3 — [`TC-ERP-LAB-DIAGNOSTIC-GATE-PHASE-1.3.md`](./TC-ERP-LAB-DIAGNOSTIC-GATE-PHASE-1.3.md).  
Fase 2 requiere autorización explícita, cierre mínimo G1–G3 y habilitación consciente de `transactional_gate_authorized`.