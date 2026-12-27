# Certificación funcional — Motor de Reportes ERP

## Objetivo

Generar los **9** exports XLSX con datos reales, validar filas, hojas y alineación de cabeceras, y dejar evidencia en `artifacts/reporting-cert/<timestamp>/`.

## Comando

```bash
# Supabase productivo (solo lectura + insert en report_runs)
REPORTING_CERT_GO=1 npm run test:qa:reporting-certify
```

Variables opcionales:

| Variable | Uso |
|----------|-----|
| `REPORTING_CERT_ALLOW_EMPTY=1` | PASS aunque no haya filas (útil despacho sin movimientos en rango) |
| `REPORTING_CERT_PREDIAG_DAYS=14` | Acota prediagnóstico (default 14 días) |
| `REPORTING_CERT_TIMEOUT_MS=600000` | Timeout por reporte (default 10 min) |

Salida:

- `reporting-engine-certify.json` — resultado machine-readable
- `reporting-engine-certify.md` — tabla resumen
- `REPORTING-CERT-MATRIX.md` — matriz consolidada

Estados: `PASS_REAL_DATA` | `PASS_QA_FIXTURES` | `EMPTY_NO_ELIGIBLE_DATA` | `FAILED` | `BLOCKED`.

Variables útiles:

| Variable | Uso |
|----------|-----|
| `REPORTING_CERT_ACCESSORY_MONTH` | Default `2026-10` (vacío contractual); use `2026-06` para datos reales |
| `REPORTING_CERT_OPS_MONTH` | Mes cerrado con actividad (default `6`) |
| `REPORTING_CERT_YEAR` | Año (default `2026`) |
| `REPORTING_PERF_LOG=1` | Tiempos por etapa en Operaciones Mensual |
- Un `.xlsx` por reporte exportado con éxito

## Reportes certificados

Códigos alineados con `report-provider.registry.ts` y `report_definitions` en Supabase.

## Bloqueos conocidos en prod (dic-2026)

| Código | Causa | Acción |
|--------|--------|--------|
| `CENAM_REFURBISHED` | Falta ETL `243` (`cenam_report_snapshot`, RPC) | Aplicar `243`→`244`→`344`→`345`→`346` con backup/PITR |
| `OPERACIONES_MENSUAL_TECNOLOGIA` | Ambigüedad RPC `workshop_list_listo_os_page` | Código actualizado: `p_cursor_id`; verificar overloads en BD |
| `DESPACHO_*` vacíos | Sin datos en últimos 90 días | Ampliar rango, lote concreto, o `REPORTING_CERT_ALLOW_EMPTY=1` |

## Tests unitarios (CI)

```bash
npx vitest run src/modules/reporting --project node
```

Incluye contrato catálogo ↔ providers y validaciones del handler de export.