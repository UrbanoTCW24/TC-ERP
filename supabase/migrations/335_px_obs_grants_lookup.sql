-- PX-OBS-001: GRANTs tras redefinir RPCs en 325/333; lookup SAP prioriza catálogo Obsoleto.

CREATE OR REPLACE FUNCTION public.sap_g985_lookup_serial(p_serial_normalized text)
RETURNS TABLE (
  serial_normalized text,
  material text,
  valuation text,
  snapshot_job_id uuid
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
  SELECT h.serial_normalized, h.material, h.valuation, h.snapshot_job_id
  FROM (
    SELECT c.serial_normalized, c.material, c.valuation, NULL::uuid AS snapshot_job_id, 1 AS pri
    FROM public.sap_obsolete_serial_catalog c
    WHERE c.serial_normalized = p_serial_normalized
    UNION ALL
    SELECT i.serial_normalized, i.material, i.valuation, i.snapshot_job_id, 2 AS pri
    FROM public.sap_g985_serial_inventory i
    WHERE i.serial_normalized = p_serial_normalized
      AND EXISTS (
        SELECT 1
        FROM public.service_orders so
        WHERE public.normalize_equipment_serial(so.main_serial) = p_serial_normalized
          AND coalesce(so.sap_integration_status, '') = 'Obsoleto'
      )
  ) h
  ORDER BY h.pri
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.sap_g985_lookup_serial(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.sap_g985_lookup_serial(text) TO authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.finalize_px_reception_prep_one_box_tx(uuid, integer)
  TO authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.finalize_px_reception_batch_tx(uuid, integer, text, uuid, text, integer)
  TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';