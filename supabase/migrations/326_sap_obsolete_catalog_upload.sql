-- Catálogo SAP reducido para Recepción PX Obsoletos (sin depender del G985 completo en integración).

CREATE TABLE IF NOT EXISTS public.sap_obsolete_catalog_uploads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  file_name text NOT NULL,
  row_count integer NOT NULL DEFAULT 0,
  unique_serials integer NOT NULL DEFAULT 0,
  uploaded_by uuid NOT NULL,
  uploaded_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.sap_obsolete_serial_catalog (
  serial_normalized text PRIMARY KEY,
  material text,
  valuation text,
  upload_id uuid NOT NULL REFERENCES public.sap_obsolete_catalog_uploads(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_sap_obsolete_serial_catalog_upload
  ON public.sap_obsolete_serial_catalog (upload_id);

ALTER TABLE public.sap_obsolete_catalog_uploads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sap_obsolete_serial_catalog ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sap_obsolete_catalog_uploads FORCE ROW LEVEL SECURITY;
ALTER TABLE public.sap_obsolete_serial_catalog FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.sap_obsolete_catalog_uploads FROM PUBLIC, anon;
REVOKE ALL ON TABLE public.sap_obsolete_serial_catalog FROM PUBLIC, anon;
GRANT SELECT ON TABLE public.sap_obsolete_catalog_uploads TO authenticated;
GRANT SELECT ON TABLE public.sap_obsolete_serial_catalog TO authenticated;
GRANT ALL ON TABLE public.sap_obsolete_catalog_uploads TO service_role;
GRANT ALL ON TABLE public.sap_obsolete_serial_catalog TO service_role;

DROP POLICY IF EXISTS sap_obsolete_catalog_uploads_select ON public.sap_obsolete_catalog_uploads;
CREATE POLICY sap_obsolete_catalog_uploads_select
  ON public.sap_obsolete_catalog_uploads FOR SELECT TO authenticated
  USING (
    uploaded_by = (SELECT auth.uid())
    OR EXISTS (
      SELECT 1 FROM public.user_roles ur
      WHERE ur.user_id = (SELECT auth.uid())
        AND ur.role::text IN ('admin', 'supervisor', 'bodega', 'receptor_px')
    )
  );

COMMENT ON TABLE public.sap_obsolete_serial_catalog IS
  'Lista SAP obsoleta cargada desde Bodega de Obsoleto (PX-OBS). Cruce por serial_normalized.';

CREATE OR REPLACE FUNCTION public.replace_sap_obsolete_catalog_tx(
  p_items jsonb,
  p_file_name text,
  p_uploaded_by uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  v_upload_id uuid;
  v_rows integer := 0;
  v_unique integer := 0;
  v_name text := left(trim(coalesce(p_file_name, 'catalogo')), 255);
BEGIN
  PERFORM public.app_assert_any_role('admin', 'supervisor', 'bodega', 'receptor_px');

  IF p_uploaded_by IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED: Usuario obligatorio.';
  END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'EMPTY_CATALOG: El archivo no contiene series válidas.';
  END IF;
  IF jsonb_array_length(p_items) > 250000 THEN
    RAISE EXCEPTION 'CATALOG_TOO_LARGE: Máximo 250000 filas por carga.';
  END IF;

  INSERT INTO public.sap_obsolete_catalog_uploads (file_name, row_count, unique_serials, uploaded_by)
  VALUES (v_name, 0, 0, p_uploaded_by)
  RETURNING id INTO v_upload_id;

  DELETE FROM public.sap_obsolete_serial_catalog;
  DELETE FROM public.sap_obsolete_catalog_uploads
  WHERE id IS DISTINCT FROM v_upload_id;

  INSERT INTO public.sap_obsolete_serial_catalog (serial_normalized, material, valuation, upload_id)
  SELECT
    x.serial_normalized,
    NULLIF(trim(x.material), ''),
    NULLIF(trim(x.valuation), ''),
    v_upload_id
  FROM (
    SELECT DISTINCT ON (norm)
      norm AS serial_normalized,
      elem->>'material' AS material,
      elem->>'valuation' AS valuation
    FROM jsonb_array_elements(p_items) AS elem
    CROSS JOIN LATERAL (
      SELECT public.normalize_equipment_serial(trim(coalesce(elem->>'serial', ''))) AS norm
    ) n
    WHERE n.norm IS NOT NULL AND n.norm <> ''
      AND public.is_valid_equipment_serial(trim(coalesce(elem->>'serial', '')))
    ORDER BY norm
  ) x;

  GET DIAGNOSTICS v_unique = ROW_COUNT;
  v_rows := jsonb_array_length(p_items);

  UPDATE public.sap_obsolete_catalog_uploads
  SET row_count = v_rows, unique_serials = v_unique
  WHERE id = v_upload_id;

  INSERT INTO public.erp_audit_logs(module, table_name, record_id, action, user_id, new_values)
  VALUES (
    'bodega_obsoleto',
    'sap_obsolete_serial_catalog',
    v_upload_id::text,
    'SAP_OBSOLETE_CATALOG_UPLOAD',
    p_uploaded_by,
    jsonb_build_object(
      'file_name', v_name,
      'row_count', v_rows,
      'unique_serials', v_unique
    )
  );

  ANALYZE public.sap_obsolete_serial_catalog;

  RETURN jsonb_build_object(
    'upload_id', v_upload_id,
    'file_name', v_name,
    'row_count', v_rows,
    'unique_serials', v_unique
  );
END;
$$;

REVOKE ALL ON FUNCTION public.replace_sap_obsolete_catalog_tx(jsonb, text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.replace_sap_obsolete_catalog_tx(jsonb, text, uuid)
  TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.sap_g985_inventory_is_ready()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
  SELECT EXISTS (SELECT 1 FROM public.sap_g985_serial_inventory LIMIT 1)
      OR EXISTS (SELECT 1 FROM public.sap_obsolete_serial_catalog LIMIT 1);
$$;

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

CREATE OR REPLACE FUNCTION public.sap_obsolete_catalog_stats()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
  SELECT coalesce(
    (
      SELECT jsonb_build_object(
        'catalog_serials', (SELECT count(*)::integer FROM public.sap_obsolete_serial_catalog),
        'g985_serials', (SELECT count(*)::integer FROM public.sap_g985_serial_inventory),
        'last_upload', (
          SELECT jsonb_build_object(
            'id', u.id,
            'file_name', u.file_name,
            'unique_serials', u.unique_serials,
            'uploaded_at', u.uploaded_at
          )
          FROM public.sap_obsolete_catalog_uploads u
          ORDER BY u.uploaded_at DESC
          LIMIT 1
        )
      )
    ),
    jsonb_build_object('catalog_serials', 0, 'g985_serials', 0, 'last_upload', null)
  );
$$;

REVOKE ALL ON FUNCTION public.sap_obsolete_catalog_stats() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.sap_obsolete_catalog_stats() TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';