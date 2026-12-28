# CHECKPOINT — TC-ERP

**Programa:** Estabilización post-incidentes P0 (5 días hábiles)  
**Rama:** `develop`  
**Dictamen incidentes P0:** `TC_ERP_PRODUCTION_INCIDENTS_RESOLVED` (2026-12-28)  
**Dictamen CAC perf:** `CAC_PRODUCTION_PERFORMANCE_RESOLVED` (2026-12-28)  
**Cierre formal:** `docs/incidents/P0-INCIDENTS-CLOSURE-2026-12.md`  
**Estabilización:** 2026-12-28 → **2027-01-02** — monitoreo; sin RECOVERY nueva

## Release CAC performance (prod)

| Campo | Valor |
|-------|--------|
| **App commit** | `7ae1fc99` (`fix(cac): series_active_service_order index predicates…`) |
| **Vercel prod** | https://tc-erp.vercel.app |
| **Migración prod** | `352_cac_series_active_service_order_index_predicates` (`gpvocfptmsskgfpacadl`) |
| **Evidencia** | `artifacts/incidents/CAC-PERFORMANCE-RELEASE-2026-12-28.json` |

**Guía `420963771-1`:** 39 recibidas · **12** OS + bandeja · **~27** equipos pendientes clasificar (sin dup `main_serial`).

## Migraciones hotfix (repo / prod)

| # | Migración | Prod |
|---|-----------|------|
| 349 | QC prediag trigger | Aplicada |
| 350 | KPI composite PK | Aplicada |
| 351 | CAC classify 318 body | Aplicada |
| 352 | `series_active_service_order` índices | **Aplicada** |

## Observaciones abiertas (seguimiento)

- OBS-02 Conciliación histórica KPI
- OBS-03 KPI 23505 dedup
- OBS-04 G985 series contradictorias
- G985 resume código (`b19e61ac`) · deploy Vercel pendiente si distinto de `7ae1fc99`

## Entorno dev

- `npm run dev` / `dev:stop` / `dev:restart` → **tsx** (Node 24)
- Prod-local: `.env.local` + `TC_ERP_ALLOW_PROD_SUPABASE_LOCAL=1`

## No

RECOVERY 004+ · db push masivo · force push · SQL prod adicional sin GO