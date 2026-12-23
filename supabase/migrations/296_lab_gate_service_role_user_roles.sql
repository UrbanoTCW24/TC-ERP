-- 296: QA aislado — service_role debe leer user_roles para RBAC API (lab-gate JWT E2E).
-- Sin esto: permission denied for table user_roles en getSupabaseServerClient().
-- **Aplicar solo en stack aislado hasta revisión de grants prod.**

GRANT SELECT ON public.user_roles TO service_role;

NOTIFY pgrst, 'reload schema';