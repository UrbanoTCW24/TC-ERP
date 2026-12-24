# SAP-G985-RC003-PREVIEW-CERT-001

**Fecha:** 2026-12-23  
**Gate:** certificación Vercel Preview (candidato RC-003)  
**Repositorio:** [UrbanoTCW24/TC-ERP](https://github.com/UrbanoTCW24/TC-ERP)  
**PR:** [Draft #2](https://github.com/UrbanoTCW24/TC-ERP/pull/2)  
**Rama:** `release/sap-g985-rc003-sap-only` @ `32e410dac7aaf54768b8effba61b3651ca80d3d6`  
**Base aprobada:** PR_CLEAN_PASS ([RC003-PR-BASE-REPAIR-001](./SAP-G985-RC003-PR-BASE-REPAIR-001.md))

## Dictamen

**Actualización RC003-FINAL-CLOSE (2026-12-24):** **`READY_FOR_PRODUCTION_APPROVAL`** — ver [SAP-G985-RC003-FINAL-CLOSE.md](./SAP-G985-RC003-FINAL-CLOSE.md) y plan [SAP-G985-PRODUCTION-RELEASE-004.md](./SAP-G985-PRODUCTION-RELEASE-004.md). El texto histórico **`PREVIEW_BLOCKED`** abajo aplica solo antes de RECOVERY-001.

**`PREVIEW_BLOCKED`** _(histórico)_ — No se puede emitir **`READY_FOR_PRODUCTION_APPROVAL`**.

**Actualización INFRA-UNBLOCK (2026-12-23):** ver [SAP-G985-RC003-QA-INFRA-UNBLOCK-001.md](./SAP-G985-RC003-QA-INFRA-UNBLOCK-001.md) — scripts Preview listos; Supabase **USD 10/mes** pendiente aprobación; Vercel `prj_z2FyITBeKumHDjlbGXKanBqTKRFk`.

Preview Cloud no está cerrado contractualmente: falta **Supabase TC-ERP QA** aislado, **variables Preview**, conexión **Git → PR #2**, y las corridas **3×149 159** + Playwright SAP en URL Preview auditada. Lo ya certificado en **Docker aislado** (MVP-ETL-001, Perfil A/B, G1, hardening) **no se repite** aquí salvo revalidación post-deploy.

El proyecto Vercel **`tc-erp-qa`** fue creado y recibió un deploy CLI de humo (**sin env**); eso **no** sustituye Preview + QA DB.

**Producción intacta:** no se modificó el proyecto Vercel **`tc-erp`** ni se escribió en Supabase **`gpvocfptmsskgfpacadl`**.

---

## 1. PR #2 y Vitest 65 vs 63

| Verificación | Resultado |
|--------------|-----------|
| Estado PR #2 | OPEN, Draft |
| Base / head | `main` → `release/sap-g985-rc003-sap-only` |
| Head SHA | `32e410da` (API GitHub 2026-12-23) |
| Commits en PR | **9** (título PR dice “8”; incluye doc PR-BASE-REPAIR) |
| Archivos | **68**, +5976 / −97 |
| Alcance | Solo SAP G985 RC-003 + scripts QA/docs certificación |

### Justificación 65/63

| Rama / contexto | Tests `src/lib/sap/` | Archivos |
|-----------------|----------------------|----------|
| Histórica `feature/sap-g985-import-001` (workspace `TC-ERP` con PX-OBS) | **65** | 17 — incluye `parseSapObsoletoCatalogFile.test.ts` (**2 tests**) |
| Candidato PR #2 `release/sap-g985-rc003-sap-only` | **63** | 16 — **sin** módulo catálogo obsoleto PX-OBS |

**Conclusión:** no hay regresión en alcance G985 v1; los **2 tests** extra pertenecen a **PX-OBS / bodega obsoleto**, fuera del cherry-pick SAP-only.

**Re-run local (evidencia):** `npm run test:unit -- src/lib/sap` → **16 files, 63/63 PASS** @ `32e410da`.

---

## 2. Supabase “QA 1” — aislamiento de producción

**Producción (prohibido en Preview):** `gpvocfptmsskgfpacadl` — `sap_import_jobs` **presente**.

Inventario MCP (misma org `cthvaeknahazukqtkowz`):

| Ref | Nombre | `sap_import_jobs` | ¿TC-ERP QA 1? |
|-----|--------|-------------------|----------------|
| `gpvocfptmsskgfpacadl` | gurbano@techcommwireless.com | sí | **No — producción** |
| `lyhswvbchbgxhimmivim` | …Project (Claro) | no | **No — otro producto** |
| `lgtpleuvpaohrrgdkkkx` | itad-erp-guatemala | (no usado en cert) | **No — otro dominio** |

**No existe** un proyecto Supabase Cloud dedicado **TC-ERP QA** documentado como “QA 1”. Detalle y requisitos: [SAP-G985-SUPABASE-QA-PREVIEW-REQ.md](./SAP-G985-SUPABASE-QA-PREVIEW-REQ.md).

**Aislamiento:** ningún candidato actual cumple esquema ERP + migraciones **290, 307, 338** (+ **337** solo si se certifica publish) **sin** ser producción.

---

## 3. Vercel `tc-erp-qa` (independiente de `tc-erp`)

| Acción | Resultado |
|--------|-----------|
| Proyecto nuevo | **`tc-erp-qa`** en team **`synergycores`** (CLI `vercel project add`) |
| Proyecto productivo `tc-erp` | **Sin cambios** de settings/env/deploy |
| Link local | `TC-ERP-SAP/.vercel` → `synergycores/tc-erp-qa` |
| `vercel git connect` → `UrbanoTCW24/TC-ERP` | **400** — *“You need admin or write access to the repository”* (cuenta Vercel / integración GitHub) |
| Env en `tc-erp-qa` | **0 variables** (`vercel env ls`) |
| Deploy CLI humo @ `32e410da` | **Build OK** → `https://tc-erp-msydsnt3x-synergycores.vercel.app` (HTTP **200** `/`) |
| Alias `https://tc-erp-qa.vercel.app` | **NOT_FOUND** al cierre de sesión (alias/propagación pendiente en UI) |

**Nota:** el deploy CLI se registró como *production* del proyecto **QA**, no como Preview de PR #2. Para cumplir el gate contractual hace falta Preview ligado al PR + env **Preview-only**.

---

## 4–8. Pasos no ejecutados (bloqueo)

| Paso | Estado | Motivo |
|------|--------|--------|
| Variables QA, usuarios, Storage, RPC, migraciones | **Bloqueado** | Sin proyecto Supabase QA |
| Preview exclusivo candidato PR #2 | **Bloqueado** | Git connect + Supabase QA |
| 3× import ~149 159 en Preview | **No ejecutado** | Sin `LAB_GATE_E2E_BASE_URL` + credenciales QA en Vercel |
| Tiempos / memoria / estabilidad Preview | **No medido** | — |
| Playwright SAP | **No ejecutado** | No hay suite `scripts/qa/*sap*playwright*`; Playwright existente es CAC/PIX/incidentes |
| Regresiones operativas en Preview | **No ejecutado** | — |

### Límite de carga (propuesta para aprobación — evidencia local, no Preview)

Matriz generator: `artifacts/sap-g985-rc003-size-matrix.json`

| Límite | Valor |
|--------|--------|
| Tope bucket referencia | **50 MiB** (Storage) |
| Archivo ~**49,95 MiB** comprimido | **~463 742 filas** (`bucketCap50MiB`) |
| Perfil contractual 149 159 | **~16,1 MiB** comprimido (MVP-ETL-001 aislado) |

**Estrés ~50 MiB en Next local** sigue **sin certificar** en Cloud (ver RC-003 audit). Hasta Preview PASS, el límite operativo seguro a presentar es **≤ 49 MiB comprimido / ~454 912 filas** (muestra 49 MiB en matriz) con margen bajo 50 MiB.

---

## 9. Playwright y regresiones

- **SAP G985:** no hay script Playwright dedicado en el candidato; E2E SAP es `scripts/qa/sap-g985-mvp-etl-001-e2e.mts` (HTTP + TUS + `pg`, pensado para **54331/54332**).
- **Playwright en repo:** taller/CAC/incidentes (`rc1-cac-backoffice-playwright.mts`, etc.) — **fuera de alcance** RC-003 salvo que se definan smokes mínimos post-Preview.

---

## 10. Plan definitivo de liberación (condicionado a desbloqueo)

1. **Autorizar** proyecto Supabase **TC-ERP QA** (nombre sugerido alineado a `tc-erp-qa`) — **sin** dump prod.
2. Aplicar migraciones: baseline **290+307**, candidato **338**; **337** solo si publish PX-OBS en mismo Preview.
3. Sembrar fixtures + usuario SAP privilegiado QA; bucket `sap-imports` policies **338**.
4. En Vercel **`tc-erp-qa`**, env **Preview** (y Production del proyecto QA si aplica): `NEXT_PUBLIC_SUPABASE_*`, `SUPABASE_SERVICE_ROLE_KEY`, `SAP_G985_IMPORT_V1=1`; verificar **ausencia** de ref `gpvocfptmsskgfpacadl`.
5. Conectar Git: instalación Vercel en **UrbanoTCW24/TC-ERP** con permisos admin **o** deploy Preview vía `vercel deploy` con `--env` y SHA `32e410da`.
6. Ejecutar **3×** `sap-g985-mvp-etl-001-e2e.mts` con `LAB_GATE_E2E_BASE_URL=<preview>` + credenciales QA; opcional matriz ~49 MiB.
7. Definir/crear smoke Playwright SAP (login + pantalla integración + job status) o aceptar E2E HTTP como gate.
8. Actualizar dictamen a **`READY_FOR_PRODUCTION_APPROVAL`** solo si Preview PASS + migraciones prod planificadas (**338** mínimo) — **sin merge** ni deploy a **`tc-erp`** productivo hasta RELEASE-004.

---

## Autorizaciones / configuración requeridas (detención explícita)

1. **Supabase:** crear o designar proyecto **TC-ERP QA** (coste plan/compute) + aplicar migraciones listadas.
2. **GitHub + Vercel:** conceder a la integración Vercel (team `synergycores`) **admin o write** en **`UrbanoTCW24/TC-ERP`**, o conectar repo vía cuenta con acceso y redeploy Preview PR #2.
3. **Secrets QA:** cargar en `tc-erp-qa` (Preview) las claves del proyecto Supabase QA — **no** reutilizar env de `tc-erp` productivo sin auditoría campo a campo.
4. **Opcional:** autorización coste Vercel si el deploy Preview de builds grandes (InsightFace en `build`) excede cuota hobby/pro.

---

## Referencias

- `artifacts/sap-g985-rc003-preview-cert-001.json`
- [SAP-G985-RELEASE-CANDIDATE-003.md](./SAP-G985-RELEASE-CANDIDATE-003.md)
- [SAP-G985-SUPABASE-QA-PREVIEW-REQ.md](./SAP-G985-SUPABASE-QA-PREVIEW-REQ.md)