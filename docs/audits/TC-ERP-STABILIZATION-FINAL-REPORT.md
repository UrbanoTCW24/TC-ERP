# TC-ERP — Stabilization & Release Report (SSOT)

**Objetivo de línea base:** **STABLE BASELINE 1.0** (interna) — CAC + AUTH + CRON cerrados; Taller/QC en **RELEASE 04** (hotfix QC integrado en rama, sin promote prod).

**Producción Supabase:** `gpvocfptmsskgfpacadl`  
**Web canónica:** `tc-erp` → [tc-erp.vercel.app](https://tc-erp.vercel.app)  
**`main` productivo (web):** `213672b` (docs) · código app AUTH @ `ce557962b1b2546c7ea0bd8a27bc23876ae25520` en historial de release 02  
**Deployment producción activo:** `dpl_G5XjmwwbD7byNbS1YfXf32Bo8cWd` (`tc-i92x1d76q`) — **sin** hotfix QC `4a10683`

**Fuera de alcance:** D1, RC2, D2, Security Hardening, rotación `CRON_SECRET`, DDL nuevo en prod.

---

## 1. Estado vigente por incidente (única tabla autoritativa)

| ID | Estado | Evidencia resumida |
|---|---|---|
| **INC-CAC-01** | **CLOSED** | `316`/`317` en prod; web RC1+G3.5 @ merge `36f45c6` / `30de60f`; ledger OS 6 dígitos OK |
| **INC-AUTH-01** | **CLOSED** | `ce55796`; G5 **9/9**; build PASS; prod alias AUTH deployment |
| **INC-CRON-01** | **CLOSED** | Crons **off** Dashboard: `tc-erp-wfgw`, `tc-erp-rnqo`, `tc-erp-pxww`; **`tc-erp`** 6 crons; `outbox_event PENDING = 0`; 401 `/api/internal/*` **0** (30m post-cierre GT 2026-12-06) |
| **Taller/QC P1 + hotfix** | **PARTIAL** | Ventana T0–T1 idempotencia P1: **1033** auditorías Taller; hotfix `4a10683` **no** en prod; RC integración `release/04-workshop-qc-integration` @ `09de193` (QA only) |

**Dictamen global:** **CERTIFIED WITH GAPS** → objetivo **STABLE** tras RELEASE 04 promote aprobado.

---

## 2. Release Gate final (STABLE BASELINE 1.0)

| # | Criterio | Estado |
|---|---|---|
| 1 | Informe sin contradicciones ni estados vigentes duplicados | **PASS** (este documento SSOT) |
| 2 | Commit documental CRON-01 consolidado en `main` | **PASS** (sesión RELEASE 04) |
| 3 | Hotfix `4a10683` integrado y certificado (rama QA) | **PASS** cherry-pick `09de193`; prod **NO** |
| 4 | Regresión integral aprobada | **PARTIAL** — unit/build workshop+AUTH PASS; gates aislados CAC/PX/Playwright no re-ejecutados en esta ventana |
| 5 | Deployment productivo desde commit limpio | **PENDING** — NO-GO deploy hasta aprobación |
| 6 | Smoke productivo Taller/QC post-hotfix | **PENDING** |
| 7 | Monitoreo posterior al hotfix | **PENDING** |
| 8 | Baseline estable documentado | **PASS** ([RELEASE-04 gate](./TC-ERP-RELEASE-04-WORKSHOP-QC-GATE.md)) |

---

## 3. RELEASE 03 — CRON-01 (cierre documental)

| Proyecto | Crons en manifest deploy | Scheduler Dashboard | Tráfico legítimo |
|---|---|---|---|
| `tc-erp` | 6 paths | **On** | **Sí** (canónico) |
| `tc-erp-wfgw` | 6 paths (informativo) | **Off** | No |
| `tc-erp-rnqo` | 6 paths (informativo) | **Off** (2026-12-06 GT) | No |
| `tc-erp-pxww` | 6 paths (informativo) | **Off** (2026-12-06 GT) | No |

| Métrica prod (lectura) | Valor |
|---|---|
| `outbox_event` `PENDING` | **0** |
| `401` en `/api/internal/*` (30m post-cierre clones) | **0** |

*Nota:* desactivar Cron Jobs en Dashboard no borra entradas del `vercel.json` del artefacto; evita ejecución.

---

## 4. Taller/QC — ventanas de evidencia (separadas)

| Ventana | Propósito | ¿Prueba hotfix `4a10683`? | Evidencia |
|---|---|---|---|
| **T0–T1** (`2026-12-05T03:34Z` → `2026-12-07T03:34Z`) | Monitoreo idempotencia **P1** pre-hotfix | **No** | **1033** `erp_audit_logs` Taller; outbox `PENDING = 0` |
| **Post-promote hotfix** (futuro) | Certificar QC UI + KPI + smoke prod | **Sí** | Pendiente RELEASE 04 FASE 5 |

**Estado Taller/QC:** **PARTIAL** hasta promote `09de193` (o descendiente) y monitoreo post-deploy.

---

## 5. Rollback (sin violar `316`/`317`)

| Alcance | Acción |
|---|---|
| Solo hotfix QC | Promote deployment pre-RELEASE-04 (`dpl_G5XjmwwbD7byNbS1YfXf32Bo8cWd`) |
| AUTH | `dpl_5hFU1om3BS8XemvvQU6r5ZmdQq98` |
| Completo pre-estabilización | `dpl_9emmWFiHta84avXVok8f2rM8fKPe` |
| BD OS label | **No** revertir LPAD 5 dígitos |
| CRON clones | **No** reactivar crons como rollback ordinario |

---

## 6. Historial cronológico (no usar como estado vigente)

| Fecha (GT) | Hito |
|---|---|
| 2026-12-03 | Bloqueo numeración OS CAC (`TC-99999` ceiling) |
| 2026-12-05 | Hotfix QC `4a10683` commit local; prod sin promote |
| 2026-12-06 | RELEASE 01 CAC → `36f45c6` / `dpl_5hFU1om3BS8XemvvQU6r5ZmdQq98` |
| 2026-12-06 | RELEASE 02 AUTH → `ce55796` / `dpl_G5XjmwwbD7byNbS1YfXf32Bo8cWd` |
| 2026-12-06 | RELEASE 03 CRON clones off (`wfgw`, `rnqo`, `pxww`) → **CLOSED** |
| 2026-12-06 | RELEASE 04 doc + rama `release/04-workshop-qc-integration` @ `09de193` (QA) |

Detalle extendido releases 01–02: certificaciones G3.5/G5 en commits `30de60f`, `ce55796` y worktree aislado (archivado en git history / `INC-CAC-01-ROOT-CAUSE.md`, `INC-AUTH-01-ROOT-CAUSE.md`).

---

*Actualizado: RELEASE 04 FASE 1 — consolidación documental CRON-01. Evidencia operativa reportada por agente; verificación independiente pendiente donde se indica.*