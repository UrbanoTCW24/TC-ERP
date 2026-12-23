# TC-ERP — RELEASE 04 — Workshop/QC Stabilization Gate

**Fecha:** 2026-12-06 (GT)  
**Rama integración (QA):** `release/04-workshop-qc-integration`  
**Commit candidato:** `09de19332a19a44f6637e358507f3ed1167f3ba7` (cherry-pick de `4a10683744e69716de2ab943d17f26887a1c8f11`)  
**Base:** `main` @ `213672b` (post AUTH/CAC/CRON doc)  
**Producción actual:** `dpl_G5XjmwwbD7byNbS1YfXf32Bo8cWd` — **no incluye** este commit

**Dictamen preliminar:** **NO-GO producción** — integración y regresión parcial OK; faltan preview validado por operador, smoke prod post-hotfix y monitoreo posterior.

---

## FASE 2 — Auditoría hotfix `4a10683`

### Diff respecto a `main` (solo hotfix, 5 archivos)

| Archivo | Cambio |
|---|---|
| `src/modules/workshop/shared/workshopTabStatus.ts` | `workshopQueueRowCurrentStatusFromApi` — no inferir `current_status` desde `etapa` |
| `src/app/(erp)/produccion/taller/page.tsx` | Mapeo cola usa helper API |
| `src/modules/workshop/shared/workshopQueueColumnFilters.ts` | Alineación filtros |
| `src/modules/workshop/shared/workshopQcCurrentStatus.p0.test.ts` | **11** tests P0 (G3 guard QC) |
| `docs/changes/CHG-P0-WORKSHOP-QC-CURRENT-STATUS.md` | Registro cambio |

- **Conflictos cherry-pick:** ninguno (`git cherry-pick 4a10683` → exit 0).
- **Dependencias:** solo módulo workshop UI/shared; **sin** SQL, **sin** cambios RLS/RBAC en servidor.
- **Idempotencia P1:** sin modificar `workshopIdempotency.ts` ni RPC 289; tests existentes no regresaron.

### Propagación `current_status`

Flujo certificado en unit tests: fila API `in_validation` → adaptación conserva `current_status` → `selectionMatchesWorkshopTab('qc', …)` no bloquea confirmación indebida.

---

## FASE 3 — Certificación ejecutada (rama `09de193`)

| Suite | Resultado |
|---|---|
| `workshopQcCurrentStatus.p0.test.ts` | **11/11 PASS** |
| `workshopIdempotency.test.ts` | **3/3 PASS** |
| `workshopOperateRpcErrors.test.ts` | **4/4 PASS** |
| `workshopAuditHumanDisplay.test.ts` | **1/1 PASS** |
| `authG5Certification.test.ts` | **6/6 PASS** |
| `npm run build` | **PASS** |

### Escenarios funcionales (mapeo)

| Escenario solicitado | Cobertura en esta ventana |
|---|---|
| Reparación → Validación QC / estado actual / aprobación QC | P0 tests `[1]`–`[6]` + guard `selectionMatchesWorkshopTab` |
| Rechazo QC / retorno reparación | P0 tests rechazo + `resolveWorkshopNextStatus` |
| Doble clic / concurrente 2 pestañas | **No re-ejecutado** Playwright; idempotencia unit **PASS** |
| Reintento idempotente / HTTP 409 legítimo | RPC tests previos en repo; **no** corrida PG integral aquí |
| Auditoría movimientos / KPI técnicos-inspectores | **Pendiente** smoke aislado/prod post-deploy |
| Bonificaciones duplicadas | **Pendiente** KPI post-deploy |

### Regresión CAC / PX / AUTH / CRON

| Área | Esta ventana |
|---|---|
| AUTH | G5 unit **PASS** |
| CRON | Cierre operativo documentado; **sin** cambio código |
| CAC / PX | **No** re-run `qa:rc1:*` aislado; sin cambios en diff hotfix |

**TypeScript diferencial:** diff toca solo workshop + docs; build Next **PASS** (= compilación app completa).

---

## FASE 4 — Monitoreo T1 (P1 solamente)

| Métrica | T0–T1 (`2026-12-05T03:34Z`–`2026-12-07T03:34Z`) |
|---|---|
| Auditorías `erp_audit_logs` Taller | **1033** |
| `outbox_event PENDING` | **0** |

**No** atribuir esta ventana al hotfix QC (no desplegado en prod).

---

## FASE 5 — Release Candidate

| Ítem | Valor |
|---|---|
| **Preview** | Push rama `release/04-workshop-qc-integration` → Vercel Preview (no merge `main`) |
| **Rollback web** | Mantener promote `dpl_G5XjmwwbD7byNbS1YfXf32Bo8cWd` |
| **Rollback BD** | N/A (sin migraciones) |
| **GO / NO-GO** | **NO-GO** prod hasta checklist §2 del informe SSOT en **8/8** |

---

## Próximos pasos (requieren aprobación explícita)

1. Validar Preview URL (flujo QC manual + `test:qa:workshop-idempotency` contra stack aislado si aplica).
2. Aprobar promote producción → nuevo deployment desde `09de193` (o merge PR).
3. Ventana monitoreo **post-hotfix** (≥24h): workshop HTTP errors, KPI, auditorías duplicadas.
4. Cerrar Taller/QC → **CLOSED** y marcar **STABLE BASELINE 1.0**.