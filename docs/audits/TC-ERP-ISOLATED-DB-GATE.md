# Gate base aislada (`supabase:isolated:reset`)

**Comando:** `npm run supabase:isolated:reset` → `scripts/supabase-isolated-reset.ps1`  
**Puerto:** `54332` (`supabase/isolated/config.toml`). **No** toca `tc-erp-local` (54322) ni remoto.

## Dependencia `normalize_equipment_serial(text)`

| Archivo | Rol |
|---------|-----|
| `supabase/migrations/20261022180000_ensure_normalize_equipment_serial.sql` | Puente: define función antes de migraciones `20261022*` que la invocan |
| Migraciones posteriores `273`/`274` | Definición canónica extendida (si aplica en orden) |

**Fallo típico:** `function public.normalize_equipment_serial(text) does not exist` al aplicar una migración intermedia que llama la función **antes** de que exista el bridge `20261022180000`.

**Regla:** no reescribir migraciones ya aplicadas en prod; el bridge es la vía aprobada para reproducibilidad local.

## Evidencia

Tras cada ejecución del gate, registrar en este doc o en el informe de release:

- Exit code del script
- Últimas ~30 líneas de `.tmp-isolated-db-reset.log` si falla
- Si `Skipping migration` aparece → el script falla por diseño (migraciones omitidas)

**Última verificación automatizada:** ver informe de implementación 2026-11-10 (sección gate aislado).

## Cadena 290–294 (Fase 1.4 lab gate)

| Migración | Prod / compartido | QA aislado |
|-----------|-------------------|------------|
| `290_sap_g985_storage_and_etl_jobs.sql` | No auditada en prod | Aplica en reset |
| `291_lab_tools_rls.sql` | **No aplicada** (comentario en archivo) | Grants RPC condicionales si `register_or_update_tool` no existe |
| `292_fix_zte_zxv10_iptv_120_series.sql` | Script ops / SQL Editor | **No-op** en seed sin ZTE/IPTV (NOTICE + RETURN) |
| `293_ensure_next_outbound_code.sql` | Según release | Aplica en reset |
| `294_lab_gate_policy_isolated.sql` | **Prohibida** hasta gate explícito | Objetivo Fase 1.4 |

**Regla:** en prod no se reescriben `291`/`292` ya publicadas; en QA el contenido versionado refleja idempotencia segura para reset completo.
