-- PX-OBS-001: replace_sap_obsolete_catalog_tx — DELETE con WHERE (capa Postgres/Supabase)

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

  IF EXISTS (
    SELECT 1
    FROM (
      SELECT
        public.normalize_equipment_serial(trim(coalesce(elem->>'serial', ''))) AS norm,
        count(DISTINCT (coalesce(trim(elem->>'material'), ''), coalesce(trim(elem->>'valuation'), ''))) AS variants
      FROM jsonb_array_elements(p_items) AS elem
      WHERE public.normalize_equipment_serial(trim(coalesce(elem->>'serial', ''))) IS NOT NULL
        AND public.normalize_equipment_serial(trim(coalesce(elem->>'serial', ''))) <> ''
      GROUP BY 1
      HAVING count(DISTINCT (coalesce(trim(elem->>'material'), ''), coalesce(trim(elem->>'valuation'), ''))) > 1
    ) conflicts
  ) THEN
    RAISE EXCEPTION 'CATALOG_DUPLICATE_CONFLICT: Serie repetida con material o valoración distinta.';
  END IF;

  INSERT INTO public.sap_obsolete_catalog_uploads (file_name, row_count, unique_serials, uploaded_by)
  VALUES (v_name, 0, 0, p_uploaded_by)
  RETURNING id INTO v_upload_id;

  DELETE FROM public.sap_obsolete_serial_catalog WHERE true;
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