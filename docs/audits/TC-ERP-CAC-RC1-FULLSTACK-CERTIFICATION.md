# TC-ERP — RC1 Full-Stack Certification Gate

**Fecha:** 2026-12-05  
**RC1 funcional:** `ee2a292`  
**Gate / certificación:** `34b3456` + trabajo reproducible CAC aislado (sin push)  
**Worktree:** `C:\Users\Usuario01\TC-ERP-cac-classify`  
**Dictamen:** **CERTIFIED** (stack `tc-erp-isolated-cac`, Next `:3002`)

---

## G0 — Infraestructura

| Check | Resultado |
|-------|-----------|
| Disco C: | ~14.6 GB libres (apretado; stacks secuenciales) |
| Docker / Supabase | PASS — CAC `54431`/`54432`; verify Hardening `54331`/`54332` **sin reset** |
| Puertos CAC | `3002`, `54431–54434` libres antes del reset |
| Next RC1 | `npm run dev:cac-isolated` → `127.0.0.1:3002`, perfil `isolated-cac-qa` |
| Prod / push / deploy | No utilizado |

---

## G1 — Migraciones

| Ítem | Estado |
|------|--------|
| Colisión **311** | Resuelta: CAC → **`312_cac_classify_structured_total_rejection.sql`** |
| Hardening 308–311 | **Ausentes** en rama CAC / stack CAC |
| Registro central | `docs/audits/TC-ERP-MIGRATION-VERSION-REGISTRY.md` |
| Ledger CAC (`db reset`) | `312` / `cac_classify_structured_total_rejection` |
| SHA-256 SQL (312) | `04cf61d2e583079b5251a7b95d47b2848353abc100932c2b7b1b85937a67f3fd` |
| OOB verify stack | Documentado en `TC-ERP-CAC-OOB-HARDENING-STACK.md` (sin revertir) |

---

## G2 — Stack CAC aislado

| Componente | Valor |
|------------|--------|
| `project_id` | `tc-erp-isolated-cac` |
| API | `http://127.0.0.1:54431` |
| PostgreSQL | `127.0.0.1:54432` |
| Scripts | `supabase:cac-isolated:reset`, `dev:cac-isolated`, guards `assert-isolated-cac-supabase-target.ps1` |
| Workdir | `.supabase-isolated-cac-work` |

---

## Matriz final RC1

| Área | PASS/FAIL | Evidencia |
|------|-----------|-----------|
| Migraciones reproducibles | **PASS** | Reset log aplica `312`; sin skip |
| **SQL** | **PASS** | `npm run qa:rc1:sql` |
| **RPC** | **PASS** | Audit + `rejected_all`; `emit_cac_events` existe |
| **API real RC1** | **PASS** | `incident-next-classify-api.mts` vs `:3002`; idempotencia eventos |
| **Full-Stack** | **PASS** | `test:classify:fullstack:cac` + shared-serial 22/22 (config classify) |
| **Playwright** | **PASS** | `npm run qa:rc1:playwright` → `.tmp-rc1-cac-backoffice-playwright.json` |
| **Security** | **PASS** | anon sin EXECUTE; 403 sin rol recepción |
| **Compatibilidad** | **PASS** | `rc1-http-contract-gate.mts` 11/11 |
| Mutaciones indebidas (rechazo total) | **0** | SQL cert + gate |
| Eventos duplicados (rechazo total) | **0** | SQL cert |
| **Typecheck diferencial** | **0 nuevos** en `src/` RC1 (deuda global + scripts `.ts` imports preexistentes) |
| **Build** | **PASS** | `npm run build` (`.next-isolated-cac`) |

---

## G4 — Contaminación HTTP auth (causa raíz 5 FAIL previos)

Los 5 FAIL de `classifyEquipmentHttpAuth` en el stack **verify** compartido se debían a **snapshot global** (~50 OS taller), no a regresión RPC. Con snapshots acotados (`snapshotClassifyFixture`, `countServiceOrdersOutsideClassifyFixture`) en stack CAC: **7/7 PASS**.

---

## G6 — Playwright Backoffice

| # | Escenario | Resultado |
|---|-----------|-----------|
| 1 | Login `receptor_cac` + `/produccion/backoffice` | PASS |
| 2 | Clasificación completa (Next API) | PASS |
| 3 | Rechazo total (`rejectedAll`) | PASS |
| 4 | Duplicado en lote | PASS (RPC único PostgREST; el runner Next trocea unidades) |
| 5 | Conflicto identidad | PASS |
| 6 | OS activa / reintento | PASS |
| 7 | Parcial | PASS |
| 8 | Ref. soporte + código (contrato toast) | PASS |
| 9 | Sin éxito en rechazo total | PASS |
| 10 | 403 sin rol recepción | PASS |

**Pendiente commit 2:** `completeCurrentGuides` / guía **CLASIFICADO** anticipado — documentado, no corregido en RC1.

---

## Comandos de reproducción

```powershell
cd C:\Users\Usuario01\TC-ERP-cac-classify
npm run supabase:cac-isolated:reset
# terminal A
npm run dev:cac-isolated
# terminal B (tras status JSON)
npm run qa:rc1:sql
npm run qa:rc1:http
npm run test:classify:fullstack:cac
npm run qa:rc1:playwright
npx tsx scripts/qa/incident-next-classify-api.mts
npx tsx scripts/qa/classify-error-presentation-isolated.mts
```