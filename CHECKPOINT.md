# CHECKPOINT — TC-ERP

**Programa:** PRODUCTION INCIDENT HOTFIX (post-estabilización)  
**Rama:** `develop`  
**Dictamen:** `TC_ERP_RECOVERY_PARTIAL` · hotfix P0-01/02 en repo · P0-03 investigación · GO prod pendiente

## Entorno

- `npm run dev` / `dev:stop` / `dev:restart` → **tsx** (Node 24 OK)
- `next.config.ts` — raíz ESM corregida
- Prod-local: `.env.local` + `TC_ERP_ALLOW_PROD_SUPABASE_LOCAL=1`

## Gates (2026-12-28)

| | |
|---|---|
| tsc | PASS |
| vitest 788 | PASS |
| build | PASS |
| dev :3000 | PASS |

## QA aislado (bloqueador GO review)

1. Arrancar Docker Desktop  
2. `npm run supabase:isolated:reset`  
3. `npm run qa:isolated:provision-login`  
4. `npm run dev:isolated` (terminal)  
5. `npm run test:qa:unified-final:isolated-smoke`  
6. `REPORTING_CERT_GO=1 npm run test:qa:reporting-certify` (solo `.env.isolated.qa`, sin prod)

## Tag / PR

Ver `docs/recovery/FINAL-STABILIZATION-2026.md` — tag `tc-erp-final-stabilization-2026` tras commit estabilización.

## Hotfix prod (2026-12)

| ID | Migración | Estado |
|----|-----------|--------|
| P0-01 QC | `349` | **Aplicado prod** — validación operador QC pendiente |
| P0-02 KPI | `350` | **Aplicado prod** — validar sync sin 42P10 |
| P0-03 CAC | `351` | **Aplicado prod** — reclasificar guía `420963771-1` |
| G985 | doc | Sin cambio validación |

Paquete: `docs/incidents/PRODUCTION-HOTFIX-2026-12.md`

## No

RECOVERY 004 · SQL prod sin GO · deploy prod · db push masivo