# SAP-G985-RC003-QA-INFRA-FINAL-001

**Fecha:** 2026-12-23  
**Gate:** cierre infra QA + certificación Preview G985  
**Dictamen:** **`PREVIEW_BLOCKED`** — Supabase QA listo; **Vercel Preview sirve NOT_FOUND en `/api/*`** por preset de proyecto incorrecto. No emitir **`READY_FOR_PRODUCTION_APPROVAL`** hasta redeploy con framework Next.js y E2E 3×149 159 PASS.

---

## 1. Autorización económica

| Ítem | Estado |
|------|--------|
| Proyecto Supabase independiente `tc-erp-qa` | **Creado** |
| Org GU-DESPACHO | `cthvaeknahazukqtkowz` |
| Presupuesto USD 10/mes | **Aplicado** (`confirm_cost` + `create_project`) |
| Complementos / compute extra | **No contratados** |
| Branch facturado por hora | **Revocado / no usado** |

---

## 2. Verificación cargos por hora

| Verificación | Resultado |
|--------------|-----------|
| `list_branches` en `gpvocfptmsskgfpacadl` | **`[]`** — sin branches |
| Branch SAP G985 previo | **No existió** |
| Acción eliminación | **N/A** |
| Recursos temporales G985 por hora | **Ninguno** |

---

## 3. Supabase QA

| Campo | Valor |
|-------|--------|
| Nombre | `tc-erp-qa` |
| **Project ref / ID** | **`lfykqayczlfkpiiccptu`** |
| Región | `us-west-2` |
| Prod excluido | `gpvocfptmsskgfpacadl` — sin escritura ni migraciones prod |
| Migraciones aplicadas | **332** vía `supabase db push --remote` (esquema TC-ERP completo) |
| SAP candidato | **`290`**, **`307`**, **`338`** confirmados en `schema_migrations` |
| **`337`** | **No aplicada** (archivo excluido del push — sin cadena PX-OBS / tabla snapshot) |
| Datos | Sintéticos (fixtures E2E); sin PII prod |

Aislamiento verificado en SQL: `sap_import_jobs` presente; `m337` = false.

**Nota operativa:** se habilitó `uuid-ossp` en `public` antes del push (migración `022`).

---

## 4. Vercel QA

| Campo | Valor |
|-------|--------|
| Proyecto | `tc-erp-qa` |
| ID | `prj_z2FyITBeKumHDjlbGXKanBqTKRFk` |
| Team | `synergycores` |
| Repo / PR | UrbanoTCW24/TC-ERP PR **#2** Draft (deploy manual CLI desde worktree) |
| `tc-erp` productivo | **Sin cambios** |

### Variables (Preview + Production del proyecto QA)

Configuradas en Vercel (valores cifrados): `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `NEXT_PUBLIC_SAP_G985_IMPORT_V1`, `SAP_G985_IMPORT_V1`. **Sin** `SAP_G985_IMPORT_V1_ALLOW_PRODUCTION`. **Sin** secrets en GitHub/docs.

### Preview URL (candidato SHA desplegado vía CLI)

**`https://tc-erp-k5094dyre-synergycores.vercel.app`**  
Deployment: `dpl_9o32z4nL89r8sWLuasd6K6nDVvs8` · target **preview** · Ready.

### Bloqueo crítico — configuración de proyecto

| `tc-erp` (prod) | `tc-erp-qa` (actual) |
|-----------------|----------------------|
| Framework **Next.js** | Framework **Other** |
| Output **Next.js default** | Output **`.` / `public`** |
| Node **24.x** | Node **26.x** (default al crear) |

El build log lista rutas `/api/sap/import-jobs/*`, pero en runtime **`NOT_FOUND`** (p. ej. `prepare`). Causa: preset **Other** + directorio de salida incorrecto.

**Acción requerida (Dashboard Vercel → tc-erp-qa → Settings):**

1. Framework Preset → **Next.js**
2. Build Command → `npm run build` (igual prod)
3. Output Directory → **vacío / default Next**
4. Node.js → **24.x** (paridad prod)
5. Redeploy Preview desde SHA **`fd94b229`** o posterior con harness E2E
6. Mantener **Deployment Protection**; E2E/Playwright usan header `x-vercel-protection-bypass` con secret de **Automation Bypass** del proyecto (no commitear; rotar tras cert)

---

## 5. Certificación G985 (estado)

| Prueba | Estado |
|--------|--------|
| 3× E2E 149 159 en Preview+QA | **Bloqueado** (API 404) |
| Idempotencia / hardening (scripts existentes) | **No re-ejecutado** (fase ya certificada aislado) |
| Playwright SAP smoke | **Pendiente** deploy API OK |
| Capacidad progresiva ~49 MiB | **Pendiente** |
| Matriz tamaños solo generación | Ya existente — **no** sustituye processing cloud |

Harness listo en repo: `sap-g985-mvp-etl-001-e2e.mts` (Preview + bypass), `sap-g985-rc003-preview-e2e-triple.mts`, `sap-g985-preview-db-remote.ts`, `sap-g985-rc003-playwright-smoke.mts`.

Variables locales de corrida (operador): `SAP_G985_PREVIEW_CERT=1`, `LAB_GATE_E2E_BASE_URL`, `QA_SUPABASE_*`, `VERCEL_PROTECTION_BYPASS`.

---

## 6. Control económico

| Concepto | Importe / nota |
|----------|----------------|
| Supabase `tc-erp-qa` | **USD 10/mes** autorizado |
| Branches horarios | **USD 0** (ninguno) |
| Add-ons Supabase | Ninguno |
| Vercel | Proyecto existente en plan del team (sin cambio de plan documentado) |

---

## 7. Cierre RC003 (condicionado)

### SHA

- Candidato PR: **`fd94b229`** (documental + harness); infra commit pendiente push post-fix Vercel.

### Migraciones productivas (G985 v1 clásico)

1. **`338`** Storage hardening (P0)  
2. Ya en prod: **`290`**, **`307`**  
3. **`337` / PX-OBS:** fuera de alcance v1 hasta RELEASE dedicado

### Rollback

- **App:** redeploy Vercel `tc-erp` commit anterior; flag G985 off  
- **Datos:** backup pre-`338`; conservar jobs Storage

### Primera carga real (borrador RELEASE-004)

Tras **`READY_FOR_PRODUCTION_APPROVAL`**: ventana acotada, `SAP_G985_IMPORT_V1_ALLOW_PRODUCTION`, monitoreo `sap_import_jobs`, sin abrir en este gate.

---

## Referencias

- `artifacts/sap-g985-rc003-preview-cert-001.json` (actualizar tras E2E PASS)
- [SAP-G985-RC003-QA-INFRA-UNBLOCK-001](./SAP-G985-RC003-QA-INFRA-UNBLOCK-001.md)