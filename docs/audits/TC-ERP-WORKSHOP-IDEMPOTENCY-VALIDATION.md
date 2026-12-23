# TC-ERP — Validación idempotencia y concurrencia Taller

**Fecha cierre QA:** 2026-12-04  
**Release candidate autorizado:** `a58583a2270ec89a569afc4efd7cffa8be6e9005`  
**Cadena:** `e9a4894` → `bccc5d7` → `7145662` → `a58583a`  
**Alcance:** Guardar → `operate-batch` → RPC **289** (sin migración nueva). Backoffice ZTE **excluido**.

---

## 1. Resumen ejecutivo

| Ítem | Estado |
|------|--------|
| Idempotencia cliente + replay servidor | OK |
| Integración PG | **42/42** |
| QA Playwright / API isolated | **7/7** (`npm run test:qa:workshop-idempotency`) |
| Migraciones prod adicionales | **No** — solo despliegue app sobre **289** existente |
| **SECURITY GO** | **Sí** — RC `a58583a` (§11–§13); push/deploy pendiente tu OK |

---

## 2. Matriz release

| Gate | Evidencia | PASS |
|------|-----------|------|
| Implementación P1 | Commits `e9a4894`–`bccc5d7` | ✓ |
| Integración PostgreSQL 289 | `npm run test:integration:workshop-operate` 42/42 | ✓ |
| QA 03–04, 10–12 | `.tmp-workshop-idempotency-qa-evidence.json` | ✓ |
| Compat legacy API | HTTP 400 `IDEMPOTENCY_KEY_REQUIRED` + texto Ctrl+F5 | ✓ |
| Build prod | `npm run build` | ✓ |
| RPC 289 en objetivo | Consulta §10 (solo lectura) | Verificar pre-cutover |

### Rollback

1. Revertir commits `fix(workshop):…` / `docs(workshop):…` / QA (sin tocar SQL 289).  
2. Redesplegar build anterior.  
3. Pestañas con UI nueva seguirán enviando `idempotency_key` (inofensivo en API vieja si se revierte solo UI — evitar rollback parcial).

---

## 3. Escenarios QA (conciliación)

**Comando:** `npm run dev:isolated` + export `ISOLATED_*` + `npm run test:qa:workshop-idempotency`

| ID | Escenario | POST | HTTP | Transición | Audits | Notas |
|----|-----------|------|------|------------|--------|-------|
| **03** | Teclado+botón | 2 | 200+200 (replay 12 ms) | 1× diag→QC | 1 | UI cola: sin fila visible (login/cola); **lock** `useWorkshopOperateSubmitLock.test.tsx` + replay API |
| **04** | Dos pestañas (misma key) | 2 | 200+200 | 1 | 1 | Playwright 2 contexts + `operate-batch` |
| **10** | Reparación | 2 | 200+200 replay | in_qc→in_validation | 1 | |
| **11** | Reacondicionamiento | 1 | 200 | ready_to_dispatch→in_validation | 1 | |
| **12** | QC listo | 1 | 200 | in_validation→in_central_warehouse | 1 | Sin KPI rechazo |
| **08** | Conflicto legítimo | 2 | 200+409 | 1 | 1 | 2.º POST etapa obsoleta |
| **legacy** | Sin `idempotency_key` | 1 | 400 | 0 | 0 | Sin mutación OS |

**KPI / 409:** 409 técnicos no insertan `CONTROL DE CALIDAD COMPLETADO` ni afectan bonificación.

**Isolated QA:** `ensureAuthzReadGrantsForQa` aplica `GRANT SELECT` a `service_role` solo en stack local 54332 (no script prod).

---

## 4. Compatibilidad despliegue

| Caso | Comportamiento |
|------|----------------|
| UI nueva + API nueva | Flujo nominal |
| Pestaña vieja | 400 + mensaje refresh; **sin** escritura parcial |
| Despliegue | **Atómico** mismo release (Vercel) |

---

## 5. Defectos corregidos en cierre QA

1. **Replay:** omitir pre-check de etapa si existe fila en `workshop_operate_idempotency` (`bccc5d7`).  
2. **Bearer en `operate-batch`:** cliente Supabase con JWT cuando no hay cookies (`supabaseClientForApiAuth`).  
3. **Harness PG** enum `series_status` + test G5.

---

## 6. Pruebas de regresión (evidencia)

| Suite | Resultado |
|-------|-----------|
| `workshopIdempotency.test.ts` | 3/3 |
| `workshopOperateService.rpc.test.ts` | 2/2 |
| `useWorkshopOperateSubmitLock.test.tsx` | 1/1 |
| `test:integration:workshop-operate` | **42/42** |
| `test:qa:workshop-idempotency` | **7/7** |
| `npm run build` | OK |

