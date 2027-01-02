-- =============================================================================
-- 353 — RLS y mínimo privilegio en public.dispatch_pallet_rpc_idempotency
-- =============================================================================
-- Cierra hallazgo crítico Supabase Security Advisor 0013 (rls_disabled_in_public)
-- sobre public.dispatch_pallet_rpc_idempotency (introducida en 341 sin RLS).
--
-- Acceso esperado:
--   - Solo interno desde RPCs transaccionales SECURITY DEFINER dispatch_pallet_*_tx
--     (owner postgres) y mantenimiento/administración service_role.
--   - Sin acceso directo vía PostgREST para anon ni authenticated (0 policies).
--   - Revoca EXECUTE directo de helpers internos SECURITY DEFINER
--     (dispatch_pallet_idempotency_get/put, dispatch_pallet_log_event) para
--     anon/authenticated y revoca EXECUTE de anon en dispatch_pallet_*_tx.
-- =============================================================================

DO $$
DECLARE
  has_anon boolean := EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon');
  has_auth boolean := EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated');
  has_srv  boolean := EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role');
  fn text;
BEGIN
  IF to_regclass('public.dispatch_pallet_rpc_idempotency') IS NOT NULL THEN
    ALTER TABLE public.dispatch_pallet_rpc_idempotency ENABLE ROW LEVEL SECURITY;

    REVOKE ALL ON TABLE public.dispatch_pallet_rpc_idempotency FROM PUBLIC;
    IF has_anon THEN
      REVOKE ALL ON TABLE public.dispatch_pallet_rpc_idempotency FROM anon;
    END IF;
    IF has_auth THEN
      REVOKE ALL ON TABLE public.dispatch_pallet_rpc_idempotency FROM authenticated;
    END IF;
    IF has_srv THEN
      GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.dispatch_pallet_rpc_idempotency TO service_role;
    END IF;
  END IF;

  -- Helpers internos SECURITY DEFINER: solo invocables desde otros RPCs owner postgres o service_role
  FOREACH fn IN ARRAY ARRAY[
    'dispatch_pallet_idempotency_get(uuid)',
    'dispatch_pallet_idempotency_put(uuid,text,uuid,jsonb)',
    'dispatch_pallet_log_event(uuid,text,uuid,jsonb)'
  ] LOOP
    IF to_regprocedure('public.' || fn) IS NOT NULL THEN
      EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', fn);
      IF has_anon THEN
        EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM anon', fn);
      END IF;
      IF has_auth THEN
        EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM authenticated', fn);
      END IF;
      IF has_srv THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', fn);
      END IF;
    END IF;
  END LOOP;

  -- RPCs operativos de tarima: revocar EXECUTE explícito de anon (default privileges de Supabase)
  IF has_anon THEN
    FOREACH fn IN ARRAY ARRAY[
      'dispatch_pallet_open_tx(uuid,text,uuid,integer,uuid)',
      'dispatch_pallet_confirm_criteria_tx(uuid,text,text,uuid,uuid,uuid,uuid,uuid)',
      'dispatch_pallet_scan_add_tx(uuid,text,uuid,uuid)',
      'dispatch_pallet_remove_tx(uuid,uuid,text,uuid,uuid)',
      'dispatch_pallet_close_tx(uuid,uuid,uuid)',
      'dispatch_pallet_check_sap_drift_tx(uuid)',
      'dispatch_pallet_clear_revalidation_tx(uuid,uuid,text,jsonb,uuid)',
      'dispatch_pallet_link_outbound_tx(uuid,uuid,uuid,uuid)',
      'dispatch_pallet_unlink_outbound_tx(uuid,uuid,text,uuid)',
      'dispatch_pallet_reopen_tx(uuid,uuid,text,uuid)',
      'dispatch_pallet_cancel_tx(uuid,uuid,text,uuid)',
      'dispatch_pallet_dispatch_tx(uuid,text,text,uuid,text,uuid,uuid)'
    ] LOOP
      IF to_regprocedure('public.' || fn) IS NOT NULL THEN
        EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM anon', fn);
      END IF;
    END LOOP;
  END IF;
END $$;

COMMENT ON TABLE public.dispatch_pallet_rpc_idempotency IS
  '353: Tabla interna de idempotencia RPC tarimas; RLS activo sin policies browser (acceso vía SECURITY DEFINER / service_role).';

NOTIFY pgrst, 'reload schema';
