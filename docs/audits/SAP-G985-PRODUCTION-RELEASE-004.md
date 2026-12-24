# SAP-G985 — PRODUCTION-RELEASE-004 (plan de ejecución)

**Estado:** **ejecución iniciada 2026-12-24** — dictamen actual **`BLOCKED`** (gates P1, P2 upstream, P4–P7 pendientes).  
**Alcance:** habilitar G985 v1 en **producción** (`jayurbano24` / Vercel `tc-erp` / Supabase `gpvocfptmsskgfpacadl`).

| Candidato RC003 | Integración prod (hotfix + G985) |
|-----------------|----------------------------------|
| `bb8dbe8f` | **`6ec97f47`** rama `release/sap-g985-production-004` (fork UrbanoTCW24) |
| Preview runtime `2e7bbce1` (sin cambios `src/` post-cert) | Base Vercel prod: `hotfix/p0-performance-recovery` @ `fb4778e` |

---

## Ejecución gates (2026-12-24)

| Gate | Estado | Evidencia |
|------|--------|-----------|
| **P0 Preflight** | **PASS** | Vercel prod `tc-erp` · `dpl_8YEMXfaK1VMtwRaneNKek4Q9BX64` (15d) · rama deploy `hotfix/p0-performance-recovery` · Supabase `gpvocfptmsskgfpacadl` · `main` = `99428a3` |
| **P1 Backup** | **BLOCKED** | Sin snapshot/backup verificable registrado en esta sesión — **detener antes de migración 338** |
| **P2 Integración código** | **PARCIAL** | Merge limpio `bb8dbe8f` → `origin/hotfix/p0-performance-recovery` → **`6ec97f47`** · Vitest SAP **63/63** · Sin push a `jayurbano24` (`permissions.push=false`) · PR cross-repo falló (fork no enlazado como head) |
| **P3 Migraciones** | **READY** | Prod: **290** + **307** aplicadas · **338** pendiente · **337** no aplicar · `sap_import_jobs` + bucket `sap-imports` OK |
| **P4 Deploy prod** | **NO EJECUTADO** | — |
| **P5 Flags** | **NO EJECUTADO** | G985 permanece OFF sin `SAP_G985_IMPORT_V1_ALLOW_PRODUCTION` |
| **P6 Primera carga real** | **BLOCKED** | Requiere confirmación explícita del archivo real (no sintético) |
| **P7 Monitoreo** | **NO EJECUTADO** | — |

**Dictamen RELEASE-004:** **`BLOCKED`**. No declarar **`PRODUCTION_PASS`** hasta P1+P2 upstream+P4–P7.

### P0 — detalle productivo

- **Git `jayurbano24/main`:** `99428a3` — *no es el commit desplegado en Vercel prod*.
- **Git prod efectivo:** `hotfix/p0-performance-recovery` @ **`fb4778e`** (+14 commits vs `main`, 53 archivos — taller/recepción/DB perf).
- **Candidato G985:** `bb8dbe8f` (+14 commits SAP-only vs `99428a3`, 88 archivos en fork).
- **Diff fork vs base:** `99428a3...bb8dbe8f` → **ahead 14**, solo alcance certificado PR #2.
- **Integración recomendada:** mergear **`release/sap-g985-production-004`** (`6ec97f47`) en **`jayurbano24/hotfix/p0-performance-recovery`** o rama de release prod acordada — **no** asumir merge del fork actualiza upstream.

### P3 — SQL 338 (solo lectura previa)

Aplica `DROP POLICY` UPDATE/DELETE en `storage.objects` para `sap-imports`. Aplicar **solo** tras P1 backup.

### P2 — siguiente acción propietario

1. Enlace fork `UrbanoTCW24/TC-ERP` o PR manual `6ec97f47` → `jayurbano24/hotfix/p0-performance-recovery`.
2. Build/`npm run test:unit -- src/lib/sap` en CI del repo productivo.
3. Continuar checklist §9.

---

## 0. Preconditions (RC003)

