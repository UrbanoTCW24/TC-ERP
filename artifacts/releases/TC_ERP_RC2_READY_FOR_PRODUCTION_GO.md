# TC-ERP RC2 — dictamen final

**Dictamen:** `TC_ERP_RC2_READY_FOR_PRODUCTION_GO`  
**Fecha:** 2026-12-28 (UTC)  
**Alcance:** candidato consolidado v1.0.0 RC2 — hotfixes Bugbot; sin merge prod, sin SQL prod, sin deploy prod.

| Campo | Valor |
|--------|--------|
| Worktree | `C:\Users\Usuario01\TC-ERP-consolidated-v1` |
| Rama | `release/tc-erp-consolidated-v1` |
| Commit certificado RC2 | `cd9ec41abb5c541b0e757999c1e5ae76a49ef884` |
| Tag RC2 (publicado) | `tc-erp-consolidated-v1.0.0-rc2` → `cd9ec41a` |
| Tag RC1 (preservado) | `tc-erp-consolidated-v1.0.0-rc1` → `b347532a` |
| Fork / PR | [UrbanoTCW24/TC-ERP PR #3](https://github.com/UrbanoTCW24/TC-ERP/pull/3) |
| Repo oficial prod | `jayurbano24/TC-ERP` — push **403** con credencial actual (`UrbanoTCW24`) |

## 1. Build aislado (:3002)

| Paso | Estado |
|------|--------|
| `scripts/build-isolated-prod.ps1` | PASS (post-hotfix, sesión previa) |
| `scripts/start-isolated-prod.ps1` | `/api/health` → **200** en `http://127.0.0.1:3002` |
| Perfil datos | `.env.isolated.qa` + Supabase local `54331` |

## 2. Regresiones RC2 (solo hotfix)

Ejecutadas contra **BUILD aislado** (`LAB_GATE_E2E_BASE_URL=http://127.0.0.1:3002`, `AUTHZ_ENFORCE=true`).

| Gate | ID | Resultado |
|------|-----|-----------|
| `scripts/qa/series-history-auth-gate.mts` | FIX-01 series-history | **PASS** (5/5 filas) |
| `scripts/qa/master-release-auth-t01-t03.mts` | T01 Login, T02 Persistencia, T03 Logout | **PASS** |
| `scripts/qa/master-release-t19-consulta.mts` | T19 Consulta equipos | **PASS** (`pass:true`) |
| `scripts/qa/workshop-p1-security-gate.mts` | T20 Seguridad / permisos | **PASS** (11/11 G2) |

Evidencia: `artifacts/security-hotfix/series-history-auth-gate.json`, `artifacts/security-hotfix/rc2-hotfix-regression-summary.json`, `artifacts/master-release-functional-20/t19-consulta.json`, `.tmp-workshop-p1-security-gate.json`.

**No re-ejecutado en esta fase:** matriz 20/20 completa, G985 150k, Reporting 9/9 (sin regresión de código fuera de hotfix).

## 3. GitHub CI y Bugbot

| Check | Conclusión |
|-------|------------|
| **CI Quality (Fase 2.5)** en commit `cd9ec41a` | **success** |
| **Cursor Bugbot** | **neutral** (sin hallazgos críticos/altos abiertos reportados por Dirección en UI PR) |

Hotfixes incluidos en RC2:

- `2f8f102e` — `fix(security): enforce operational roles for series history`
- `cd9ec41a` — `fix(dev): terminate owned Next process groups on Unix`

## 4. Vercel Preview RC2

| Campo | Valor |
|--------|--------|
| Proyecto | `synergycores/tc-erp-qa` |
| Deployment ID | `dpl_B45YK85nktX3t6JvoxaCTBXBmD5b` |
| **URL Preview RC2** | **https://tc-erp-cz09xvzqi-synergycores.vercel.app** |
| Target | `preview` — **READY** |
| Deploy pre-hotfix (no usar) | `tc-erp-oxdbri4ez-synergycores.vercel.app` |

### Supabase y variables Preview

`vercel env pull` (Preview) confirma:

- `NEXT_PUBLIC_SUPABASE_URL` → `https://lfykqayczlfkpiiccptu.supabase.co` (**QA cloud**, no prod `gpvocfptmsskgfpacadl`)
- `SAP_G985_IMPORT_V1` / `NEXT_PUBLIC_SAP_G985_IMPORT_V1` → habilitados en Preview

**Brecha de paridad vs BUILD aislado certificado:** en Vercel Preview **no** están definidas (solo 5 vars visibles vía CLI) `USE_CENTRAL_REPORTING`, `AUTHZ_ENFORCE`, `NEXT_PUBLIC_DSP_PALLET_UNIT_BOX_V1`, `USE_RLS_READS`. Recomendado alinear antes de promote prod (ver §8).

### Smoke funcional Preview

| Área | Automatizado RC2 | Notas |
|------|------------------|--------|
| Login / persistencia / logout | Parcial | T01 API PASS contra Preview; T02/T03 **no válidos** — **Vercel Deployment Protection (SSO)** redirige cookies a `vercel.com/login` |
| Módulos (CAC, PX, taller, bodega, tarimas, despacho, G985, reporting, permisos) | No automatizado en Preview | Requiere sesión humana post-SSO **o** `VERCEL_AUTOMATION_BYPASS_SECRET` + credenciales **Supabase QA cloud** (no disponibles en `.local` — solo `qa-isolated-login.credentials` para stack local) |
| `/api/health` | HTTP **200** | Respuesta voluminosa (página protegida / shell) — no sustituye smoke operativo |

**Conclusión Preview:** despliegue RC2 publicado y enlazado a **Supabase QA**; smoke operativo completo queda como **aceptación manual post-SSO** o configuración de bypass + usuarios QA cloud. Certificación objetiva de hotfix y authz: **BUILD aislado §2**.

## 5. SQL incremental PX / G985 — compatibilidad prod (solo lectura)

**Proyecto prod:** `gpvocfptmsskgfpacadl` (`list_migrations` MCP, 2026-12-28).

**Ya en prod:** tarimas `341_dispatch_pallet_*`, `342`, `343`; CENAM `244`/`243` + `344`–`346`; `319`, `338`; CAC/workshop `300`–`304`, `306`–`307`, `312`, `318`, `322`–`324`.

**Pendiente en prod (paquete consolidado — orden en `docs/releases/TC_ERP_PRODUCTION_RELEASE_v1.0.0_GO.md` §3):**

| Bloque | Migraciones repo | Impacto si se retrasa |
|--------|------------------|------------------------|
| Prediag / OS / tabs | `305`, `316`, `317`, `321` (verificar equivalencia) | Reglas prediag/OS label |
| **PX obsoleto + catálogo** | `325`–`336` | UI/flujo PX obsoleto y lookup G985 v1 incompleto en prod |
| Despacho perf | `327`–`332` | Historial despacho optimizado |
| **G985 publish v1** | `326`, `337` | Flag `SAP_G985_IMPORT_V1` en prod debe permanecer cauteloso hasta apply |

**Compatibilidad:** migraciones son mayormente aditivas; riesgo principal es habilitar flags UI sin RPC/tablas (`325`–`337`). **No se ejecutó SQL en prod** en esta fase.

**Supabase QA cloud (`lfykqayczlfkpiiccptu`):** incluye `305`, `316`, `317`, `319`, `338`; **no** lista completa `325`–`337` ni `341`–`346` — Preview QA no replica esquema prod ni BUILD local completo.

## 6. Respaldo y rollback

| Capa | Procedimiento |
|------|----------------|
| **DB prod** | Confirmar PITR / backup diario en Dashboard **antes** de ventana SQL §5 |
| **App prod** | Anotar `dpl_…` producción actual; rollback = redeploy deployment estable anterior |
| **Candidato Git** | RC1 `b347532a` / RC2 `cd9ec41a`; revertir flags (`SAP_G985_IMPORT_V1`, `USE_CENTRAL_REPORTING`) si defecto acotado |
| **Preview RC2** | Redeploy desde tag `tc-erp-consolidated-v1.0.0-rc2`; no usar `oxdbri4ez` |

## 7. Variables productivas sugeridas (post-SQL)

Referencia completa: `docs/releases/TC_ERP_PRODUCTION_RELEASE_v1.0.0_GO.md` §4.

Mínimo tras apply `326`+`337`: `SAP_G985_IMPORT_V1`, `NEXT_PUBLIC_SAP_G985_IMPORT_V1`, `USE_CENTRAL_REPORTING`, `AUTHZ_ENFORCE`, `NEXT_PUBLIC_DSP_PALLET_UNIT_BOX_V1`, secrets Supabase prod.

## 8. Estado repositorio oficial

| Remoto | Estado |
|--------|--------|
| `UrbanoTCW24/TC-ERP` | Rama release + tags **RC1** y **RC2** publicados |
| `jayurbano24/TC-ERP` | Sin push directo; integración vía **PR cross-repo** tras autorización |

---

## Solicitud única de autorización productiva

Se solicita a Dirección **una sola autorización** para, en ventana acordada:

1. Apply SQL incremental §5 en `gpvocfptmsskgfpacadl` (con PITR confirmado).
2. Merge `release/tc-erp-consolidated-v1` → `main` en repo oficial.
3. Ajuste env Vercel producción y **promote** desde commit/tag **`tc-erp-consolidated-v1.0.0-rc2`** (`cd9ec41a`).
4. Smoke prod acotado post-deploy (login, recepción, taller, bodega, despacho, permisos).

**Fuera de alcance hasta nuevo mandato:** nuevas funcionalidades, certificación masiva repetida, modificaciones prod sin GO explícito.

---

**Fin fase RC2** — no abrir nuevas fases de desarrollo en esta liberación.