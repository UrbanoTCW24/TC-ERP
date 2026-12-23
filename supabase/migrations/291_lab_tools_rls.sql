-- =============================================================================
-- 291: RLS en public.lab_tools (linter 0013 rls_disabled_in_public)
-- =============================================================================
-- OWNERSHIP: objeto **Lab** (estaciones TOOL-xxx), no módulo ERP operativo.
-- Aplicar solo tras confirmación equipo Lab (grants, heartbeat anon RPC).
-- NO considerada aplicada en prod (gpvocfptmsskgfpacadl) hasta ventana aprobada.
--
-- Contexto: inventario de estaciones/lab usado por register_or_update_tool
-- (SECURITY DEFINER). La tabla puede existir en prod compartido pero no está
-- en migraciones históricas TC-ERP; sin RLS + GRANT a anon permite acceso
-- directo vía PostgREST.
-- Flujo soportado tras este cambio: mutación solo vía RPC register_or_update_tool;
-- lectura admin opcional con app_is_admin().
-- =============================================================================

DO $$
BEGIN
  IF to_regclass('public.lab_tools') IS NULL THEN
    RAISE NOTICE '291: public.lab_tools no existe; omitiendo.';
    RETURN;
  END IF;

  ALTER TABLE public.lab_tools ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.lab_tools FORCE ROW LEVEL SECURITY;

  REVOKE ALL ON TABLE public.lab_tools FROM PUBLIC, anon, authenticated;
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.lab_tools TO service_role;

  DROP POLICY IF EXISTS lab_tools_admin_select ON public.lab_tools;
  CREATE POLICY lab_tools_admin_select
    ON public.lab_tools
    FOR SELECT
    TO authenticated
  USING (public.app_is_admin());
END
$$;

-- Grants del RPC solo si existe en el esquema (p. ej. prod Lab); entornos sin RPC omiten.
DO $$
BEGIN
  IF to_regprocedure('public.register_or_update_tool(text, text, text, text)') IS NULL THEN
    RAISE NOTICE '291: register_or_update_tool no existe; omitiendo grants.';
    RETURN;
  END IF;
  REVOKE ALL ON FUNCTION public.register_or_update_tool(text, text, text, text) FROM PUBLIC;
  EXECUTE $grant$
    GRANT EXECUTE ON FUNCTION public.register_or_update_tool(text, text, text, text)
      TO anon, authenticated, service_role
  $grant$;
END
$$;