- [ ] Dictamen **`READY_FOR_PRODUCTION_APPROVAL`** aceptado en PR [UrbanoTCW24/TC-ERP #2](https://github.com/UrbanoTCW24/TC-ERP/pull/2).
- [ ] SHA de release anotado en este documento al mergear (post-RELEASE-004 planning).
- [ ] Ventana de cambio acordada y responsable on-call.

---

## 1. Identificar producción real

| Componente | Referencia actual (auditorías RC003) |
|------------|--------------------------------------|
| Git upstream | `https://github.com/jayurbano24/TC-ERP` |
| `main` upstream (base fork) | `99428a3ee2e9018f0f080faf7478fe2923417bbf` (sync fork [PR-BASE-REPAIR](./SAP-G985-RC003-PR-BASE-REPAIR-001.md)) |
| Vercel prod | Proyecto **`tc-erp`** (team `synergycores`) — **no** `tc-erp-qa` |
| Supabase prod | **`gpvocfptmsskgfpacadl`** |
| Supabase QA (solo cert) | `lfykqayczlfkpiiccptu` — **no escribir desde RELEASE-004** |

**Paso operativo (día D-7):**

1. `gh api repos/jayurbano24/TC-ERP/commits/main --jq .sha` → registrar **SHA prod Git**.
2. Vercel Dashboard → `tc-erp` → último deployment **Production** → registrar **deployment ID + SHA**.
3. Comparar con **SHA candidato** del PR #2 (rama `release/sap-g985-rc003-sap-only`).

**Criterio:** el diff mergeado a `main` debe ser **solo** alcance SAP G985 RC-003 (≈67 archivos sap-only; sin PX-OBS fuera de alcance).

---

## 2. Integración fork → upstream

1. **Sincronizar fork:** `gh repo sync UrbanoTCW24/TC-ERP --source jayurbano24/TC-ERP --branch main`.
2. Rebase o merge de `release/sap-g985-rc003-sap-only` sobre `main` actualizado en fork.
3. Abrir PR **jayurbano24/TC-ERP** (no solo fork) con el mismo diff SAP-only, o merge local autorizado por propietario.
4. **No** incluir commits ajenos (PX-OBS `337` publish fuera de alcance v1 si el negocio no lo aprobó).

**Remotes típicos (worktree certificación):**

- `urbano` → UrbanoTCW24/TC-ERP  
- `origin` → jayurbano24/TC-ERP  

---

## 3. Migraciones producción (G985 v1 clásico)

| Migración | En prod hoy | Acción RELEASE-004 |
|-----------|-------------|---------------------|
| **290**, **307** | Presentes | Verificar; sin re-aplicar |
| **338** | **Aplicar** | Storage hardening `sap-imports` (P0) |
| **337** | **No** en alcance v1 | PX-OBS publish — release dedicado |
| **319** | Opcional timeout finalize | Solo si se adopta en prod |

**Pasos:**

1. Backup lógico / snapshot Supabase prod (ventana acordada).
2. `supabase db push` o pipeline migraciones contra **solo** `gpvocfptmsskgfpacadl` con revisión SQL `338`.
3. Validar bucket `sap-imports` y policies RLS/service role.
4. **No** ejecutar migraciones desde este gate automático.

---

## 4. Compatibilidad módulos existentes

- [ ] Taller/bodega/workshop: sin cambio de flujos no-SAP (rama sap-only).
- [ ] Auth: `requireSapPrivilegedApi` + roles supervisor en rutas `/api/sap/*`.
- [ ] Vitest sap-only: **63** tests en candidato vs **65** en rama histórica (2 tests PX-OBS — ver [PREVIEW-CERT](./SAP-G985-RC003-PREVIEW-CERT-001.md)).
- [ ] Smoke post-deploy prod: `GET /api/sap/import-jobs/active` → 401 sin sesión (no 404).

---

## 5. Backup y rollback

| Capa | Backup | Rollback |
|------|--------|----------|
| **App** | Anotar deployment Vercel prod anterior | Redeploy commit previo; flags G985 off |
| **DB** | Snapshot pre-`338` | Restaurar snapshot; revert migración solo con plan DBA |
| **Storage** | Inventario jobs `sap_import_jobs` + objetos `sap-imports` | No borrar evidencia; jobs fallidos conservados |
| **Flags** | Estado env antes de cambio | `SAP_G985_IMPORT_V1=0`, `NEXT_PUBLIC_SAP_G985_IMPORT_V1=0` |

---

## 6. Feature flags (activación controlada)

**Producción — por defecto OFF** (`isSapG985ImportV1Enabled` bloquea prod sin `SAP_G985_IMPORT_V1_ALLOW_PRODUCTION`).

Secuencia propuesta:

1. Deploy código con flags **desactivados**.
2. Aplicar migración **338**.
3. En ventana acotada: `SAP_G985_IMPORT_V1=1`, `NEXT_PUBLIC_SAP_G985_IMPORT_V1=1`, **`SAP_G985_IMPORT_V1_ALLOW_PRODUCTION=1`** (solo tras OK migración).
4. Redeploy Vercel prod para bake-in `NEXT_PUBLIC_*`.
5. Kill-switch: quitar `ALLOW_PRODUCTION` y público sin revertir código.

---

## 7. Primera carga real G985

1. Usuario supervisor designado; archivo acotado al **alcance certificado** (~16 MiB / 149 159 filas máx. inicial).
2. UI: Integración SAP → Cargar Archivo → panel G985 v1.
3. Monitorear `sap_import_jobs` (status, `error_message`, tiempos).
4. Validar KPI dashboard vs universo en planta.
5. **No** usar como primera prueba un archivo >16 MiB hasta nueva certificación.

---

## 8. Criterios de aceptación y monitoreo (24–48 h)

| Señal | Aceptación |
|-------|------------|
| Job primera carga | `status=completed`, `total_rows` coherente |
| Tiempo `process` | Orden ~30–60 s para perfil contractual (referencia QA ~33 s) |
| Errores API | Sin pico 5xx en `/api/sap/import-jobs/*` |
| Storage | Objetos en `sap-imports`; sin 403 anómalo |
| UX | Playwright manual o checklist supervisor |
| Rollback | Probado en staging documentado (no prod) |

Logs: Vercel Functions + Supabase Postgres logs / `sap_import_jobs.log_entries`.

---

## 9. Orden de ejecución (checklist día D)

1. Freeze comunicado + backup Supabase + anotar SHA Vercel prod actual.  
2. Merge PR SAP-only a `jayurbano24/main` (aprobación propietario).  
3. Migración **338** en prod.  
4. Deploy Vercel prod desde `main` mergeado.  
5. Smoke 401/403 APIs SAP.  
6. Habilitar flags con `ALLOW_PRODUCTION`.  
7. Primera carga real supervisada.  
8. Monitoreo 24–48 h.  
9. Acta de cierre RELEASE-004.

---

## 10. Exclusiones explícitas

- No usar proyecto **`tc-erp-qa`** ni Supabase **`lfykqayczlfkpiiccptu`** en prod.  
- No certificar **50 MiB** operativos en RELEASE-004.  
- No ejecutar **337** / PX-OBS sin release aparte.