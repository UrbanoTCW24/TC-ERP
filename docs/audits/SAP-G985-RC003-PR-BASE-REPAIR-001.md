# SAP-G985-RC003-PR-BASE-REPAIR-001

**Fecha:** 2026-12-23  
**Repositorio:** [UrbanoTCW24/TC-ERP](https://github.com/UrbanoTCW24/TC-ERP)

## Dictamen

**PR_CLEAN_PASS** — El contenido SAP era correcto; el diff inflado era por **base `main` obsoleta** en el fork. Tras `gh repo sync` con `jayurbano24/TC-ERP`, la comparación contra `main` es **8 commits / 67 archivos**.

## Causa raíz (387 commits)

| Ref | SHA | Notas |
|-----|-----|--------|
| `urbano/main` (antes) | `5302ba3e` | Primer commit del fork; **sin** alinear con upstream |
| `origin/main` / upstream | `99428a3` | `main` productivo GitHub jayurbano24 |
| `release/sap-g985-rc003-clean` | `6c0271d8` | Construida sobre **upstream** (`cherry-pick` × 5 + UNBLOCK) |

`git rev-list --count urbano/main..HEAD` = **387** (toda la historia upstream no contenida en el `main` viejo del fork).  
`git rev-list --count origin/main..HEAD` = **8** (solo SAP).

El PR #1 comparaba contra `UrbanoTCW24:main` @ `5302ba3e`, no contra `99428a3`. No fue fallo del cherry-pick ni de caches en la rama (no hay `.npm-cache` en el diff vs `origin/main`).

## Reparación ejecutada

1. **`gh repo sync UrbanoTCW24/TC-ERP --source jayurbano24/TC-ERP --branch main`** → `urbano/main` = `99428a3`.
2. Verificación API: `compare main...release/sap-g985-rc003-clean` → **8 commits, 67 files**.
3. Rama alias **`release/sap-g985-rc003-sap-only`** @ mismo SHA `6c0271d8` (push a `urbano`).
4. **PR Draft #2** (reemplazo de alcance): https://github.com/UrbanoTCW24/TC-ERP/pull/2  
5. **PR #1** permanece Draft; diff en GitHub debería reflejar 8 commits tras sync (validar en UI).

## Base Git correcta

- **Base:** `main` = `99428a3ee2e9018f0f080faf7478fe2923417bbf` (jayurbano24 / fork sincronizado).
- **Head candidato:** `6c0271d8` (`release/sap-g985-rc003-sap-only`).

### 8 commits (orden)

1. `7fe4f82` G1-REWORK-001  
2. `c8818b1` MVP-ETL-001  
3. `bb2d056` MVP-HARDENING-002 (+ `337`, `338`)  
4. `38bcabc` RC-003 audit  
5. `59d3785` RC-003 JSON push note  
6. `42c088f` UNBLOCK-001  
7. `cc8d211` JSON SHA  
8. `6c0271d` UrbanoTCW24 push URL  

## Certificación local (rama sap-only)

| Gate | Resultado |
|------|-----------|
| Diff vs `origin/main` | 67 archivos, +5910 / −97 líneas; solo SAP + QA scripts + docs/artifacts certificación |
| Migraciones | `337_sap_g985_publish_snapshot_no_stg_id.sql`, `338_sap_imports_storage_hardening.sql` presentes |
| Vitest `src/lib/sap/` | **63/63 PASS** |
| `npm run build:isolated` | **PASS** |

## Preview (Fase 4)

- **No modificar** proyecto Vercel `tc-erp` producción sin autorización.
- Requisitos Supabase QA: [SAP-G985-SUPABASE-QA-PREVIEW-REQ.md](./SAP-G985-SUPABASE-QA-PREVIEW-REQ.md).
- Conectar Preview a **`UrbanoTCW24/TC-ERP`** rama **`release/sap-g985-rc003-sap-only`** o PR **#2**.

## Pendiente

- Cerrar o redirigir PR #1 en favor de #2 en la UI.
- E2E ~150k en Vercel Preview + Supabase no-prod.
- **PRODUCTION-RELEASE-004** antes de G985 real en prod.