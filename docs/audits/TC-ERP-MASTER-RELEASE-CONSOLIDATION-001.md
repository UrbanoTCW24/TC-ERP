# TC-ERP — Master Release Consolidation 001

**Dictamen:** **`TC_ERP_MASTER_RELEASE_CANDIDATE_NOT_READY`** (evidencia parcial; ver §10)  
**Fecha auditoría:** 2026-12-27 (UTC-6)  
**Rama candidata:** `release/tc-erp-consolidated-v1`  
**Worktree:** `C:\Users\Usuario01\TC-ERP-consolidated-v1`  
**HEAD consolidado:** `59e4a1be` (2026-12-28; ver `CHECKPOINT.md` y `.tmp-gates-summary.txt`)

---

## 1. Inventario worktrees (sin borrar)

| Ruta | Rama / HEAD | Estado local |
|------|-------------|--------------|
| `TC-ERP` | `integrate/dsp-pallet-v1` @ `8aff1ca1` | Staged/untracked (reporting docs, `?? web/`, etc.) |
| `TC-ERP-reporting` | `integrate/reporting-engine-v1` @ `82929853` | Limpio |
| `TC-ERP-SAP` | `release/sap-g985-production-004` @ `db39f6d6` | Muchos `M` + untracked QA |
| `TC-ERP-DSP-PALLET` | `feature/dsp-pallet-001` @ `b68e5d71` | `M` docs/scripts |
| `TC-ERP-px-obs-001` | `feature/px-obs-001` @ `5a7a0105` | `M` + `?? .local/` |
| `TC-ERP-cac-release` | `release/web-recovery-cac-taller` @ `6ed57f76` | `M` |
| `TC-ERP-cac-classify` | `release/04-workshop-qc-integration` @ `152a58fd` | — |
| `TC-ERP-hotfix-workshop-qc` | `hotfix/workshop-qc-current-status` @ `4a106837` | — |
| `TC-ERP-p1-rc-build` | detached `332989c7` | — |
| `TC-ERP-security-hardening` | `security/hardening-master-plan` @ `871bb95d` | — |
| **`TC-ERP-consolidated-v1`** | **`release/tc-erp-consolidated-v1` @ `d41d7a11`** | Post `npm ci` |

**Remotes:** `origin` → jayurbano24/TC-ERP · `urbano` → UrbanoTCW24/TC-ERP

**Tags certificados preservados (no movidos):** `reporting-engine-v1.0.0{,-rc1,-rc2}`, `dsp-pallet-v1.0.0-rc1`, `dsp-pallet-g2-certified`, etc.

---

## 2. Vercel producción (frontend desplegado)

| Campo | Valor |
|-------|--------|
| Proyecto | `synergycores/tc-erp` · alias `tc-erp.vercel.app` |
| Deployment activo (prod) | `dpl_8YEMXfaK1VMtwRaneNKek4Q9BX64` · `tc-mzhn6jcbf-synergycores.vercel.app` |
| Creado | 2026-12-08 ~13:16 CST (~19 días) |
| Rama Vercel (alias) | `hotfix/p0-performance-recovery` |
| **SHA inferido** | **`fb4778e0`** (tip local = `remotes/origin/hotfix/p0-performance-recovery`) |

**Nota:** `vercel inspect --json` no expuso `gitCommitSha`; la trazabilidad commit ↔ deployment es por alias de rama + tip de rama en el repo clonado. Validar en Dashboard Vercel → Deployment → Git commit si se requiere evidencia contractual.

**Brecha vs candidato consolidado:** Vercel **`fb4778e0`** ≪ consolidado **`d41d7a11`** (reporting certificado, DEV local, PX obsoleto, despacho perf, tarimas UI, migraciones 325–336 / 341–342 / 344–346 en repo).

---

## 3. Supabase producción (`gpvocfptmsskgfpacadl`) — esquema vs repo

