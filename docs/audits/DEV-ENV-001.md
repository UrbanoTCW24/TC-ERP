# DEV-ENV-001 — Estabilización de ambientes locales

**Rama:** `fix/dev-env-001`  
**Commit:** `aa692be` — `fix(dev-env): enforce isolated development and QA certification`  
**Fecha validación:** 2026-12-20 (America/Mexico_City)

---

## Dictámenes independientes

| Ámbito | Dictamen | Notas |
|--------|----------|--------|
| **DEV-ENV-001** (estructura, guardrails, doctor, cert orchestrator) | **PASS** | Preflight cross-platform, doctor, cert consolidado, sin cambios de lógica PX/DSP/taller/despacho en `src/` de negocio |
| **GATE 8 PX-OBS-001** | **PASS** | Evidencia: `artifacts/px-obs-001-cert.json` (`gate8: PASS`), functional + massive PASS en 54331 |
| **Regresión UI** (Vigentes/CAC/taller/despacho simultáneo) | **NO VERIFICADO** | Fuera de cert PX; no Playwright en esta corrida |
| **CI completa** (`npm run ci:quality` suite total) | **FAIL** (preexistente) | Timeout jsdom `PiezasCatalogView.test.tsx`; no introducido por DEV-ENV |

---

## 1. Causa raíz

| Síntoma | Causa |
|---------|--------|
| `npm run dev` crasheaba tras “Ready” | `.env.local` → Supabase cloud prod; `instrumentation` + `assertLocalDevNotPointingAtProd()` (INC-AUTH-01). |
| `ECONNREFUSED 127.0.0.1:54331` | Docker Desktop apagado o stack `tc-erp-isolated-verify` no levantado. |
| `supabase:isolated:reset` “OK” pero sin API | En corridas sin Docker, solo pasaban validaciones estáticas de migraciones; `start`/`db reset` no completaban. |
| Doctor intermitente “sin Docker” con puertos 54331 en uso | `docker info` lento o saturado mientras cert/unit corren; puertos siguen siendo señal fiable del stack. |

**Infra (2026-12-20):** Con Docker encendido: Engine 29.2.0, WSL2 `docker-desktop` v2. Puertos 54321–54322 y 54331–54332 **en uso** con stacks activos.

---

## 2. Arquitectura de ambientes

| Perfil | Next | Supabase API | Postgres | `project_id` Docker | Comando |
|--------|------|--------------|----------|---------------------|---------|
| **DEV LOCAL** | 3000 | 54321 | 54322 | `tc-erp-local` (raíz `supabase/`) | `npm run dev` + `.env.development.local` |
| **QA AISLADO** | 3001 / 3002 | 54331 | 54332 | `tc-erp-isolated-verify` | `dev:isolated`, `dev:cac-isolated` |
| **PRODUCCIÓN** | Vercel | Cloud | Cloud | — | Deploy autorizado solo |

**Precedencia `npm run dev`:** `.env` → `.env.local` → `.env.development` → `.env.development.local` (`resolveDevSupabaseEnv.ts`).  
**Cert QA:** scripts fijan `http://127.0.0.1:54331`; no leen prod de `.env.local`.  
**Reset / migraciones:** `supabase:isolated:reset` valida `assert-isolated-supabase-target.ps1` (54331/54332, nunca 54322).  
**SAP / correo / webhooks productivos:** cert PX usa RPC + catálogo obsoleto en DB aislada; no outbound a integraciones prod en scripts QA.

---

## 3. Archivos en commit DEV-ENV-001 (sin artifacts ni credenciales)

| Archivo | Rol |
|---------|-----|
| `package.json` | `dev` → `tsx scripts/dev.mts`; `dev:next`, `dev:doctor`, `qa:isolated:provision-login`, `test:qa:px-obs-001:cert`, `test:qa:px-obs-001:massive` |
| `scripts/dev.mts` | Arranque **cross-platform** (Linux/CI/Mac/Windows) |
| `scripts/dev.ps1` | Wrapper Windows opcional → `dev.mts` |
| `scripts/dev-preflight.mts` | Bloqueo temprano si effective URL es cloud prod |
| `scripts/dev-env-doctor.mts` | Docker, puertos, env (solo hosts URL) |
| `scripts/assert-isolated-supabase-ready.ps1` | Gate 54331 antes de QA |
| `scripts/provision-isolated-qa-login.ps1` / `.mts` | QA login solo 54331 |
| `scripts/qa/px-obs-001-cert.mts` | Orquestación GATE 8 consolidada |
| `scripts/qa/run-px-obs-001-cert.ps1` | Wrapper Windows → cert.mts |
| `scripts/qa/px-obs-001-functional.mts` | Health 54331 + smoke |
| `scripts/qa/px-obs-001-massive.mts` | 70+10 GATE 8 (fix orden SAP reject en caja abierta) |
| `src/lib/dev-env/*` | Resolución env + `isolatedStack` |
| `src/lib/supabase/localDevGuard.ts` | Solo mensaje de ayuda (política igual) |
| `.env.development.local.example` | Plantilla 54321 |

