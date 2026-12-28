-- Verificación post-apply: paquete CENAM 344 → 345 → 346 (prod) / QA manual legacy 245-246 aceptable.
\pset pager off

SELECT has_table_privilege('authenticated', 'public.cenam_report_snapshot', 'SELECT') AS auth_select_snapshot,
       has_table_privilege('anon', 'public.cenam_report_snapshot', 'SELECT') AS anon_select_snapshot;

SELECT pol.polname FROM pg_policy pol
JOIN pg_class cls ON cls.oid = pol.polrelid
WHERE cls.relname = 'cenam_report_snapshot';

SELECT pg_get_functiondef(p.oid) LIKE '%r.source = ''px''::public.reception_source%' AS refresh_345_px_enum_fix
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND proname = 'refresh_cenam_report_snapshot';

SELECT pg_get_functiondef(p.oid) LIKE '%app_can(''Reportes'', ''export'')%' AS refresh_346_reportes_export
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND proname = 'refresh_cenam_report_snapshot';

SELECT pg_get_functiondef(p.oid) LIKE '%app_can(''Reportes'', ''export'')%' AS get_346_reportes_export
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND proname = 'get_cenam_report_snapshot';