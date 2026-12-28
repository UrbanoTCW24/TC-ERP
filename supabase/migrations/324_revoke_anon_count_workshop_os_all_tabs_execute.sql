-- 324 — Permisos: count_workshop_os_all_tabs sin EXECUTE para anon
-- No modifica el cuerpo de la 323. La app usa service role vía getWorkshopReadClient().
-- prod tenía grant directo en proacl: anon=X/postgres (previo a REVOKE PUBLIC de 323).
-- Aplicar en prod solo tras autorización explícita.
-- Rollback: GRANT EXECUTE ON FUNCTION public.count_workshop_os_all_tabs() TO anon;

REVOKE EXECUTE ON FUNCTION public.count_workshop_os_all_tabs() FROM anon;
GRANT EXECUTE ON FUNCTION public.count_workshop_os_all_tabs() TO authenticated, service_role;