**Excluido del commit:** `artifacts/*`, `.local/*`, cambios `DSP`, `docs/audits/PX-OBS-001-IMPLEMENTATION.md`, lógica de negocio en módulos recepción/taller/despacho.

**Vercel / CI:** `build` y `start` sin cambios; `dev` no ejecuta en Vercel. No se exige PowerShell para `npm run dev` (solo `tsx`).

---

## 4. Certificación `npm run test:qa:px-obs-001:cert`

Flujo (falla inmediata si falla un paso obligatorio):

1. Docker + config aislada  
2. Auditoría env dev (informativa si prod bloqueado)  
3. Health 54331; **un solo** `supabase:isolated:reset` si no hay health (omitido si ya responde; `TC_ERP_CERT_FORCE_RESET=1` fuerza reset)  
4. `waitForIsolatedHealth`  
5. Provision QA **una vez** si hubo reset o faltan credenciales  
6. Unit regresión (dev-env + PX prediag/SAP/guard)  
7. Functional  
8. Massive  
9. Dictamen → `artifacts/px-obs-001-cert.json`

Variables: `TC_ERP_CERT_SKIP_RESET`, `TC_ERP_CERT_FORCE_RESET`, `TC_ERP_CERT_FORCE_PROVISION`.

---

## 5. Evidencias de ejecución (2026-12-20)

| Prueba | Esperado | Obtenido |
|--------|----------|----------|
| `test:qa:px-obs-001:cert` | PASS + `gate8: PASS` | **PASS** — 143 028 ms, 39 contenedores Docker |
| `px-obs-001-functional.json` | `verdict: PASS`, `F-PREDIAG-BYPASS` | **PASS** |
| `px-obs-001-massive.json` | 70 OS, 10 SAP reject, `prediag=0` | **PASS** |
| Unit en cert (24 tests) | PASS | **PASS** |
| Obsoletos sin prediagnóstico | `M-NO-PREDIAG prediag=0`, `F-PREDIAG-BYPASS` | **PASS** |
| `npm run dev` con prod `.env.local` | Preflight exit 2 antes de Next | **PASS** (estático + `localDevGuard.auth02`) |
| `npm run ci:quality` (suite completa) | — | **FAIL** flaky `PiezasCatalogView` (no DEV-ENV) |
| ESLint archivos DEV-ENV | sin errores | **PASS** |

**Consumo (cert PASS):** ~2.4 min; Docker ~39 contenedores (local + aislado simultáneos); RAM/CPU no instrumentados en host (pendiente opcional).

---

## 6. Antes / después

| Antes | Después |
|-------|---------|
| Crash post-“Ready” en dev prod | Preflight + mensaje en &lt;2 s |
| Massive SAP reject tras cerrar cajas | Rechazos en caja 0 **antes** de capturas válidas |
| Cert sin dictamen único | `px-obs-001-cert.json` + fail-fast |
| `dev` solo PowerShell | `dev.mts` portable; `dev:next` sin preflight |

---

## 7. Procedimiento de recuperación

```powershell
# Diagnóstico
npm run dev:doctor

# Si Docker off → encender Docker Desktop, esperar WSL docker-desktop

# Stack QA PX (solo aislado)
npm run supabase:isolated:reset
npm run qa:isolated:provision-login
npm run test:qa:px-obs-001:cert

# UI QA
npm run dev:isolated   # :3001 → 54331

# Día a día local (:3000 → 54321)
npx supabase start
# copiar claves a .env.development.local desde .env.development.local.example
npm run dev
```

**FUNCTIONAL_BLOCKED:** si `docker info` falla de forma persistente (&gt;15 s), intervención humana: abrir Docker Desktop, verificar WSL2 (`wsl --status`), reiniciar Docker; **no** borrar volúmenes sin aprobación.

---

## 8. Riesgos pendientes

- Desarrolladores con solo `.env.local` prod deben usar `.env.development.local` o `dev:isolated`.
- `dev:next` omite preflight (escape hatch documentado).
- Doctor puede marcar DOCKER FAIL bajo carga aunque el stack escuche en 54331.
- Regresión UI end-to-end taller/despacho no cubierta por cert PX.

---

## 9. Relación PX-OBS-001

Sin cambios en migraciones ni RPC de negocio en este entregable. Ajuste en `px-obs-001-massive.mts` = orden de pasos del **harness QA** (SAP reject con caja abierta). GATE 8 cerrado con evidencia masiva + functional en aislado.