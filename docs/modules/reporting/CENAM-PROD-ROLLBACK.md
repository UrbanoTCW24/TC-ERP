# CENAM — rollback productivo (solo con GO)

Aplicar **solo** con GO y ventana PITR.

**Orden aplicado en prod (objetivo):** `243` → `244` → `344` → `345` → `346`.

**Rollback total** (elimina CENAM ETL y helpers exclusivos):

```sql
BEGIN;

DROP FUNCTION IF EXISTS public.get_cenam_report_snapshot(int, text, int, int);
DROP FUNCTION IF EXISTS public.refresh_cenam_report_snapshot(int, text, int);
DROP TABLE IF EXISTS public.cenam_report_snapshot;

DROP FUNCTION IF EXISTS public.resolve_cat_repair_labels(text[]);
DROP FUNCTION IF EXISTS public.resolve_cat_diagnostic_labels(uuid[]);
DROP FUNCTION IF EXISTS public.cenam_sap_brief_text(text, text);
-- normalize_report_tech_name puede ser compartida; no eliminar si otros reportes la usan.

NOTIFY pgrst, 'reload schema';

COMMIT;
```

Verificar post-rollback: el proveedor `CENAM_REFURBISHED` vuelve a indicar aplicar migración 243 (comportamiento esperado).