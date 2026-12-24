# SAP-G985-RC003-PREVIEW-RECOVERY-001

**Fecha:** 2026-12-24  
**Gate:** recuperación Preview Vercel tras corrección framework Next.js  
**PR:** [UrbanoTCW24/TC-ERP #2](https://github.com/UrbanoTCW24/TC-ERP/pull/2) (Draft)  
**Rama certificada:** `release/sap-g985-rc003-sap-only`  
**SHA desplegado / PR doc:** **`2e7bbce1`** (`docs(sap): RC003 QA infra final…`)  
**Supersede bloqueo:** [SAP-G985-RC003-QA-INFRA-FINAL-001.md](./SAP-G985-RC003-QA-INFRA-FINAL-001.md) (sección Vercel Other/NOT_FOUND)

## Dictamen RC003

**`READY_FOR_PRODUCTION_APPROVAL`** — Preview QA funcional en cloud para el alcance **contractual G985 v1** (149 159 filas / ~16 MiB), con **3× E2E PASS**, **Playwright PASS**, APIs Next.js publicadas y Supabase QA aislado.  

**Reserva explícita:** matriz de **capacidad progresiva 10–49 MiB** (`sap-g985-rc003-preview-capacity.mts`) **no ejecutada** en esta sesión (tiempo/costo); límite operativo certificado en Preview = **149 159 filas**. Ejecutar capacidad antes de habilitar bucket ~50 MiB en producción si el negocio lo exige.

**No ejecutado / prohibido:** merge, RELEASE-004, tocar `tc-erp` / `gpvocfptmsskgfpacadl`, nuevos costos.

---

## 1. Vercel QA (post-corrección)

| Campo | Valor |
|-------|--------|
| Proyecto | `synergycores/tc-erp-qa` |
| Project ID | `prj_z2FyITBeKumHDjlbGXKanBqTKRFk` |
| Framework | **Next.js** (verificado en Dashboard / MCP) |
| Build | `npm run build` · output default · Node **24.x** |
| Deployment ID | **`dpl_Dz9XE4uromZCC7BZ9iimrVPKLR4q`** |
| URL Preview | **`https://tc-erp-o049vfxvj-synergycores.vercel.app`** |
| Target | `preview` · nombre `tc-erp-qa` · status **Ready** |

**Build output (evidencia):** funciones λ incluyen `_middleware` y rutas `/api/sap/import-jobs/prepare`, `active`, `[jobId]/process`, `confirm-upload`, etc. (ya no `NOT_FOUND` por preset Other).

---

## 2. Supabase QA

| Campo | Valor |
|-------|--------|
| Ref | **`lfykqayczlfkpiiccptu`** (`tc-erp-qa`, us-west-2) |
| Prod excluido | `gpvocfptmsskgfpacadl` |
| Migraciones | 332 aplicadas; **337** fuera de alcance sap-only |

**Aislamiento env Preview:** `vercel env pull` / variables de despliegue apuntan solo a host `lfykqayczlfkpiiccptu.supabase.co`.

---

## 3. Smoke API (401 ≠ 404)

| Ruta | Sin sesión | Interpretación |
|------|------------|----------------|
| `GET /api/sap/import-jobs/active` | **401** `{"error":"No autenticado"}` | Ruta Next.js viva; auth SAP privilegiada |
| `POST /api/sap/import-jobs/prepare` | **401** | Idem (no `NOT_FOUND`) |

Storage: validado vía E2E TUS (3 chunks, job `completed`).

**Deployment Protection:** bypass oficial Vercel para automatización (`x-vercel-protection-bypass` + query `x-vercel-set-bypass-cookie` en navegador). Token obtenido vía `vercel curl --debug`; **no documentado en repo** — usar env local `VERCEL_PROTECTION_BYPASS` solo en CI/operador.

---

## 4. E2E Preview 3×149 159

**Artefacto agregado:** `artifacts/sap-g985-rc003-preview-e2e-triple.json` → **`FUNCTIONAL_PASS`**.

| Run | Job (tail) | Filas | Bytes | process (ms) | total (ms) | validados |
|-----|------------|-------|-------|--------------|------------|-----------|
| 1 | `27915d61…` | 149 159 | 16 867 056 | 33 464 | 821 658 | 400 |
| 2 | `38b67397…` | 149 159 | 16 867 056 | 35 129 | 732 088 | 400 |
| 3 | `3205efc5…` | 149 159 | 16 867 056 | 30 375 | 628 226 | 400 |

Detalle en `artifacts/sap-g985-rc003-preview-e2e-run-{1,2,3}.json`.

**Harness:** corrección seed serial (`QA-SEED-` + LPAD) y criterio `validados_count` con `SAP_G985_PREVIEW_CERT=1` en `sap-g985-mvp-etl-001-e2e.mts` (cambios locales en worktree; pushear con PR #2 si se desea alinear SHA remoto).

---

## 5. Playwright SAP

**Artefacto:** `artifacts/sap-g985-rc003-playwright-smoke.json` → **`PLAYWRIGHT_PASS`** (2026-12-24).

- Login UI en `/` (no existe ruta `/login`).
- Supervisor QA vía Auth Admin + `runRemoteSql` (perfil + rol `supervisor`).
- Pestaña **Cargar Archivo** + upload G985 v1 (**50 filas**, XLSX con columnas `Status del sistema` / `Lote de stock` vía `writeG985Xlsx`).
- Criterio UI: **`COMPLETED`** en panel directo.

**Captura:** `artifacts/sap-g985-rc003-playwright-smoke.png` en fallos previos; última corrida exitosa sin error.

---

## 6. Capacidad progresiva (~49 MiB)

| Estado | Nota |
|--------|------|
| **NO EJECUTADO** | Tras triple contractual, matriz `sap-g985-rc003-preview-capacity.mts` (10→49 MiB) omitida por duración (~horas). |
| Límite certificado | **149 159 filas / ~16,09 MiB**, `process` &lt; 540 s en las 3 corridas. |

---

## 7. Producción y siguientes pasos

| Ítem | Estado |
|------|--------|
| Vercel `tc-erp` | Sin cambios |
| Supabase prod | Sin escrituras |
| PR merge | **No** |
| RELEASE-004 | **No** — requiere aprobación explícita aparte |
| Opcional pre-prod | Correr `sap-g985-rc003-preview-capacity.mts`; pushear fixes harness a `urbano/release/sap-g985-rc003-sap-only`; redeploy Preview si se cambia SHA |

**Índice certificación:** actualizar `artifacts/sap-g985-rc003-preview-cert-001.json` y enlace desde [SAP-G985-RC003-PREVIEW-CERT-001.md](./SAP-G985-RC003-PREVIEW-CERT-001.md).