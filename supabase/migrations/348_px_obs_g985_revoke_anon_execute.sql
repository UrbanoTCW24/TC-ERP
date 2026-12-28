-- 348 — PX-OBS-G985: mínimo privilegio en RPC de lookup/preflight (sin EXECUTE para anon).

CREATE OR REPLACE FUNCTION public.sap_g985_px_obsolete_scan_preflight(p_serial text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  v_norm text;
  v_row record;
BEGIN
  PERFORM public.app_assert_any_role('admin', 'supervisor', 'receptor_px', 'receptor_cac');

  IF NOT public.sap_g985_published_inventory_is_ready() THEN
    RETURN jsonb_build_object('outcome', 'inventory_unavailable');
  END IF;
  v_norm := public.normalize_equipment_serial(coalesce(p_serial, ''));
  IF v_norm IS NULL OR v_norm = '' THEN
    RETURN jsonb_build_object('outcome', 'invalid_serial');
  END IF;
  SELECT * INTO v_row FROM public.sap_g985_lookup_serial_for_px_obsolete(v_norm);
  IF NOT FOUND THEN
    RETURN jsonb_build_object('outcome', 'not_found', 'serial_normalized', v_norm);
  END IF;
  RETURN jsonb_build_object(
    'outcome', 'found',
    'serial_normalized', v_row.serial_normalized,
    'material', v_row.material,
    'valuation', v_row.valuation,
    'snapshot_job_id', v_row.snapshot_job_id,
    'snapshotted_at', v_row.snapshotted_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.sap_g985_published_inventory_is_ready() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.sap_g985_lookup_serial_for_px_obsolete(text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.sap_g985_px_obsolete_scan_preflight(text) FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.sap_g985_published_inventory_is_ready() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.sap_g985_lookup_serial_for_px_obsolete(text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.sap_g985_px_obsolete_scan_preflight(text) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';