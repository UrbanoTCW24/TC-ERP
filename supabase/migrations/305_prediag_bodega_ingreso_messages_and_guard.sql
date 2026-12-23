-- 305 — Mensajes operativos por serie/equipo y precheck CAC en pistoleo bodega.

CREATE OR REPLACE FUNCTION public.trg_series_cac_ingreso_requires_prediag()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  v_sn text;
BEGIN
  IF TG_OP <> 'UPDATE' OR NEW.service_order_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF lower(coalesce(NEW.current_status::text, '')) = 'in_central_warehouse'
     AND lower(coalesce(OLD.current_status::text, '')) IN (
       'recepcionado_bodega_general',
       'pendiente_ingreso_bodega',
       'in_validation'
     ) THEN
    IF NOT public.service_order_has_operator_prediag(NEW.service_order_id) THEN
      v_sn := coalesce(trim(NEW.serial_number), NEW.id::text);
      RAISE EXCEPTION
        'PREDIAG_REQUIRED_CAC: Serie %: complete el prediagnóstico en Backoffice → Pre-diagnóstico antes de ingresar a Bodega.',
        v_sn;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_px_box_to_bodega_prediag_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  v_missing integer;
  v_sample text;
BEGIN
  IF upper(coalesce(NEW.rack_location, 'PX_CAPTURA')) = 'BODEGA_CENTRAL'
     AND upper(coalesce(OLD.rack_location, 'PX_CAPTURA')) IS DISTINCT FROM 'BODEGA_CENTRAL' THEN
    v_missing := public.px_count_active_equipment_missing_prediag(NEW.reception_id, NEW.id);
    IF v_missing > 0 THEN
      SELECT coalesce(
        (public.px_reception_prediag_readiness(NEW.reception_id)->'sample_serials')::text,
        '[]'
      )
      INTO v_sample;
      RAISE EXCEPTION
        'PREDIAG_REQUIRED: Complete el prediagnóstico en Recepción PX. Faltan % equipo(s). Series pendientes: %.',
        v_missing, v_sample;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.bodega_start_or_append_scan_tx(
  p_box_id uuid,
  p_reception_id uuid,
  p_brand_id uuid,
  p_model_id uuid,
  p_capacity integer,
  p_serial_numbers text[],
  p_rack_location text DEFAULT 'EN_PROCESO'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_box_id uuid := p_box_id;
  v_box_code text;
  v_sn text;
  v_linked integer := 0;
  v_series_ids uuid[] := '{}';
  v_s_id uuid;
  v_operator uuid;
  v_capacity integer := greatest(coalesce(p_capacity, 0), 1);
  v_equipos bigint;
  v_os_id uuid;
  v_status text;
  v_blocked text[] := '{}';
  v_sn_norm text;
BEGIN
  PERFORM public.app_assert_any_role('admin', 'supervisor', 'bodega');

  IF p_reception_id IS NULL THEN
    RAISE EXCEPTION 'RECEPTION_REQUIRED: Falta recepción de origen.';
  END IF;
  IF p_brand_id IS NULL OR p_model_id IS NULL THEN
    RAISE EXCEPTION 'CATALOG_REQUIRED: Marca y modelo son obligatorios.';
  END IF;
  IF p_serial_numbers IS NULL OR array_length(p_serial_numbers, 1) IS NULL THEN
    RAISE EXCEPTION 'SERIES_REQUIRED: Debe escanear al menos una serie.';
  END IF;

  FOREACH v_sn IN ARRAY p_serial_numbers LOOP
    v_sn_norm := upper(trim(v_sn));
    IF v_sn_norm = '' THEN CONTINUE; END IF;

    SELECT s.service_order_id, lower(s.current_status::text)
      INTO v_os_id, v_status
    FROM public.series s
    WHERE upper(trim(s.serial_number)) = v_sn_norm;

    IF v_os_id IS NOT NULL
       AND v_status IN (
         'recepcionado_bodega_general',
         'pendiente_ingreso_bodega',
         'in_validation'
       )
       AND NOT public.service_order_has_operator_prediag(v_os_id) THEN
      v_blocked := array_append(v_blocked, v_sn_norm);
    END IF;
  END LOOP;

  IF coalesce(array_length(v_blocked, 1), 0) > 0 THEN
    RAISE EXCEPTION
      'PREDIAG_REQUIRED_CAC: Serie %: complete el prediagnóstico en Backoffice → Pre-diagnóstico antes de ingresar a Bodega.',
      v_blocked[1];
  END IF;

  BEGIN
    v_operator := auth.uid();
  EXCEPTION WHEN OTHERS THEN
    v_operator := NULL;
  END;

  IF v_box_id IS NULL THEN
    v_box_code := 'TMP-' || replace(gen_random_uuid()::text, '-', '');
    INSERT INTO public.boxes (
      reception_id, box_code, brand_id, model_id, capacity, status, rack_location, assigned_operator_id
    ) VALUES (
      p_reception_id,
      v_box_code,
      p_brand_id,
      p_model_id,
      v_capacity,
      'open',
      coalesce(nullif(trim(p_rack_location), ''), 'EN_PROCESO'),
      v_operator
    )
    RETURNING id INTO v_box_id;
  ELSE
    SELECT b.id, b.box_code
      INTO v_box_id, v_box_code
    FROM public.boxes b
    WHERE b.id = p_box_id
      AND b.status::text = 'open'
      AND (
        upper(coalesce(b.rack_location, '')) = 'EN_PROCESO'
        OR b.box_code ILIKE 'TMP-%'
      )
    FOR UPDATE;

    IF v_box_id IS NULL THEN
      RAISE EXCEPTION 'DRAFT_NOT_FOUND: La caja en proceso no existe o ya fue finalizada.';
    END IF;

    UPDATE public.boxes
    SET
      capacity = v_capacity,
      brand_id = coalesce(p_brand_id, brand_id),
      model_id = coalesce(p_model_id, model_id),
      reception_id = coalesce(reception_id, p_reception_id),
      assigned_operator_id = coalesce(assigned_operator_id, v_operator)
    WHERE id = v_box_id;
  END IF;

  FOREACH v_sn IN ARRAY p_serial_numbers LOOP
    v_sn := upper(trim(v_sn));
    IF v_sn = '' THEN CONTINUE; END IF;

    UPDATE public.series SET
      current_box_id = v_box_id,
      current_status = 'in_central_warehouse',
      updated_at = now()
    WHERE upper(serial_number) = v_sn
      AND (
        current_box_id IS NULL
        OR current_box_id = v_box_id
      )
    RETURNING id INTO v_s_id;

    IF FOUND THEN
      v_linked := v_linked + 1;
      v_series_ids := array_append(v_series_ids, v_s_id);
    END IF;
  END LOOP;

  IF v_linked = 0 THEN
    IF p_box_id IS NULL THEN
      UPDATE public.boxes SET rack_location = 'ELIMINADO' WHERE id = v_box_id;
    END IF;
    RAISE EXCEPTION 'NO_SERIES_LINKED: Ninguna serie pudo vincularse (¿ya está en otra caja?).';
  END IF;

  SELECT count(DISTINCT coalesce(s.service_order_id, s.id))
    INTO v_equipos
  FROM public.series s
  WHERE s.current_box_id = v_box_id
    AND s.current_status IN ('in_central_warehouse', 'in_control_warehouse');

  PERFORM public.warehouse_log_movement_internal(
    'INGRESO', 'bodega_recepcion', 'bodega_central',
    'EXTERNO', 'EN_PROCESO',
    v_operator, 'Operador (Pistoleo en proceso)',
    v_box_id, v_box_code, p_reception_id, NULL,
    v_series_ids, 'Pistoleo incremental — caja en proceso', NULL, NULL::jsonb
  );

  PERFORM public.warehouse_sync_sap_for_series(v_series_ids);

  RETURN jsonb_build_object(
    'box_id', v_box_id,
    'box_code', v_box_code,
    'series_linked', v_linked,
    'equipos_count', coalesce(v_equipos, 0),
    'capacity', v_capacity,
    'in_progress', true
  );
END;
$$;

NOTIFY pgrst, 'reload schema';