| Área | En prod `schema_migrations` | En repo consolidado `d41d7a11` | Brecha |
|------|----------------------------|-------------------------------|--------|
| SAP G985 | `290`, `338` (`20261224032912`) | SAP UI/ETL en árbol; migraciones históricas | Alinear nombres versión vs archivos |
| Tarimas G1 | `341`–`343` (timestamps `20261226…`) | `341`, `342` **sí**; verificar `343` en árbol | Confirmar `343_dispatch_pallet_g1_foundation` |
| CENAM | `243`–`346` (timestamps `20261227…` + reaplicación `346`) | `243`, `244`, `344`–`346` en archivos nombrados | Prod registra versiones timestamp, no nombres `243_*` |
| PX obsoleto 325–336 | **No** en listado reciente prod | **Sí** en repo (325–336) | **SQL prod pendiente** para PX-OBS certificado |
| DSP perf 327–332 | Parcial / histórico prod | **Sí** en repo | UI perf en Vercel viejo; RPC pueden faltar en prod |
| Taller 277–279 | Verificar prod aparte | En repo consolidado | QA aislado pendiente PG |

**Restricción respetada:** solo lectura MCP prod en esta auditoría posterior al GO CENAM.

---

## 4. Matriz de módulos

| Módulo | Commit / tag origen certificado | Integrado en `d41d7a11` | QA aislado (esta sesión) | Dependencias / conflictos | Estado producción |
|--------|----------------------------------|-------------------------|--------------------------|---------------------------|-------------------|
| Auth + DEV local | `82929853` (DEV-ENV-001, `scripts/dev.mts`) | **Sí** (FF desde reporting) | Build+Vitest OK; Playwright/login aislado **no ejecutado** (Docker no verificado) | `.env.development.local.example`; flags dev | Vercel: auth legacy en `fb4778e0` |
| SAP G985 v1 | `release/sap-g985-production-004` `db39f6d6` (+ prod `290`/`338`) | **Parcial** (código compartido en mainline; worktree SAP con drift local) | No re-cert SAP en consolidado | Storage hardening 338 en prod | **Backend prod OK**; UI = Vercel viejo |
| Tarimas G1 | `cbb0eeb1` `dsp-pallet-v1.0.0-rc1` | **Sí** (merge + conflicto `requireApiUser` resuelto) | Vitest pallet OK | Migraciones 341–342 en repo; prod ya tiene 341–343 | **DB prod OK**; **UI Vercel sin tarimas** |
| Reporting v1.0.0 | **`82929853`** / tag `reporting-engine-v1.0.0` | **Sí** (FF) | Vitest reporting OK; cert 9/9 prod previo | CENAM SQL **en prod**; flag `USE_CENTRAL_REPORTING` off en Vercel | **Backend PASS 9/9**; **frontend sin deploy** |
| PX obsoleto | `5a7a0105` / cert docs en `82929853` | **Sí** (código + 325–336) | Scripts `px-obs-001-*` no corridos hoy | **Migraciones 325–336 no en prod** | Funcionalidad **no productiva** |
| Taller | `fb4778e0` base + `279_*` en consolidado | **Parcial** | Vitest workshop OK | 277–279 vs prod | Vercel ≈ `fb4778e0` taller smoke |
| Bodega | Mainline + PX obs UI | **Parcial** | Vitest bodega parcial | PX obs SQL | Prod sin 325+ |
| Despacho | `cbb0eeb1` tarimas + `327–332` perf en reporting | **Sí** | Histórico mapper tests OK | Perf RPC vs prod | Tarimas DB sí; UI/perf según deploy |
| Rendimiento (DSP-PERF-001) | En `82929853` | **Sí** | `dsp-perf-001-*` no ejecutado | Mig. 327–332 | Prod / Vercel desalineados |

---

## 5. Conflictos identificados

| Tipo | Detalle |
|------|---------|
| **Git** | Merge `cbb0eeb1` → conflicto único `requireApiUser.ts` (resuelto, conservando Bearer+cookie HEAD). |
| **Migraciones** | Colisión histórica G985/Tarimas vs reporting (resuelta en RC2 renumber 344–346). Prod CENAM usa filas timestamp + `346_reapply`. |
| **Numeración repo vs prod** | Archivos `243_*.sql` aplicados en prod con versiones `20261227232926` etc. |
| **PX-OBS** | Repo ahead de prod DB (325–336). |
| **Vercel vs DB** | DB incluye tarimas + CENAM; Vercel en `fb4778e0` sin UI reporting central ni tarimas. |
| **Env** | `USE_CENTRAL_REPORTING`, tarimas flags, DEV bypass — distintos entre prod local y Vercel. |
| **Worktrees sucios** | SAP, DSP-PALLET, px-obs con cambios locales (preservados, no mergeados ad hoc). |

