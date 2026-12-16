-- =============================================================================
-- PX-OBS-001 corrective — prediag bypass, prep OBSOLETO, SAP snapshot dedupe,
-- guard destino recepción PX (sin debilitar RLS).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- OBS-VAL-001: Pre-diagnóstico no aplica a recepciones OBSOLETE
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.px_reception_prediag_readiness(p_reception_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  v_destination text;
  v_missing integer;
  v_sample text[];
BEGIN
  SELECT coalesce(r.inventory_destination, 'CENTRAL')
  INTO v_destination
  FROM public.receptions r
  WHERE r.id = p_reception_id;

  IF coalesce(v_destination, 'CENTRAL') = 'OBSOLETE' THEN
    RETURN jsonb_build_object(
      'missing_count', 0,
      'sample_serials', '[]'::jsonb,
      'ok', true
    );
  END IF;

  v_missing := public.px_count_active_equipment_missing_prediag(p_reception_id, NULL);

  IF v_missing > 0 THEN
    SELECT coalesce(array_agg(s.main_serial ORDER BY s.captured_at, s.id), ARRAY[]::text[])
    INTO v_sample
    FROM (
      SELECT e.main_serial, e.captured_at, e.id
      FROM public.px_reception_equipment e
      WHERE e.reception_id = p_reception_id
        AND e.capture_status = 'active'
        AND NOT EXISTS (
          SELECT 1 FROM public.px_equipment_prediagnosticos p WHERE p.equipment_id = e.id
        )
      ORDER BY e.captured_at, e.id
      LIMIT 5
    ) s;
  ELSE
    v_sample := ARRAY[]::text[];
  END IF;

  RETURN jsonb_build_object(
    'missing_count', v_missing,
    'sample_serials', to_jsonb(v_sample),
    'ok', v_missing = 0
  );
END;
$$;

-- -----------------------------------------------------------------------------
-- OBS-VAL-002: Prep por caja respeta inventory_destination (OBSOLETO vs CENTRAL)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.finalize_px_reception_prep_one_box_tx(
  p_reception_id uuid,
  p_expected_version integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET statement_timeout = '120s'
SET lock_timeout = '10s'
AS $$
DECLARE
  v_rec public.receptions%ROWTYPE;
  v_box_id uuid;
  v_new_box_code text;
  v_attempts integer := 0;
  v_remaining integer := 0;
  v_target_rack text;
BEGIN
  PERFORM public.app_assert_any_role('admin', 'supervisor', 'receptor_px', 'receptor_cac');
  SELECT * INTO v_rec FROM public.receptions WHERE id = p_reception_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Recepción no encontrada.';
  END IF;

  v_target_rack := CASE
    WHEN coalesce(v_rec.inventory_destination, 'CENTRAL') = 'OBSOLETE' THEN 'OBSOLETO'
    ELSE 'BODEGA_CENTRAL'
  END;

  IF upper(coalesce(v_rec.status, '')) = 'CLASIFICADA' THEN
    RETURN jsonb_build_object('phase', 'done', 'already_finalized', true);
  END IF;

  IF upper(coalesce(v_rec.status, '')) NOT IN ('EN_PROCESO', 'LISTA_PARA_FINALIZAR', 'FINALIZANDO') THEN
    RAISE EXCEPTION 'INVALID_STATE: Estado % no permite preparar.', v_rec.status;
  END IF;

  IF upper(coalesce(v_rec.status, '')) IN ('EN_PROCESO', 'LISTA_PARA_FINALIZAR')
     AND v_rec.version IS NOT NULL
     AND v_rec.version <> p_expected_version THEN
    RAISE EXCEPTION 'VERSION_CONFLICT: La recepción fue modificada por otro usuario.';
  END IF;

  SELECT b.id INTO v_box_id
  FROM public.boxes b
  WHERE b.reception_id = p_reception_id
    AND coalesce(b.rack_location, 'PX_CAPTURA') NOT IN ('ELIMINADO', 'DESPACHO', v_target_rack)
    AND EXISTS (
      SELECT 1 FROM public.px_reception_equipment e
      WHERE e.box_id = b.id AND e.capture_status = 'active'
    )
  ORDER BY b.created_at
  LIMIT 1;

  IF NOT FOUND THEN
    IF upper(coalesce(v_rec.status, '')) <> 'FINALIZANDO' THEN
      UPDATE public.receptions SET status = 'FINALIZANDO'
      WHERE id = p_reception_id
        AND upper(coalesce(status, '')) IN ('EN_PROCESO', 'LISTA_PARA_FINALIZAR');
    END IF;

    RETURN jsonb_build_object(
      'phase', 'prepared',
      'reception_id', p_reception_id,
      'boxes_remaining', 0,
      'box_code', NULL,
      'next', 'Ejecute finalize_px_reception_batch_tx'
    );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.boxes
    WHERE id = v_box_id AND status::text IN ('cerrada', 'closed')
  ) THEN
    RAISE EXCEPTION 'BOX_NOT_CLOSED: Caja % no está cerrada.', v_box_id;
  END IF;

  LOOP
    v_attempts := v_attempts + 1;
    IF v_attempts > 50 THEN
      RAISE EXCEPTION 'BOX_CODE_EXHAUSTED: No se pudo asignar código único tras 50 intentos.';
    END IF;

    v_new_box_code := public.next_box_code();
    BEGIN
      UPDATE public.boxes SET
        box_code = v_new_box_code,
        rack_location = v_target_rack,
        status = 'closed'::public.box_status,
        capacity = coalesce(declared_quantity, capacity, 0),
        closed_at = now()
      WHERE id = v_box_id;
      EXIT;
    EXCEPTION WHEN unique_violation THEN
      NULL;
    END;
  END LOOP;

  SELECT count(*)::integer INTO v_remaining
  FROM public.boxes b
  WHERE b.reception_id = p_reception_id
    AND coalesce(b.rack_location, 'PX_CAPTURA') NOT IN ('ELIMINADO', 'DESPACHO', v_target_rack)
    AND EXISTS (
      SELECT 1 FROM public.px_reception_equipment e
      WHERE e.box_id = b.id AND e.capture_status = 'active'
    );

  IF v_remaining = 0 THEN
    UPDATE public.receptions SET status = 'FINALIZANDO'
    WHERE id = p_reception_id
      AND upper(coalesce(status, '')) IN ('EN_PROCESO', 'LISTA_PARA_FINALIZAR');
  END IF;

  RETURN jsonb_build_object(
    'phase', CASE WHEN v_remaining = 0 THEN 'prepared' ELSE 'preparing' END,
    'reception_id', p_reception_id,
    'box_code', v_new_box_code,
    'boxes_remaining', v_remaining,
    'target_rack', v_target_rack,
    'next', CASE WHEN v_remaining = 0 THEN 'Ejecute finalize_px_reception_batch_tx' ELSE 'Ejecute de nuevo prep_one_box' END
  );
END;
$$;

-- -----------------------------------------------------------------------------
-- OBS-VAL-003: Publicación G985 con dedupe y rechazo de conflictos material/valoración
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sap_g985_publish_inventory_snapshot(p_job_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
BEGIN
  IF p_job_id IS NULL THEN
    RAISE EXCEPTION 'JOB_ID_REQUIRED';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.sap_import_staging s WHERE s.job_id = p_job_id) THEN
    RETURN;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.sap_import_staging stg
    WHERE stg.job_id = p_job_id
      AND stg.serial_normalized IS NOT NULL
      AND stg.serial_normalized <> ''
    GROUP BY stg.serial_normalized
    HAVING count(DISTINCT (coalesce(stg.material, ''), coalesce(stg.valuation, ''))) > 1
  ) THEN
    RAISE EXCEPTION 'SAP_SNAPSHOT_DUPLICATE_CONFLICT: Serie repetida con material o valoración distinta en el mismo job.';
  END IF;

  TRUNCATE TABLE public.sap_g985_serial_inventory;

  INSERT INTO public.sap_g985_serial_inventory (
    serial_normalized, material, valuation, snapshot_job_id, snapshotted_at
  )
  SELECT DISTINCT ON (stg.serial_normalized)
    stg.serial_normalized,
    stg.material,
    stg.valuation,
    p_job_id,
    now()
  FROM public.sap_import_staging stg
  WHERE stg.job_id = p_job_id
    AND stg.serial_normalized IS NOT NULL
    AND stg.serial_normalized <> ''
  ORDER BY stg.serial_normalized, stg.id;

  ANALYZE public.sap_g985_serial_inventory;
