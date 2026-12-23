# SAP-G985-IMPORT-001 — SQL propuesto en G1 (no aplicado)

**Estado:** propuesta. No ejecutar en producción. No forma parte de una migración aplicada.

## Por qué

La migración `290` deja una policy `UPDATE` sobre `storage.objects` del bucket `sap-imports`. Storage exige `INSERT + SELECT + UPDATE` para upsert. El flujo G1 firma la subida con `upsert: false` y el cliente envía `x-upsert: false`. Un cliente autenticado todavía podría intentar sobrescribir un objeto propio si usa upsert por su cuenta.

G1 no aplica este SQL. Se presenta para aprobación antes de cualquier cambio de política.

## SQL propuesto

```sql
-- Endurecer sap-imports: impedir sobrescritura por UPDATE de authenticated.
-- SELECT e INSERT se conservan; la carpeta raíz sigue siendo auth.uid().

DROP POLICY IF EXISTS sap_imports_user_update ON storage.objects;

-- Opcional: impedir borrado arbitrario del objeto de una importación en curso.
-- DROP POLICY IF EXISTS sap_imports_user_delete ON storage.objects;
```

## Organización y centro

`sap_import_jobs` no tiene columnas de organización ni centro. TC-ERP no modela `organization_id` en el esquema revisado. `Centro` es un campo por fila del G985 y se validará en G3.

G1 valida: sesión, rol `admin`/`supervisor`, dueño del job, ruta `{uid}/{jobId}/{archivo}` y bucket privado.

No se propone ALTER TABLE en G1.
