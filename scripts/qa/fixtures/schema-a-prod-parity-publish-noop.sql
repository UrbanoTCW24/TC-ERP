-- QA perfil A (prod sin publicación PX): no-op del snapshot G985 para certificar cruce clásico.
CREATE OR REPLACE FUNCTION public.sap_g985_publish_inventory_snapshot(p_job_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_job_id IS NULL THEN
    RAISE EXCEPTION 'JOB_ID_REQUIRED';
  END IF;
  -- Prod (290+307) no publica sap_g985_serial_inventory.
  RETURN;
END;
$$;