---

## 6. Integración realizada (local, sin push)

1. Worktree `TC-ERP-consolidated-v1` desde **`fb4778e0`** (base Vercel).
2. Fast-forward a **`82929853`** (`integrate/reporting-engine-v1`).
3. Merge **`cbb0eeb1`** (tarimas RC1) → commit **`d41d7a11`**.

**No integrado en esta pasada:** tips sucios de `TC-ERP-SAP` `db39f6d6`, `integrate/dsp-pallet-v1` `8aff1ca1` (docs only delta vs reporting), worktrees CAC/taller/security.

---

## 7. QA ejecutado (consolidado — actualizado 2026-12-28)

| Check | Resultado |
|-------|-----------|
| `npm ci` | OK (sesión previa) |
| `npm run build` | **PASS** (Next 16; `.tmp-build-last.txt`) |
| `npm run test:unit` | **779/779 PASS** (`.tmp-vitest-last.txt`) |
| `npx tsc --noEmit` | **PASS** — commit `5335bf79` |
| Stack aislado 54331/54332 | **UP** (`tc-erp-isolated-verify`; sin reset en esta recuperación) |
| `test:qa:px-obs-001:cert` | **PASS** (`artifacts/px-obs-001-cert.json`) |
| `test:qa:reporting-certify` aislado | **PASS 9/9** — `REPORTING_ENGINE_QA_PASS_9_OF_9` (`artifacts/reporting-cert/2026-12-28-02-03-45/`) |
| Regresión funcional integral (matriz ~20) | **Pendiente** |
| Tag `tc-erp-consolidated-v1.0.0-rc1` | **No aplicado** (dictamen aún NOT_READY) |

---

## 8. Respaldo (procedimiento)

Desviación documentada en [REPORTING-ENGINE-PRODUCTION-FINAL-CLOSE.md](../modules/reporting/REPORTING-ENGINE-PRODUCTION-FINAL-CLOSE.md): sin timestamp de backup pre-GO CENAM. **No** afirmar verificación previa al despliegue sin evidencia Dashboard.

---

## 9. Checklist publicación Vercel (pendiente)

- [ ] Merge `release/tc-erp-consolidated-v1` vía proceso interno (no hecho aquí).
- [ ] Flags: `USE_CENTRAL_REPORTING`, tarimas, DSP perf.
- [ ] Variables Supabase prod en Vercel (sin secretos en repo).
- [ ] Smoke post-deploy: login, tarimas, reportes export, SAP import read-only.
- [ ] Confirmar SHA deployment = commit candidato.

---

## 10. Dictamen

| Criterio | Estado |
|----------|--------|
| Inventario + matriz + worktree/rama | **OK** |
| Build + Vitest unitarios | **OK** |
| QA aislado funcional completo (§9 pedido) | **INCOMPLETO** |
| Alineación prod DB ↔ migraciones repo | **PARCIAL** (CENAM+tarimas+SAP sí; PX-OBS no) |
| Vercel = candidato | **NO** (`fb4778e0` vs `d41d7a11`) |

**No se emite `TC_ERP_MASTER_RELEASE_CANDIDATE_READY`** hasta: (1) QA aislado Docker (login, regresión módulos, reporting cert); (2) resolver brecha PX-OBS prod vs repo o excluir explícitamente del alcance RC; (3) commit/tag opcional `tc-erp-consolidated-v1.0.0-rc1` tras cierre QA.

**Próximo comando sugerido (Antonio, máquina local):**

```powershell
cd C:\Users\Usuario01\TC-ERP-consolidated-v1
npm run dev:isolated   # Docker requerido
npm run test:unit
npm run test:qa:reporting-certify   # sin REPORTING_CERT_PROD
```