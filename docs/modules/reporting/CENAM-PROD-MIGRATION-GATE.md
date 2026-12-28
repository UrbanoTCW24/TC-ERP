# CENAM Refurbished — barrera productiva

## Estado prod (gpvocfptmsskgfpacadl)

- Tabla `cenam_report_snapshot` **no existe**.
- RPC `get_cenam_report_snapshot` / `refresh_cenam_report_snapshot` **no existen**.
- Archivos en repo: `supabase/migrations/243_cenam_report_etl.sql`, `244_cenam_report_sap_fields.sql`.

## Certificación

- Producción: **BLOCKED** hasta GO explícito + respaldo recuperable (PITR).
- QA aislado: aplicar 243 → 244 en orden, ejecutar `refresh_cenam_report_snapshot` para un mes con actividad, luego `REPORTING_CERT_CENAM_MONTH=6 REPORTING_CERT_GO=1 REPORTING_CERT_ONLY=CENAM_REFURBISHED`.

## No hacer sin GO

- `db push` masivo ni reaplicar migraciones renombradas.
- No declarar PASS funcional solo por HTTP 200.