# TC-ERP — Aplicación OOB en stack Hardening verify (no revertida)

## Hecho

Durante certificación RC1 **PARTIAL** en el stack compartido `tc-erp-isolated-verify` (`127.0.0.1:54331` / `54332`), el ledger registraba la versión **311** como `311_sh01_lab_station_device_auth.sql` (rama Hardening), no el SQL CAC.

Para desbloquear pruebas SQL/HTTP sin `db reset` del verify stack, se aplicó **fuera del ledger**:

```text
psql -f supabase/migrations/311_cac_classify_structured_total_rejection.sql
→ CREATE OR REPLACE FUNCTION public.classify_equipment_batch_tx ...
```

(Archivo desde commit RC1; renombrado posteriormente a `312_cac_...` en rama CAC.)

## Impacto

| Área | Impacto |
|------|---------|
| Ledger verify | Sigue mostrando 311 = Hardening; la definición **efectiva** del RPC puede incluir comportamiento CAC OOB |
| Reproducibilidad CAC | **No válida** en verify; usar stack `tc-erp-isolated-cac` (54431/54432) |
| Certificación seguridad Hardening | Futuras corridas que asuman paridad ledger ↔ `pg_proc` pueden ver **deriva** hasta revertir OOB o resetear verify con autorización |
| Datos | Sin DELETE/reset del stack verify (restricción RC1) |

## Política RC1

- **No revertir automáticamente** la OOB sin aprobación explícita.
- Certificación RC1 **oficial** migra al stack CAC limpio (`npm run supabase:cac-isolated:reset`).
- Documentar en informes Hardening que verify puede estar **ledger-dirty** respecto al RPC classify hasta acción operativa.

## Siguiente paso operativo (fuera RC1)

Opciones (requieren OK explícito): `db reset` verify desde rama Hardening pura, o `CREATE OR REPLACE` desde migración Hardening canónica si existe parche de classify allí.