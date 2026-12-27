-- Verificación QA aislado: 337/338 (repo; en QA pueden figurar como 245/246 si se aplicaron antes del renumber).
\pset pager off

SELECT has_table_privilege('authenticated', 'public.cenam_report_snapshot', 'SELECT') AS auth_can_select_snapshot,
       has_table_privilege('anon', 'public.cenam_report_snapshot', 'SELECT') AS anon_can_select_snapshot;

SELECT pol.polname, pol.polcmd, pol.polroles::regrole[]
FROM pg_policy pol
JOIN pg_class cls ON cls.oid = pol.polrelid
WHERE cls.relname = 'cenam_report_snapshot';

SELECT proname,
       pg_get_function_identity_arguments(p.oid) AS args
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND proname IN ('refresh_cenam_report_snapshot', 'get_cenam_report_snapshot')
ORDER BY 1;

SELECT pg_get_functiondef(p.oid) LIKE '%r.source = ''px''::public.reception_source%' AS refresh_246_px_enum_fix
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND proname = 'refresh_cenam_report_snapshot';