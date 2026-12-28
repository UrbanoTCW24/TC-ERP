# CHECKPOINT — TC-ERP

**Programa:** Estabilización post-incidentes P0 (5 días hábiles)  
**Rama:** `develop`  
**Dictamen:** `TC_ERP_PRODUCTION_INCIDENTS_RESOLVED` (2026-12-28)  
**Cierre formal:** `docs/incidents/P0-INCIDENTS-CLOSURE-2026-12.md`  
**Estabilización:** 2026-12-28 → **2027-01-02** — sin SQL prod · sin redeploy · sin RECOVERY nueva

## Migraciones hotfix (preservadas en repo)

| ID | Archivo | Prod |
|----|---------|------|
| P0-01 | `349_hotfix_p0_01_restore_qc_listo_prediag_trigger.sql` | Aplicada |
| P0-02 | `350_hotfix_p0_02_kpi_event_ledger_composite_pk.sql` | Aplicada |
| P0-03 | `351_hotfix_p0_03_restore_cac_classify_318_perf.sql` | Aplicada |

## Observaciones abiertas (solo seguimiento)

- OBS-01 Rendimiento CAC (latencia por lote)
- OBS-02 Conciliación histórica KPI (cursor / backlog)
- OBS-03 Posible omisión de métricas ante 23505 dedup
- OBS-04 Validación series contradictorias G985
- **G985 resume (código):** fix en repo · deploy pendiente · `docs/incidents/G985-UPLOAD-RESUME-RECOVERY-2026-12.md`
- **CAC perf P0:** migración `352` en QA · deploy app + prod SQL con GO · `docs/incidents/CAC-PERFORMANCE-HOTFIX-2026-12.md`

## Entorno dev

- `npm run dev` / `dev:stop` / `dev:restart` → **tsx** (Node 24)
- Prod-local: `.env.local` + `TC_ERP_ALLOW_PROD_SUPABASE_LOCAL=1`

## No (hasta fin estabilización)

SQL prod · redeploy hotfix · RECOVERY 004+ · db push masivo · force push