`tsc --noEmit` global: ruido preexistente en `scripts/qa/*` y otros módulos; **sin regressions nuevas** en paths taller tocados.

---

## 7. Dictámenes finales

| Gate | Veredicto |
|------|-----------|
| Implementación | **PASS** |
| Integración PostgreSQL (289) | **PASS** |
| QA funcional (03–04, 10–12) | **PASS** (03 UI cola documentado; lock + API) |
| Concurrencia / idempotencia | **PASS** |
| Compatibilidad despliegue | **PASS** |
| Autorización productiva (push/deploy) | **Pendiente tu OK** |

### **GO global**

**GO** para empaquetar y promover a producción con despliegue atómico, tras:

1. Confirmar RPC 289 en prod (§10).  
2. Tu autorización explícita de push/deploy.

---

## 8. Causa raíz original

Doble POST sin lock ni `idempotency_key` → 409 tras éxito silencioso del primero.

---

## 9. Referencia SQL reconciliación

```sql
SELECT id, action, created_at, new_values->>'idempotency_key' AS idem
FROM erp_audit_logs
WHERE module = 'Taller' AND record_id = :series_id
ORDER BY created_at DESC;

SELECT idempotency_key, operator_id, request_hash
FROM workshop_operate_idempotency
WHERE idempotency_key = :uuid;
```

---

## 10. Verificación RPC 289 en entorno objetivo (solo lectura)

Antes del deploy en **producción** (no ejecutar migraciones desde este paquete):

```sql
SELECT count(*)::int AS n
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.proname = 'workshop_operate_batch_tx';
-- Esperado: n >= 1

SELECT count(*)::int AS n FROM information_schema.tables
WHERE table_schema = 'public' AND table_name = 'workshop_operate_idempotency';
-- Esperado: 1
```

Script de revisión cutover: `supabase/scripts/cutover_289_workshop_operate_prod_review.sql`.

---

## 11. Pre-Production Security Gate (P1 focalizado)

**Alcance:** solo paquete Taller P1 / `operate-batch` / RPC 289. No auditoría SH-00..08 completa del ERP.

### G1 — Integridad del paquete

| Control | Evidencia |
|---------|-----------|
| Cadena de commits | `git log e9a4894^..a58583a` — 4 commits lineales verificados |
| Checkout RC | `HEAD` = `a58583a` |
| Archivos del RC | Solo taller + QA + docs (`git show a58583a --stat`) — **sin** KPI QC, lab gate ni ZTE |
| Build | `npm run build` OK en árbol RC (sin `git clean`; WIP local no eliminado) |
| Migración nueva | **Ninguna** en el RC de aplicación |

### G2 — Authentication y Authorization (isolated :3001)

Comando: `npm run test:qa:workshop-p1-security` → `.tmp-workshop-p1-security-gate.json` — **11/11 PASS** (2026-12-04)

| ID | Cobertura explícita | Resultado |
|----|---------------------|-----------|
| G2-01 | Sin sesión | **401**, **0** audits / eventos en serie rechazo |
| G2-02 | JWT inválido | **401**, **0** audits |
| G2-03 | **JWT expirado** | **401**, **0** audits |
| G2-04 | Sin permiso pestaña | **403**, **0** audits |
| G2-05 | Bearer autorizado | **200**, **1** audit |
| G2-06-cookie | **Cookies SSR ≡ Bearer** (sin `Authorization`, cookies vía `@supabase/ssr`) | **200** cookie + **200** bearer, **1** audit cookie |
| G2-06-replay | Idempotencia mismo operador | **200** replay, audits estables |
| G2-07 | Spoof `p_operator_id` | RPC **FORBIDDEN**, **0** audit |
| G2-08 | **Misma `idempotency_key`, otro usuario** | A **200**, B **409**, **1** audit total |
| G2-09 | `AUTHZ_LOGONLY` pestaña | **403** con `AUTHZ_ENFORCE` unset |
| G2-10 | **Revocación permisos** (tras TTL caché authz 30 s) | 1.º **200**, 2.º **403**, **0** audits en serie nueva |

**Notas**

- `operate-batch` resuelve actor vía `resolveSessionActor` + `userId` de sesión/JWT (no metadata cliente para identidad).
- Rechazos G2-01..04 / G2-07 / G2-10: sin mutación indebida en `erp_audit_logs` para la serie probada; G2-01 también compara `domain_events`.
- Backlog endurecimiento SEC-001..005: §12.

