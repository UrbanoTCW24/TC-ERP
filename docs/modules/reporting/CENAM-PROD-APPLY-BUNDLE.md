# CENAM — SQL productivo (autorización)

**No ejecutar en producción sin PITR/backup confirmado y GO explícito.**

## Origen

| Archivo | Contenido |
|---------|-----------|
| `supabase/migrations/243_cenam_report_etl.sql` | `cenam_report_snapshot`, `refresh_cenam_report_snapshot`, `get_cenam_report_snapshot`, RLS |
| `supabase/migrations/244_cenam_report_sap_fields.sql` | S1–S4, etiquetas catálogo, refresh extendido |
| `supabase/migrations/344_cenam_report_snapshot_access_hardening.sql` | Revoca SELECT directo PostgREST; lectura solo vía RPC |
| `supabase/migrations/345_cenam_refresh_reception_source_fix.sql` | Fix enum `reception_source` en refresh (post-244) |
| `supabase/migrations/346_cenam_rpc_reportes_export_authz.sql` | RPC CENAM exigen `app_can('Reportes','export')` |

**Orden productivo:** `243` → `244` → `344` → `345` → `346` (no usar 337–339: colisión G985/SAP en main).

**Colisión resuelta (worktrees):** `337_sap_g985_*`, `338_sap_imports_storage_hardening` (prod timestamp `20261224032912`); tarimas `341–343` ya en prod.

## Aplicación recomendada

1. Verificar que los nombres `243` / `244` no estén ya registrados en `supabase_migrations.schema_migrations` con otro checksum.
2. Aplicar **en orden** el contenido íntegro de cada archivo vía `supabase migration repair` / SQL Editor / `apply_migration` MCP — **sin** `db push` masivo.
3. `NOTIFY pgrst, 'reload schema';`
4. Smoke autenticado: `SELECT public.refresh_cenam_report_snapshot(2026, 'GT', 6);`
5. Certificar: `REPORTING_CERT_ONLY=CENAM_REFURBISHED REPORTING_CERT_GO=1`.

## QA aislado (previo a prod)

```powershell
# Stack aislado con migraciones completas del repo
npm run dev:isolated
# Tras DB al día con 243+244:
$env:ISOLATED_SUPABASE_URL='http://127.0.0.1:54321'
$env:REPORTING_CERT_QA_FIXTURES='1'
$env:REPORTING_CERT_ONLY='CENAM_REFURBISHED'
npm run test:qa:reporting-certify
```

## Post-instalación

- Primer export dispara refresh ETL (hasta `statement_timeout` 180s).
- Lecturas posteriores usan snapshot cacheado (`refreshed_at` en tabla).