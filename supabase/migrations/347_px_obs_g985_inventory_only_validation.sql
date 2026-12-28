-- 347 — PX-OBS-G985: Recepción PX Obsoleto valida solo inventario G985 publicado (no catálogo reducido ni OS previa).

CREATE OR REPLACE FUNCTION public.sap_g985_published_inventory_is_ready()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
  SELECT EXISTS (SELECT 1 FROM public.sap_g985_serial_inventory LIMIT 1);
$$;

REVOKE ALL ON FUNCTION public.sap_g985_published_inventory_is_ready() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.sap_g985_published_inventory_is_ready() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.sap_g985_lookup_serial_for_px_obsolete(p_serial_normalized text)
RETURNS TABLE (
  serial_normalized text,
  material text,
  valuation text,
  snapshot_job_id uuid,
  snapshotted_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
  SELECT i.serial_normalized, i.material, i.valuation, i.snapshot_job_id, i.snapshotted_at
  FROM public.sap_g985_serial_inventory i
  WHERE i.serial_normalized = p_serial_normalized
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.sap_g985_lookup_serial_for_px_obsolete(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.sap_g985_lookup_serial_for_px_obsolete(text) TO authenticated, service_role;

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

REVOKE ALL ON FUNCTION public.sap_g985_px_obsolete_scan_preflight(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.sap_g985_px_obsolete_scan_preflight(text) TO authenticated, service_role;
CREATE OR REPLACE FUNCTION public.capture_px_equipment_tx(
  p_reception_id uuid,
  p_box_id uuid,
  p_main_serial text,
  p_serial_s2 text DEFAULT NULL,
  p_serial_s3 text DEFAULT NULL,
  p_serial_s4 text DEFAULT NULL,
  p_brand_id uuid DEFAULT NULL,
  p_model_id uuid DEFAULT NULL,
  p_material text DEFAULT NULL,
  p_captured_by uuid DEFAULT NULL,
  p_operator_name text DEFAULT 'OPERADOR',
  p_workstation text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE

  v_sap_snapshot_job_id uuid;
  v_sap_norm text;
  v_sap_row record;

  v_rec public.receptions%ROWTYPE;
  v_box public.boxes%ROWTYPE;
  v_main text;
  v_serials text[];
  v_sn text;
  v_active integer;
  v_declared integer;
  v_equipment_id uuid;
  v_slot smallint;
  v_hit record;
  v_where text;
BEGIN
  PERFORM public.app_assert_any_role('admin', 'supervisor', 'receptor_px', 'receptor_cac');
  v_main := upper(trim(coalesce(p_main_serial, '')));
  IF v_main = '' THEN
    RAISE EXCEPTION 'DUPLICATE_INVALID: Serie principal obligatoria.';
  END IF;

  SELECT * INTO v_rec FROM public.receptions WHERE id = p_reception_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND: Recepción no encontrada.'; END IF;
  IF upper(coalesce(v_rec.status, '')) NOT IN ('EN_PROCESO', 'BORRADOR', 'LISTA_PARA_FINALIZAR') THEN
    RAISE EXCEPTION 'INVALID_STATE: La recepción no acepta capturas.';
  END IF;

  SELECT * INTO v_box FROM public.boxes WHERE id = p_box_id AND reception_id = p_reception_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND: Caja no encontrada.'; END IF;

  IF v_box.status::text IN ('cerrada', 'closed') THEN
    RAISE EXCEPTION 'BOX_LOCKED: La caja está cerrada.';
  END IF;

  IF v_box.locked_by IS NULL OR v_box.lock_expires_at <= now() THEN
    RAISE EXCEPTION 'BOX_NOT_LOCKED: Debe tomar control de la caja antes de escanear.';
  END IF;

  IF v_box.locked_by IS DISTINCT FROM p_captured_by THEN
    RAISE EXCEPTION 'BOX_LOCKED: Otro operador tiene control de esta caja.';
  END IF;

  v_declared := coalesce(v_box.declared_quantity, v_box.capacity, 0);
  SELECT count(*)::integer INTO v_active
  FROM public.px_reception_equipment
  WHERE box_id = p_box_id AND capture_status = 'active';

  IF v_declared > 0 AND v_active >= v_declared THEN
    RAISE EXCEPTION 'BOX_FULL: La caja alcanzó su capacidad (%).', v_declared;
  END IF;

  v_serials := ARRAY[v_main];
  IF p_serial_s2 IS NOT NULL AND trim(p_serial_s2) <> '' THEN
    v_serials := array_append(v_serials, upper(trim(p_serial_s2)));
  END IF;
  IF p_serial_s3 IS NOT NULL AND trim(p_serial_s3) <> '' THEN
    v_serials := array_append(v_serials, upper(trim(p_serial_s3)));
  END IF;
  IF p_serial_s4 IS NOT NULL AND trim(p_serial_s4) <> '' THEN
    v_serials := array_append(v_serials, upper(trim(p_serial_s4)));
  END IF;

  IF (SELECT count(DISTINCT s) FROM unnest(v_serials) s) <> array_length(v_serials, 1) THEN
    RAISE EXCEPTION 'DUPLICATE_IN_EQUIPMENT: Series duplicadas en el mismo equipo.';
  END IF;

  FOREACH v_sn IN ARRAY v_serials LOOP
    -- 1) Ya capturada en alguna guía/caja con equipo active → bloquear y pedir eliminar
    SELECT * INTO v_hit
    FROM public.px_find_active_serial_capture(v_sn);

    IF FOUND THEN
      v_where := format(
        'guía %s%s caja %s',
        coalesce(nullif(trim(v_hit.guide_number), ''), '(sin guía)'),
        CASE
          WHEN nullif(trim(coalesce(v_hit.sap_document, '')), '') IS NOT NULL
            THEN ' (SAP ' || trim(v_hit.sap_document) || ')'
          ELSE ''
        END,
        coalesce(nullif(trim(v_hit.box_code), ''), '(sin caja)')
      );

      IF v_hit.reception_id = p_reception_id THEN
        RAISE EXCEPTION
          'DUPLICATE_IN_RECEPTION: La serie % ya está en % de ESTA guía. Elimine el duplicado de esa caja antes de continuar.',
          v_sn, v_where;
      END IF;

      RAISE EXCEPTION
        'DUPLICATE_IN_OTHER_GUIDE: La serie % ya está en % (otra recepción abierta). Elimine el duplicado ahí antes de continuar.',
        v_sn, v_where;
    END IF;

    -- 2) Ya en inventario TC con ciclo/OS activo
    IF public.px_is_serial_blocked_in_inventory(v_sn) THEN
      RAISE EXCEPTION
        'DUPLICATE_GLOBAL: La serie % ya está en inventario TC (orden abierta). No capture de nuevo; resuelva el ciclo existente.',
        v_sn;
    END IF;
  END LOOP;

  IF coalesce(v_rec.inventory_destination, 'CENTRAL') = 'OBSOLETE' THEN
    IF NOT public.sap_g985_published_inventory_is_ready() THEN
      RAISE EXCEPTION 'SAP_SOURCE_UNAVAILABLE: No existe un inventario SAP G985 publicado. Contacte al supervisor.';
    END IF;

    FOREACH v_sn IN ARRAY v_serials LOOP
      IF NOT public.is_valid_equipment_serial(v_sn) THEN
        PERFORM public.px_log_activity(
          p_reception_id, p_box_id, 'capture_rejected_sap',
          coalesce(p_operator_name, 'Operador') || ' rechazó ' || v_sn || ' (formato inválido)',
          p_captured_by, p_operator_name,
          jsonb_build_object('serial', v_sn, 'reason', 'invalid_format')
        );
        RAISE EXCEPTION 'SAP_NOT_REGISTERED: Serie no encontrada en el inventario SAP G985. No se permite el ingreso como Obsoleto.';
      END IF;

      v_sap_norm := public.normalize_equipment_serial(v_sn);
      SELECT * INTO v_sap_row
      FROM public.sap_g985_lookup_serial_for_px_obsolete(v_sap_norm);

      IF NOT FOUND THEN
        PERFORM public.px_log_activity(
          p_reception_id, p_box_id, 'capture_rejected_sap',
          coalesce(p_operator_name, 'Operador') || ' rechazó ' || v_sn || ' (no SAP)',
          p_captured_by, p_operator_name,
          jsonb_build_object('serial', v_sn, 'serial_normalized', v_sap_norm)
        );
        RAISE EXCEPTION 'SAP_NOT_REGISTERED: Serie no encontrada en el inventario SAP G985. No se permite el ingreso como Obsoleto.';
      END IF;
    END LOOP;

    SELECT j.id INTO v_sap_snapshot_job_id FROM public.sap_g985_current_snapshot_job() j;
  END IF;

  INSERT INTO public.px_reception_equipment (
    reception_id, box_id, main_serial, serial_s2, serial_s3, serial_s4,
    brand_id, model_id, material, captured_by, captured_by_name, capture_workstation
  ) VALUES (
    p_reception_id, p_box_id, v_main,
    NULLIF(upper(trim(coalesce(p_serial_s2, ''))), ''),
    NULLIF(upper(trim(coalesce(p_serial_s3, ''))), ''),
    NULLIF(upper(trim(coalesce(p_serial_s4, ''))), ''),
    p_brand_id, p_model_id, NULLIF(trim(coalesce(p_material, '')), ''),
    p_captured_by, NULLIF(trim(coalesce(p_operator_name, '')), ''), NULLIF(trim(coalesce(p_workstation, '')), '')
  )
  RETURNING id INTO v_equipment_id;

  IF coalesce(v_rec.inventory_destination, 'CENTRAL') = 'OBSOLETE' THEN
    UPDATE public.px_reception_equipment
    SET sap_validated_at = now(),
        sap_snapshot_job_id = v_sap_snapshot_job_id,
        material = coalesce(
          NULLIF(trim(material), ''),
          (SELECT l.material FROM public.sap_g985_lookup_serial_for_px_obsolete(public.normalize_equipment_serial(v_main)) l LIMIT 1)
        )
    WHERE id = v_equipment_id;
  END IF;



  v_slot := 1;
  FOREACH v_sn IN ARRAY v_serials LOOP
    INSERT INTO public.px_reception_serial_lines (
      equipment_id, reception_id, box_id, serial_number, slot
    ) VALUES (v_equipment_id, p_reception_id, p_box_id, v_sn, v_slot);
    v_slot := v_slot + 1;
  END LOOP;

  SELECT count(*)::integer INTO v_active
  FROM public.px_reception_equipment
  WHERE box_id = p_box_id AND capture_status = 'active';

  UPDATE public.boxes SET
    status = 'incompleta'::public.box_status,
    lock_expires_at = now() + interval '30 minutes',
    version = version + 1
  WHERE id = p_box_id;

  PERFORM public.px_log_activity(
    p_reception_id, p_box_id, 'equipment_captured',
    coalesce(p_operator_name, 'Operador') || ' capturó ' || v_main,
    p_captured_by, p_operator_name, jsonb_build_object('equipment_id', v_equipment_id)
  );

  RETURN jsonb_build_object(
    'equipment_id', v_equipment_id,
    'main_serial', v_main,
    'captured_count', v_active,
    'declared_quantity', v_declared,
    'box_status', (SELECT status::text FROM public.boxes WHERE id = p_box_id)
  );
END;
$$;

NOTIFY pgrst, 'reload schema';