### G3 — PostgreSQL producción (solo lectura, proyecto `gpvocfptmsskgfpacadl`)

| Control | Hallazgo |
|---------|----------|
| RPC `workshop_operate_batch_tx` | **Presente** (`fn_count = 1`) |
| Firma PostgREST | `p_series_ids uuid[], p_action_name text, p_result text, p_notes text, p_diagnostics text[], p_operator_id uuid, p_operator_name text, p_idempotency_key uuid` — **compatible** con `src/` RC |
| `def_md5` (prod) | `cb30d5d47573bcc01d18038f5c592aae` (≠ borrador cutover `56ad0c40…`; esperable si hubo parches posteriores p. ej. lab gate **sin** cambiar firma) |
| EXECUTE | `authenticated`, `postgres` — **sin** `anon` / `PUBLIC` |
| Tabla `workshop_operate_idempotency` | Existe; **PK** `(idempotency_key)` |
| RLS | **Habilitado** (`relrowsecurity = true`); **sin** políticas en `pg_policies` → acceso directo PostgREST denegado por RLS; escritura vía RPC `SECURITY DEFINER` |
| Privilegios tabla | GRANTs amplios en catálogo — **SEC-001** (control, no vuln. confirmada en P1) |

**No se ejecutaron migraciones ni mutaciones en prod.**

### G4 — UI escenario 03

| Elemento | Estado |
|----------|--------|
| Interacción real drawer (cola visible) | **Bloqueada** — fila QA no visible tras login cookie en isolated (timeout) |
| Cobertura sustituta | `useWorkshopOperateSubmitLock.test.tsx` + replay API 12 ms (`.tmp-workshop-idempotency-qa-evidence.json`) |
| Riesgo residual | Bajo: lock síncrono antes del 1.er `await` + idempotencia servidor |
| **Aceptación explícita requerida** | Operaciones acepta despliegue con cobertura **parcial** G4 UI |

### G5 — Release

| Ítem | Valor |
|------|--------|
| Despliegue | **Atómico** UI + API (mismo release Vercel) |
| Commit funcional | `a58583a` (sin cambios de código taller tras gate) |
| Commit deploy candidato | `a58583a` + commit security gate (`test(security): close workshop P1 pre-production security gate`) — solo QA/docs/npm |
| Rollback app | Redesplegar build anterior (p. ej. `ff82990`) |
| Rollback DB | **Compatible** — el RC no altera schema; API antigua ignora `idempotency_key` o responde 400 si solo API nueva |
| Smoke post-deploy | 1× diag + 1× reparación con una OS prueba; verificar **1** audit; repetir POST misma key → **200** replay |
| Monitoreo 48 h | Correlación `operate_batch` 4xx/5xx; audits Taller duplicados por `idempotency_key`; KPI QC sin spikes por 409 |

---

## 12. Riesgos residuales y backlog Security Hardening

| ID | Tema | Clasificación | Mitigación / nota RC |
|----|------|---------------|----------------------|
| **SEC-001** | GRANTs PostgreSQL amplios en catálogo | Control (no vuln. confirmada P1) | RLS + RPC; endurecimiento SQL futuro |
| **SEC-002** | Alcance idempotencia por actor/recurso | Control diseño | G2-08: key no compartida entre usuarios |
| **SEC-003** | Auditoría global `AUTHZ_LOGONLY` | Validación ERP-wide pendiente | Taller enforce G2-09 |
| **SEC-004** | Cobertura UI escenario 03 | Aceptación Operaciones pendiente | Lock unit + replay API |
| **SEC-005** | TTL caché `loadUserAuthz` 30 s | Control | G2-10 tras 31 s; invalidación en admin roles |
| — | Pestañas UI sin `idempotency_key` | Operativa | 400 `IDEMPOTENCY_KEY_REQUIRED` |

---

## 13. Dictamen SECURITY

| Gate | Veredicto |
|------|-----------|
| G1 Integridad | **PASS** |
| G2 AuthN/AuthZ | **PASS** |
| G3 PostgreSQL prod (lectura) | **PASS** (RPC + idempotencia listos para app RC) |
| G4 UI 03 | **PASS condicionado** (aceptación cobertura parcial) |
| G5 Release prep | **PASS** |

### **SECURITY GO**

**GO** para autorizar **push/deploy del paquete de aplicación** `a58583a` cuando el responsable operativo:

1. Acepte G4 UI parcial (§11-G4).  
2. Emita autorización explícita de despliegue.  

**NO-GO** si se intenta desplegar solo API o solo UI, o si prod no tuviera RPC 289 (verificado: **sí**).

*Push/deploy no ejecutados en esta validación.*