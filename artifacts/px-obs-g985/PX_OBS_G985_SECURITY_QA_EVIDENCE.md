# PX Obsoleto G985 — seguridad QA (348)

**Fecha:** 2026-12-28  
**Preview app:** https://tc-erp-vo88o0hgb-synergycores.vercel.app (`af5b0eb1`)  
**Supabase QA:** `lfykqayczlfkpiiccptu`

## Migración `348_px_obs_g985_revoke_anon_execute.sql`

- `REVOKE ALL … FROM PUBLIC, anon` en las tres RPC PX G985.
- `GRANT EXECUTE` solo `authenticated`, `service_role`.
- `sap_g985_px_obsolete_scan_preflight` exige `app_assert_any_role` (receptor_px / receptor_cac / supervisor / admin).

## Grants efectivos (lectura `information_schema.role_routine_grants`)

| Función | Grantees con EXECUTE |
|---------|----------------------|
| `sap_g985_*` (×3) | `authenticated`, `service_role`, `postgres` — **sin `anon`** |

## API `GET /api/recepcion/px/obsolete-g985-lookup`

- `requireApiUser` (Bearer + cookies SSR).
- `requireOperationalRole` con `ROLES_RECEPCION` (403 si sin rol).

## Gate automatizado anon (QA cloud 2026-12-28)

- Script: `scripts/qa/px-obs-g985-anon-grants-gate.mts`
- Resultado: **PASS** — `permission denied for function` en las 3 RPC (rol `anon`).
- JSON: `artifacts/px-obs-g985/anon-grants-gate.json`

## Certificación 18/18 + 150k aislado

**Bloqueo demostrado:** Docker Desktop apagado — `supabase start` falla (`dockerDesktopLinuxEngine` pipe missing).  
**Sin dictamen** `PX_OBSOLETE_G985_VALIDATION_FUNCTIONAL_PASS` ni tag RC3 hasta:

1. Arrancar Docker + `npm run supabase:isolated:reset`
2. `npx tsx scripts/qa/px-obs-g985-matrix-18.mts`

## Rollback SQL QA

`supabase/rollbacks/347` + revertir 348 vía nuevo forward-fix si hiciera falta (no ejecutado).