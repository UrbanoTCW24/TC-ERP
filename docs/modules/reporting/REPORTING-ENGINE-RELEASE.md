# Reporting Engine — liberación v1.0.0-rc1 / rc2

**Paquete prod (RC2):** `243` → `244` → `344` → `345` → `346` — ver `REPORTING_ENGINE_READY_FOR_PRODUCTION_APPROVAL.md`.

## Rama y commit

- **Rama:** `integrate/reporting-engine-v1`
- **Commit base certificado:** `e57c8c58` (+ commits de cierre en esta rama)
- **No usar** `544c2560` / `8aff1ca1` en `dsp-pallet-v1` como candidato de reporting (mezcla tarimas o regresiones en working tree).

`8aff1ca1` solo aportó `REPORTING-ENGINE-FINAL-CLOSE.md`; las optimizaciones de Entregado viven en `e57c8c58`.

## Dictámenes

| Dictamen | Condición |
|----------|-----------|
| `REPORTING_ENGINE_QA_PASS_9_OF_9` | 9 proveedores certificables (incl. CENAM QA con XLSX) |
| `REPORTING_ENGINE_PRODUCTION_PASS_9_OF_9` | **Emitido 2026-12-27** — ver [REPORTING-ENGINE-PRODUCTION-FINAL-CLOSE.md](./REPORTING-ENGINE-PRODUCTION-FINAL-CLOSE.md) |

## CENAM QA

```powershell
# Aislado (Docker): npm run supabase:isolated:reset
$env:ISOLATED_SUPABASE_URL='http://127.0.0.1:54331'
# Credenciales authenticated en TC_ERP_QA_LOGIN_EMAIL/PASSWORD
npx tsx scripts/qa/cenam-reporting-qa-certify.mts

# Sin Docker: validar ETL SQL en Postgres efímero
$env:CENAM_EPHEMERAL_CERT='1'
npx tsx scripts/qa/cenam-reporting-qa-certify.mts
```

## CENAM prod (pendiente GO)

Ver `CENAM-PROD-APPLY-BUNDLE.md` y rollback en `CENAM-PROD-ROLLBACK.md`.

Prod lectura (2026-12-27): sin `cenam_report_snapshot` ni RPC refresh/get.