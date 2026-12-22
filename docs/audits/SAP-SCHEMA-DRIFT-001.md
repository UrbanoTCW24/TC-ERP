# SAP-SCHEMA-DRIFT-001 — Git vs producción (solo lectura)

**Fecha:** 2026-12-22  
**Proyecto Supabase productivo:** `gpvocfptmsskgfpacadl`  
**Alcance:** documentar desvío de esquema SAP/G985. Sin migraciones, sin repair, sin escritura en prod.

## Resumen

Productivo aplica únicamente la base SAP **`290`** y el parche de rendimiento **`307`**. El repositorio contiene además **`319`**, **`325`**, **`333`**, **`326`** y **`335`**, que introducen timeout de `finalize`, snapshot `sap_g985_serial_inventory`, publish/lookup PX-OBS y validaciones obsoletas.

**Impacto inmediato:** PX-OBS-001 y cualquier flujo que dependa de `sap_g985_lookup_serial` o del snapshot publicado **no existe en prod** aunque el código Git ya lo asuma en ramas posteriores.

## Migraciones aplicadas en producción (SAP)

| Versión | Nombre |
|---------|--------|
| `20261203000942` | `290_sap_g985_storage_and_etl_jobs` |
| `20261203195348` | `307_sap_sync_finalize_perf` |

## Migraciones en Git no aplicadas en producción

| Archivo Git | Contenido relevante |
|-------------|---------------------|
| `319_sap_job_finalize_etl_statement_timeout.sql` | `statement_timeout` 300s en `sap_job_finalize_etl` |
| `325_px_obsolete_sap_validation.sql` | `sap_g985_serial_inventory`, `sap_g985_publish_inventory_snapshot`, lookup, redefine finalize |
| `333_px_obs_corrections.sql` | Ajustes publish / validación duplicados |
| `326_sap_obsolete_catalog_upload.sql` | Catálogo obsoleto upload |
| `335_px_obs_grants_lookup.sql` | Grants lookup |

**Nota:** `319` puede existir como archivo **untracked** en el árbol principal; no está en `e27e4cd` ni en prod.

## Funciones y tablas efectivas

| Objeto | Producción | Git (post-325) |
|--------|------------|----------------|
| `sap_import_jobs` | Sí | Sí |
| `sap_import_staging` | PK `(job_id, serial_normalized)` | Igual hasta G3 RAW |
| `sap_job_stage_batch` | Sí (~1.9k chars) | Redefinido en 325 |
| `sap_job_finalize_etl` | Sí (~11.8k); sin timeout fn-level; sin publish | Timeout 300s + publish snapshot |
| `sap_g985_serial_inventory` | **No** | Sí |
| `sap_g985_publish_inventory_snapshot` | **No** | Sí |
| `sap_g985_lookup_serial` | **No** | Sí |
| Bucket `sap-imports` | Privado, 50 MiB | Alineado |
| Storage policies | INSERT/SELECT/UPDATE/DELETE | Igual |

## Dependencias transitivas

| Módulo | Dependencia del drift |
|--------|------------------------|
| **PX-OBS-001** | `sap_g985_lookup_serial` y snapshot en 325+ |
| **Integración SAP (ETL)** | `finalize` sin 300s en prod → riesgo 57014 en jobs grandes |
| **G985 catálogo activo** | Publish/TRUNCATE en Git no ejecutable en prod sin 325 |
| **G1 transferencia** | Solo requiere **290** (jobs + bucket) — **no bloqueado** por drift |

## Riesgos de aplicar fuera de orden

1. **`325` antes de validar 307:** redefine `sap_job_finalize_etl` sobre la versión ya parcheada por 307 — coherente si 307 ya está aplicada (prod OK).
2. **`333` sin `325`:** falla por objetos inexistentes.
3. **`335` sin lookup de 325:** grants sobre función ausente.
4. **Aplicar solo `319` en prod:** alivia timeout sin snapshot PX; no activa lookup.

## Plan preliminar de certificación y rollback

1. **Certificar en staging/QA aislado** con cadena completa de migraciones del repo (sin prod).
2. **Ventana en prod:** aplicar `319` → `325` → `333` → `335` en orden, con backup lógico y punto de restauración Supabase.
3. **Rollback:** restaurar snapshot BD o revertir migraciones inversas diseñadas (no ejecutadas en G1); el snapshot G985 en prod hoy **no existe**, por lo que el rollback de 325 sería principalmente `DROP` controlado de objetos nuevos si fallara la transacción.
4. **No usar `migration repair`** para ocultar versiones no aplicadas.

## Evidencia

- Consultas MCP `list_migrations` / `execute_sql` read-only el 2026-12-22.
- Auditoría gate: [SAP-G985-IMPORT-001.md](./SAP-G985-IMPORT-001.md).