END;
$$;

-- -----------------------------------------------------------------------------
-- OBS-VAL-004: Bloquear PATCH directo de inventory_destination en PX
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trg_receptions_px_destination_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
BEGIN
  IF TG_OP <> 'UPDATE' OR NEW.source IS DISTINCT FROM 'px' THEN
    RETURN NEW;
  END IF;

  IF NEW.inventory_destination IS DISTINCT FROM OLD.inventory_destination
     OR NEW.inventory_destination_selected IS DISTINCT FROM OLD.inventory_destination_selected THEN
    IF current_setting('app.px_allow_inventory_destination_write', true) IS DISTINCT FROM '1' THEN
      RAISE EXCEPTION 'DIRECT_DESTINATION_FORBIDDEN: Use set_px_reception_destination_tx.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_receptions_px_destination_guard ON public.receptions;
CREATE TRIGGER trg_receptions_px_destination_guard
  BEFORE UPDATE OF inventory_destination, inventory_destination_selected
  ON public.receptions
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_receptions_px_destination_guard();

CREATE OR REPLACE FUNCTION public.set_px_reception_destination_tx(
  p_reception_id uuid,
  p_inventory_destination text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_rec public.receptions%ROWTYPE;
  v_destination text := upper(trim(coalesce(p_inventory_destination, '')));
  v_equipment_count integer := 0;
BEGIN
  PERFORM set_config('app.px_allow_inventory_destination_write', '1', true);
  PERFORM public.app_assert_any_role('admin', 'supervisor', 'receptor_px', 'receptor_cac');

  IF v_destination NOT IN ('CENTRAL', 'OBSOLETE') THEN
    RAISE EXCEPTION 'INVALID_DESTINATION: Seleccione Vigentes u Obsoletos.';
  END IF;

  SELECT * INTO v_rec
  FROM public.receptions
  WHERE id = p_reception_id AND source = 'px'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Recepción PX no encontrada.';
  END IF;

  SELECT count(*)::integer INTO v_equipment_count
  FROM public.px_reception_equipment
  WHERE reception_id = p_reception_id
    AND capture_status IN ('active', 'promoted');

  IF v_equipment_count > 0
     AND v_rec.inventory_destination IS DISTINCT FROM v_destination THEN
    RAISE EXCEPTION 'DESTINATION_LOCKED: La clasificación no puede cambiar después del primer pistoleo.';
  END IF;

  IF v_equipment_count > 0 THEN
    RETURN jsonb_build_object(
      'reception_id', v_rec.id,
      'inventory_destination', v_rec.inventory_destination,
      'locked', true
    );
  END IF;

  IF v_rec.inventory_destination_selected
     AND v_rec.inventory_destination IS DISTINCT FROM v_destination THEN
    RAISE EXCEPTION 'DESTINATION_MISMATCH: La recepción activa ya fue clasificada con otro destino.';
  END IF;

  UPDATE public.receptions
  SET inventory_destination = v_destination,
      inventory_destination_selected = true,
      version = coalesce(version, 1) + 1
  WHERE id = p_reception_id
  RETURNING * INTO v_rec;

  RETURN jsonb_build_object(
    'reception_id', v_rec.id,
    'inventory_destination', v_rec.inventory_destination,
    'locked', false,
    'version', v_rec.version
  );
END;
$$;

-- Catálogo obsoleto: rechazar filas con la misma serie y atributos distintos (OBS-VAL-003)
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

NOTIFY pgrst, 'reload schema';