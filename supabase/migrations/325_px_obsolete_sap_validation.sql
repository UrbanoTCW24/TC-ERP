-- =============================================================================
-- 325 — PX-OBS-001: inventario SAP durable, validación en captura Obsoletos,
-- finalize a OBSOLETO/obsolete, exención pre-diagnóstico PX obsoleto.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1) Inventario G985 publicado (post finalize ETL; consulta indexada por serie)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sap_g985_serial_inventory (
  serial_normalized text PRIMARY KEY,
  material text,
  valuation text,
  snapshot_job_id uuid NOT NULL REFERENCES public.sap_import_jobs(id) ON DELETE RESTRICT,
  snapshotted_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_sap_g985_serial_inventory_job
  ON public.sap_g985_serial_inventory (snapshot_job_id);

ALTER TABLE public.sap_g985_serial_inventory ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sap_g985_serial_inventory FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.sap_g985_serial_inventory FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.sap_g985_serial_inventory TO service_role;

COMMENT ON TABLE public.sap_g985_serial_inventory IS
  'PX-OBS-001: snapshot durable de series G985 tras sap_job_finalize_etl (lookup por serial_normalized).';

ALTER TABLE public.px_reception_equipment
  ADD COLUMN IF NOT EXISTS sap_validated_at timestamptz,
  ADD COLUMN IF NOT EXISTS sap_snapshot_job_id uuid REFERENCES public.sap_import_jobs(id);

CREATE INDEX IF NOT EXISTS idx_px_equipment_sap_validated
  ON public.px_reception_equipment (reception_id, capture_status)
  WHERE sap_validated_at IS NOT NULL;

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

  TRUNCATE TABLE public.sap_g985_serial_inventory;

  INSERT INTO public.sap_g985_serial_inventory (
    serial_normalized, material, valuation, snapshot_job_id, snapshotted_at
  )
  SELECT
    stg.serial_normalized,
    stg.material,
    stg.valuation,
    p_job_id,
    now()
  FROM public.sap_import_staging stg
  WHERE stg.job_id = p_job_id
    AND stg.serial_normalized IS NOT NULL
    AND stg.serial_normalized <> '';

  ANALYZE public.sap_g985_serial_inventory;
END;
$$;

REVOKE ALL ON FUNCTION public.sap_g985_publish_inventory_snapshot(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.sap_g985_publish_inventory_snapshot(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.sap_g985_current_snapshot_job()
RETURNS TABLE (id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
  SELECT snapshot_job_id AS id
  FROM public.sap_g985_serial_inventory
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.sap_g985_current_snapshot_job() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.sap_g985_current_snapshot_job() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.sap_g985_inventory_is_ready()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
  SELECT EXISTS (SELECT 1 FROM public.sap_g985_serial_inventory LIMIT 1);
$$;

REVOKE ALL ON FUNCTION public.sap_g985_inventory_is_ready() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.sap_g985_inventory_is_ready() TO authenticated, service_role;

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
  SELECT i.serial_normalized, i.material, i.valuation, i.snapshot_job_id
  FROM public.sap_g985_serial_inventory i
  WHERE i.serial_normalized = p_serial_normalized
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.sap_g985_lookup_serial(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.sap_g985_lookup_serial(text) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 2) Exención pre-diagnóstico solo PX Obsoletos (promote)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trg_px_equipment_promote_prediag_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  v_destination text;
BEGIN
  IF NEW.capture_status = 'promoted'
     AND coalesce(OLD.capture_status, '') = 'active' THEN
    SELECT coalesce(r.inventory_destination, 'CENTRAL') INTO v_destination
    FROM public.receptions r
    WHERE r.id = NEW.reception_id;

    IF v_destination = 'OBSOLETE' THEN
      RETURN NEW;
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM public.px_equipment_prediagnosticos p WHERE p.equipment_id = NEW.id
    ) THEN
      RAISE EXCEPTION
        'PREDIAG_REQUIRED: El equipo % no tiene pre-diagnóstico guardado.',
        coalesce(NEW.main_serial, NEW.id::text);
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.sap_job_finalize_etl(
  p_job_id uuid,
  p_reset_unmatched boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_job public.sap_import_jobs%ROWTYPE;
  v_upload_id uuid;
  v_session_id uuid;
  v_validados integer := 0;
  v_inconsistencias integer := 0;
  v_series_matched integer := 0;
  v_equipos_matched integer := 0;
  v_series_unmatched integer := 0;
  v_equipos_unmatched integer := 0;
  v_elapsed_sec integer := 1;
  v_time_str text;
BEGIN
  PERFORM set_config('statement_timeout', '300s', true);

  IF p_job_id IS NULL THEN
    RAISE EXCEPTION 'JOB_ID_REQUIRED';
  END IF;

  SELECT * INTO v_job
  FROM public.sap_import_jobs
  WHERE id = p_job_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'JOB_NOT_FOUND';
  END IF;

  IF v_job.status = 'completed' THEN
    RETURN jsonb_build_object(
      'job_id', v_job.id,
      'upload_id', v_job.upload_id,
      'session_id', v_job.session_id,
      'series_matched', v_job.matched_series_count,
      'equipos_matched', v_job.matched_equipos_count,
      'validados', v_job.validados_count,
      'inconsistencias', v_job.inconsistencies_count,
      'series_unmatched', v_job.unmatched_series_count,
      'equipos_unmatched', v_job.unmatched_equipos_count,
      'already_completed', true
    );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.sap_import_staging WHERE job_id = p_job_id) THEN
    RAISE EXCEPTION 'NO_STAGED_SERIALS_FOR_JOB';
  END IF;

  UPDATE public.sap_import_jobs
  SET status = 'matching',
      stage = 'matching',
      updated_at = now()
  WHERE id = p_job_id;

  ANALYZE public.sap_import_staging;

  CREATE TEMP TABLE tmp_sap_dispatched_os (
    id uuid PRIMARY KEY
  ) ON COMMIT DROP;

  INSERT INTO tmp_sap_dispatched_os (id)
  SELECT DISTINCT s.service_order_id
  FROM public.series s
  WHERE s.service_order_id IS NOT NULL
    AND s.current_status::text = 'dispatched';

  ANALYZE tmp_sap_dispatched_os;

  CREATE TEMP TABLE tmp_sap_dedup_matches (
    series_id uuid NOT NULL,
    serial_number text NOT NULL,
    service_order_id uuid NOT NULL,
    matched_norm text NOT NULL,
    material text,
    valuation text,
    slot_priority integer NOT NULL,
    PRIMARY KEY (series_id, matched_norm)
  ) ON COMMIT DROP;

  INSERT INTO tmp_sap_dedup_matches (
    series_id, serial_number, service_order_id, matched_norm, material, valuation, slot_priority
  )
  SELECT DISTINCT ON (raw.series_id, raw.matched_norm)
    raw.series_id,
    raw.serial_number,
    raw.service_order_id,
    raw.matched_norm,
    raw.material,
    raw.valuation,
    raw.slot_priority
  FROM (
    SELECT
      s.id AS series_id,
      s.serial_number,
      s.service_order_id,
      stg.serial_normalized AS matched_norm,
      stg.material,
      stg.valuation,
      1 AS slot_priority
    FROM public.series s
    INNER JOIN public.sap_import_staging stg
      ON stg.job_id = p_job_id
     AND s.serial_normalized = stg.serial_normalized
    WHERE s.service_order_id IS NOT NULL
      AND s.serial_normalized IS NOT NULL
      AND s.serial_normalized <> ''

    UNION ALL

    SELECT
      s.id AS series_id,
      s.serial_number,
      s.service_order_id,
      stg.serial_normalized AS matched_norm,
      stg.material,
      stg.valuation,
      2 AS slot_priority
    FROM public.series s
    INNER JOIN public.sap_import_staging stg
      ON stg.job_id = p_job_id
     AND s.s2 = stg.serial_normalized
    WHERE s.service_order_id IS NOT NULL
      AND s.s2 IS NOT NULL
      AND s.s2 <> ''

    UNION ALL

    SELECT
      s.id AS series_id,
      s.serial_number,
      s.service_order_id,
      stg.serial_normalized AS matched_norm,
      stg.material,
      stg.valuation,
      3 AS slot_priority
    FROM public.series s
    INNER JOIN public.sap_import_staging stg
      ON stg.job_id = p_job_id
     AND s.s3 = stg.serial_normalized
    WHERE s.service_order_id IS NOT NULL
      AND s.s3 IS NOT NULL
      AND s.s3 <> ''

    UNION ALL

    SELECT
      s.id AS series_id,
      s.serial_number,
      s.service_order_id,
      stg.serial_normalized AS matched_norm,
      stg.material,
      stg.valuation,
      4 AS slot_priority
    FROM public.series s
    INNER JOIN public.sap_import_staging stg
      ON stg.job_id = p_job_id
     AND s.s4 = stg.serial_normalized
    WHERE s.service_order_id IS NOT NULL
      AND s.s4 IS NOT NULL
      AND s.s4 <> ''
  ) raw
  ORDER BY raw.series_id, raw.matched_norm, raw.slot_priority ASC;

  ANALYZE tmp_sap_dedup_matches;

  CREATE TEMP TABLE tmp_sap_matched_series (
    id uuid PRIMARY KEY,
    serial_number text NOT NULL,
    service_order_id uuid NOT NULL,
    material text,
    valuation text
  ) ON COMMIT DROP;

  INSERT INTO tmp_sap_matched_series (id, serial_number, service_order_id, material, valuation)
  SELECT DISTINCT ON (d.series_id)
    d.series_id AS id,
    d.serial_number,
    d.service_order_id,
    d.material,
    d.valuation
  FROM tmp_sap_dedup_matches d
  ORDER BY d.series_id, d.slot_priority ASC;

  ANALYZE tmp_sap_matched_series;

  CREATE TEMP TABLE tmp_sap_matched_equipos (
    id uuid PRIMARY KEY,
    sap_integration_status text NOT NULL
  ) ON COMMIT DROP;

  INSERT INTO tmp_sap_matched_equipos (id, sap_integration_status)
  SELECT
    d.service_order_id AS id,
    CASE
      WHEN count(DISTINCT nullif(trim(d.material), '')) > 2 THEN 'Pendiente Revisión'
      ELSE 'Validado SAP'
    END AS sap_integration_status
  FROM tmp_sap_dedup_matches d
  GROUP BY d.service_order_id;

  ANALYZE tmp_sap_matched_equipos;

  SELECT count(*)::int INTO v_series_matched FROM tmp_sap_matched_series;
  SELECT
    count(*)::int,
    count(*) FILTER (WHERE sap_integration_status = 'Validado SAP')::int,
    count(*) FILTER (WHERE sap_integration_status = 'Pendiente Revisión')::int
  INTO v_equipos_matched, v_validados, v_inconsistencias
  FROM tmp_sap_matched_equipos;

  v_elapsed_sec := GREATEST(1, EXTRACT(EPOCH FROM (now() - v_job.created_at))::int);
  v_time_str := v_elapsed_sec::text || ' s';

  INSERT INTO public.sap_uploads (
    archivo, hash_sha256, usuario, registros,
    encontrados, no_encontrados, inconsistencias, tiempo_proceso, estado
  ) VALUES (
    coalesce(nullif(v_job.file_name, ''), 'archivo'),
    coalesce(v_job.file_hash, ''),
    coalesce(nullif(v_job.usuario_nombre, ''), 'Usuario Activo'),
    coalesce(v_job.total_rows, 0),
    v_validados,
    0,
    v_inconsistencias,
    v_time_str,
    'Completado'
  )
  RETURNING id INTO v_upload_id;

  INSERT INTO public.sap_validation_sessions (upload_id, usuario, estado, fecha_fin, activa)
  VALUES (
    v_upload_id,
    coalesce(nullif(v_job.usuario_nombre, ''), 'Usuario Activo'),
    'Finalizado',
    now(),
    true
  )
  RETURNING id INTO v_session_id;

  UPDATE public.sap_validation_sessions
  SET activa = false
  WHERE id <> v_session_id
    AND activa IS TRUE;

  UPDATE public.series s
  SET sap_status = 'Validado',
      sap_validation_id = v_session_id,
      material = COALESCE(NULLIF(trim(m.material), ''), s.material),
      valuation = COALESCE(NULLIF(trim(m.valuation), ''), s.valuation)
  FROM tmp_sap_matched_series m
  WHERE s.id = m.id
    AND NOT EXISTS (
      SELECT 1 FROM tmp_sap_dispatched_os d WHERE d.id = s.service_order_id
    );

  UPDATE public.service_orders so
  SET sap_integration_status = e.sap_integration_status,
      last_sap_sync = now()
  FROM tmp_sap_matched_equipos e
  WHERE so.id = e.id
    AND NOT EXISTS (
      SELECT 1 FROM tmp_sap_dispatched_os d WHERE d.id = so.id
    );

  UPDATE public.series s
  SET sap_status = 'Validado',
      sap_validation_id = v_session_id
  FROM tmp_sap_matched_equipos e
  WHERE s.service_order_id = e.id
    AND NOT EXISTS (
      SELECT 1 FROM tmp_sap_matched_series m WHERE m.id = s.id
    )
    AND COALESCE(s.sap_status, '') IS DISTINCT FROM 'Validado';

  IF p_reset_unmatched THEN
    UPDATE public.service_orders so
    SET sap_integration_status = 'Sin Coincidencia',
        last_sap_sync = now()
    WHERE EXISTS (
      SELECT 1 FROM public.series s WHERE s.service_order_id = so.id
    )
      AND NOT EXISTS (
        SELECT 1 FROM tmp_sap_dispatched_os d WHERE d.id = so.id
      )
      AND NOT EXISTS (
        SELECT 1 FROM tmp_sap_matched_equipos e WHERE e.id = so.id
      );
    GET DIAGNOSTICS v_equipos_unmatched = ROW_COUNT;

    UPDATE public.series s
    SET sap_status = 'Sin Coincidencia',
        sap_validation_id = v_session_id
    WHERE s.service_order_id IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM tmp_sap_dispatched_os d WHERE d.id = s.service_order_id
      )
      AND NOT EXISTS (
        SELECT 1 FROM tmp_sap_matched_equipos e WHERE e.id = s.service_order_id
      )
      AND NOT EXISTS (
        SELECT 1 FROM tmp_sap_matched_series m WHERE m.id = s.id
      );
    GET DIAGNOSTICS v_series_unmatched = ROW_COUNT;

    UPDATE public.sap_uploads
    SET no_encontrados = v_equipos_unmatched
    WHERE id = v_upload_id;
  END IF;

  INSERT INTO public.sap_validation_details (
    validation_id, equipo_id, tipo_serie, serie, material, lote, valoracion, coincidencia
  )
  SELECT
    v_session_id,
    sub.service_order_id,
    'S' || sub.rn::text,
    sub.serial_number,
    sub.material,
    sub.valuation,
    sub.valuation,
    true
  FROM (
    SELECT
      d.service_order_id,
      d.serial_number,
      d.material,
      d.valuation,
      row_number() OVER (
        PARTITION BY d.service_order_id
        ORDER BY d.slot_priority ASC, d.serial_number ASC
      ) AS rn
    FROM tmp_sap_dedup_matches d
    WHERE NOT EXISTS (
      SELECT 1 FROM tmp_sap_dispatched_os disp WHERE disp.id = d.service_order_id
    )
    LIMIT 5000
  ) sub
  WHERE EXISTS (
    SELECT 1 FROM public.service_orders so WHERE so.id = sub.service_order_id
  );

  PERFORM public.sap_g985_publish_inventory_snapshot(p_job_id);

  DELETE FROM public.sap_import_staging
  WHERE job_id = p_job_id;

  UPDATE public.sap_import_jobs
  SET status = 'completed',
      stage = 'completed',
      upload_id = v_upload_id,
      session_id = v_session_id,
      matched_series_count = v_series_matched,
      matched_equipos_count = v_equipos_matched,
      validados_count = v_validados,
      inconsistencies_count = v_inconsistencias,
      unmatched_series_count = v_series_unmatched,
      unmatched_equipos_count = v_equipos_unmatched,
      error_message = NULL,
      updated_at = now(),
      completed_at = now()
  WHERE id = p_job_id;

  RETURN jsonb_build_object(
    'job_id', p_job_id,
    'upload_id', v_upload_id,
    'session_id', v_session_id,
    'series_matched', v_series_matched,
    'equipos_matched', v_equipos_matched,
    'validados', v_validados,
    'inconsistencias', v_inconsistencias,
    'series_unmatched', v_series_unmatched,
    'equipos_unmatched', v_equipos_unmatched,
    'time_str', v_time_str
  );
END;
$$;

ALTER FUNCTION public.sap_job_finalize_etl(uuid, boolean) SET statement_timeout = '300s';

REVOKE ALL ON FUNCTION public.sap_job_finalize_etl(uuid, boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sap_job_finalize_etl(uuid, boolean)
  TO service_role;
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
    IF NOT public.sap_g985_inventory_is_ready() THEN
      RAISE EXCEPTION 'SAP_SOURCE_UNAVAILABLE: El inventario SAP no está disponible. Intente de nuevo cuando finalice la carga G985.';
    END IF;

    FOREACH v_sn IN ARRAY v_serials LOOP
      IF NOT public.is_valid_equipment_serial(v_sn) THEN
        PERFORM public.px_log_activity(
          p_reception_id, p_box_id, 'capture_rejected_sap',
          coalesce(p_operator_name, 'Operador') || ' rechazó ' || v_sn || ' (formato inválido)',
          p_captured_by, p_operator_name,
          jsonb_build_object('serial', v_sn, 'reason', 'invalid_format')
        );
        RAISE EXCEPTION 'SAP_NOT_REGISTERED: Equipo no registrado en SAP. No se permite su ingreso mediante una recepción de Obsoletos';
      END IF;

      v_sap_norm := public.normalize_equipment_serial(v_sn);
      SELECT * INTO v_sap_row
      FROM public.sap_g985_lookup_serial(v_sap_norm);

      IF NOT FOUND THEN
        PERFORM public.px_log_activity(
          p_reception_id, p_box_id, 'capture_rejected_sap',
          coalesce(p_operator_name, 'Operador') || ' rechazó ' || v_sn || ' (no SAP)',
          p_captured_by, p_operator_name,
          jsonb_build_object('serial', v_sn, 'serial_normalized', v_sap_norm)
        );
        RAISE EXCEPTION 'SAP_NOT_REGISTERED: Equipo no registrado en SAP. No se permite su ingreso mediante una recepción de Obsoletos';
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
          (SELECT l.material FROM public.sap_g985_lookup_serial(public.normalize_equipment_serial(v_main)) l LIMIT 1)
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
CREATE OR REPLACE FUNCTION public.finalize_px_reception_batch_tx(
  p_reception_id uuid,
  p_expected_version integer,
  p_variance_reason text DEFAULT NULL,
  p_operator_id uuid DEFAULT NULL,
  p_operator_name text DEFAULT 'OPERADOR',
  p_batch_size integer DEFAULT 50
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET statement_timeout = '120s'
AS $$
DECLARE
  v_target_rack text;
  v_target_series_status public.series_status;
  v_rec public.receptions%ROWTYPE;
  v_box record;
  v_new_box_code text;
  v_assigned boolean;
  v_total_captured integer := 0;
  v_total_expected integer := 0;
  v_remaining integer := 0;
  v_variance integer;
  v_is_partial boolean := false;
  v_promoted_batch integer := 0;
  v_needs_prep boolean := false;
BEGIN
  PERFORM public.app_assert_any_role('admin', 'supervisor', 'receptor_px', 'receptor_cac');
  IF p_batch_size IS NULL OR p_batch_size < 1 OR p_batch_size > 200 THEN
    RAISE EXCEPTION 'INVALID_BATCH: p_batch_size debe estar entre 1 y 200.';
  END IF;

  SELECT * INTO v_rec FROM public.receptions WHERE id = p_reception_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: RecepciÃ³n no encontrada.';
  END IF;

  IF upper(coalesce(v_rec.status, '')) = 'CLASIFICADA' THEN
    RETURN jsonb_build_object(
      'phase', 'done',
      'reception_id', v_rec.id,
      'guide_number', v_rec.guide_number,
      'status', v_rec.status,
      'already_finalized', true
    );
  END IF;

  IF upper(coalesce(v_rec.status, '')) NOT IN ('EN_PROCESO', 'LISTA_PARA_FINALIZAR', 'FINALIZANDO') THEN
    RAISE EXCEPTION 'INVALID_STATE: La recepciÃ³n no puede finalizarse en estado %.', v_rec.status;
  END IF;
  v_target_rack := CASE
    WHEN coalesce(v_rec.inventory_destination, 'CENTRAL') = 'OBSOLETE' THEN 'OBSOLETO'
    ELSE 'BODEGA_CENTRAL'
  END;
  v_target_series_status := CASE
    WHEN v_target_rack = 'OBSOLETO' THEN 'obsolete'::public.series_status
    ELSE 'in_central_warehouse'::public.series_status
  END;


  IF upper(coalesce(v_rec.status, '')) IN ('EN_PROCESO', 'LISTA_PARA_FINALIZAR')
     AND v_rec.version IS NOT NULL
     AND v_rec.version <> p_expected_version THEN
    RAISE EXCEPTION 'VERSION_CONFLICT: La recepciÃ³n fue modificada por otro usuario.';
  END IF;

  SELECT count(*)::integer INTO v_remaining
  FROM public.px_reception_equipment
  WHERE reception_id = p_reception_id AND capture_status = 'active';

  IF v_remaining = 0 THEN
    IF upper(coalesce(v_rec.status, '')) = 'FINALIZANDO' THEN
      UPDATE public.receptions SET
        status = 'CLASIFICADA',
        received_units = coalesce(v_rec.received_units, 0),
        version = coalesce(version, 1) + 1
      WHERE id = p_reception_id
      RETURNING * INTO v_rec;

      PERFORM public.px_log_activity(
        p_reception_id, NULL, 'reception_finalized',
        coalesce(p_operator_name, 'Operador') || ' finalizÃ³ ' || v_rec.guide_number,
        p_operator_id, p_operator_name,
        jsonb_build_object('batched', true)
      );

      RETURN jsonb_build_object(
        'phase', 'done',
        'reception_id', v_rec.id,
        'guide_number', v_rec.guide_number,
        'status', v_rec.status,
        'promoted_this_batch', 0,
        'remaining_active', 0
      );
    END IF;

    RAISE EXCEPTION 'RECEPTION_EMPTY: No hay equipos capturados para finalizar.';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.boxes b
    JOIN public.px_reception_equipment e ON e.box_id = b.id AND e.capture_status = 'active'
    WHERE b.reception_id = p_reception_id
      AND coalesce(b.rack_location, 'PX_CAPTURA') NOT IN ('ELIMINADO', 'DESPACHO', 'BODEGA_CENTRAL', 'OBSOLETO')
  ) INTO v_needs_prep;

  IF v_needs_prep
     AND upper(coalesce(v_rec.status, '')) IN ('EN_PROCESO', 'LISTA_PARA_FINALIZAR', 'FINALIZANDO') THEN
    IF EXISTS (
      SELECT 1 FROM public.boxes b
      WHERE b.reception_id = p_reception_id
        AND coalesce(b.rack_location, 'PX_CAPTURA') NOT IN ('ELIMINADO', 'DESPACHO')
        AND EXISTS (
          SELECT 1 FROM public.px_reception_equipment e
          WHERE e.box_id = b.id AND e.capture_status = 'active'
        )
        AND b.status::text NOT IN ('cerrada', 'closed')
    ) THEN
      RAISE EXCEPTION 'BOX_NOT_CLOSED: Debe cerrar todas las cajas con equipos antes de finalizar.';
    END IF;

    SELECT coalesce(sum(coalesce(b.declared_quantity, b.capacity, 0)), 0)::integer INTO v_total_expected
    FROM public.boxes b
    WHERE b.reception_id = p_reception_id
      AND coalesce(b.rack_location, 'PX_CAPTURA') NOT IN ('ELIMINADO', 'DESPACHO')
      AND EXISTS (
        SELECT 1 FROM public.px_reception_equipment e
        WHERE e.box_id = b.id AND e.capture_status = 'active'
      );

    v_total_captured := v_remaining;
    v_variance := v_total_expected - v_total_captured;
    IF v_variance > 0 THEN
      v_is_partial := true;
      IF trim(coalesce(p_variance_reason, '')) = '' THEN
        RAISE EXCEPTION 'VARIANCE_REASON_REQUIRED: Faltan % equipos vs declarado â€” indique motivo.', v_variance;
      END IF;
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.boxes b
      WHERE b.reception_id = p_reception_id AND coalesce(b.is_partial_box, false)
    ) THEN
      v_is_partial := true;
    END IF;

    FOR v_box IN
      SELECT b.*
      FROM public.boxes b
      WHERE b.reception_id = p_reception_id
        AND coalesce(b.rack_location, 'PX_CAPTURA') NOT IN ('ELIMINADO', 'DESPACHO')
        AND EXISTS (
          SELECT 1 FROM public.px_reception_equipment e
          WHERE e.box_id = b.id AND e.capture_status = 'active'
        )
      ORDER BY b.created_at
    LOOP
      v_assigned := false;
      WHILE NOT v_assigned LOOP
        v_new_box_code := public.next_box_code();
        BEGIN
          UPDATE public.boxes SET
            box_code = v_new_box_code,
            rack_location = v_target_rack,
            status = 'closed'::public.box_status,
            capacity = coalesce(v_box.declared_quantity, v_box.capacity, 0),
            closed_at = now()
          WHERE id = v_box.id;
          v_assigned := true;
        EXCEPTION WHEN unique_violation THEN
          NULL;
        END;
      END LOOP;
    END LOOP;

    UPDATE public.receptions SET
      status = 'FINALIZANDO',
      expected_units = v_total_expected,
      variance_units = CASE WHEN v_variance > 0 THEN v_variance ELSE NULL END,
      variance_reason = CASE WHEN v_variance > 0 THEN trim(p_variance_reason) ELSE NULL END,
      received_by = coalesce(v_rec.received_by, p_operator_id)
    WHERE id = p_reception_id
    RETURNING * INTO v_rec;

    RETURN jsonb_build_object(
      'phase', 'prepared',
      'reception_id', v_rec.id,
      'guide_number', v_rec.guide_number,
      'status', v_rec.status,
      'remaining_active', v_remaining,
      'expected_units', v_total_expected,
      'is_partial', v_is_partial,
      'next', 'Vuelva a ejecutar la misma llamada para promover el primer lote.'
    );
  END IF;

    IF coalesce(v_rec.inventory_destination, 'CENTRAL') = 'OBSOLETE' THEN
    IF EXISTS (
      SELECT 1
      FROM public.px_reception_equipment e
      WHERE e.reception_id = p_reception_id
        AND e.capture_status = 'active'
        AND e.sap_validated_at IS NULL
    ) THEN
      RAISE EXCEPTION 'SAP_VALIDATION_PENDING: Hay equipos sin validación SAP persistida.';
    END IF;
  END IF;

CREATE TEMP TABLE _batch_eq ON COMMIT DROP AS
  SELECT
    e.id AS equipment_id,
    e.box_id,
    e.main_serial,
    e.serial_s2,
    e.serial_s3,
    e.serial_s4,
    e.material,
    coalesce(e.brand_id, b.brand_id) AS eff_brand_id,
    coalesce(e.model_id, b.model_id) AS eff_model_id
  FROM public.px_reception_equipment e
  JOIN public.boxes b ON b.id = e.box_id
  WHERE e.reception_id = p_reception_id
    AND e.capture_status = 'active'
    AND coalesce(b.rack_location, 'PX_CAPTURA') = v_target_rack
  ORDER BY e.captured_at, e.id
  LIMIT p_batch_size;

  IF NOT EXISTS (SELECT 1 FROM _batch_eq) THEN
    RAISE EXCEPTION 'PREP_REQUIRED: Cajas no preparadas para ingreso a bodega.';
  END IF;

  CREATE TEMP TABLE _batch_reentry ON COMMIT DROP AS
  SELECT upper(q.main_serial) AS sn,
    GREATEST(public.next_equipment_reentry_count(ARRAY[
      q.main_serial, q.serial_s2, q.serial_s3, q.serial_s4
    ]) - 1, 0) AS cnt
  FROM _batch_eq q;

  CREATE TEMP TABLE _batch_stage ON COMMIT DROP AS
  SELECT
    q.equipment_id,
    q.box_id,
    q.main_serial,
    q.serial_s2,
    q.serial_s3,
    q.serial_s4,
    q.material,
    q.eff_brand_id,
    q.eff_model_id,
    coalesce(r.cnt, 0) + 1 AS reentry
  FROM _batch_eq q
  LEFT JOIN _batch_reentry r ON r.sn = upper(q.main_serial);

  CREATE TEMP TABLE _batch_os_map ON COMMIT DROP AS
  WITH ins AS (
    INSERT INTO public.service_orders (
      reception_id, model_id, brand_id, main_serial, reentry_count, status
    )
    SELECT
      p_reception_id,
      s.eff_model_id,
      s.eff_brand_id,
      s.main_serial,
      s.reentry,
      'INGRESADO'
    FROM _batch_stage s
    RETURNING id, main_serial, reentry_count
  )
  SELECT s.equipment_id, ins.id AS os_id
  FROM _batch_stage s
  JOIN ins
    ON upper(ins.main_serial) = upper(s.main_serial)
   AND ins.reentry_count = s.reentry;

  GET DIAGNOSTICS v_promoted_batch = ROW_COUNT;

  INSERT INTO public.series (
    serial_number, brand_id, model_id, material,
    current_status, current_box_id, current_reception_id, service_order_id
  )
  SELECT
    sn.sn,
    s.eff_brand_id,
    s.eff_model_id,
    s.material,
    v_target_series_status,
    s.box_id,
    p_reception_id,
    m.os_id
  FROM _batch_stage s
  JOIN _batch_os_map m ON m.equipment_id = s.equipment_id
  CROSS JOIN LATERAL (
    SELECT unnest(
      array_remove(
        ARRAY[
          upper(trim(coalesce(s.main_serial, ''))),
          upper(trim(coalesce(s.serial_s2, ''))),
          upper(trim(coalesce(s.serial_s3, ''))),
          upper(trim(coalesce(s.serial_s4, '')))
        ],
        ''
      )
    ) AS sn
  ) sn
  ON CONFLICT (serial_number) DO UPDATE SET
    brand_id = EXCLUDED.brand_id,
    model_id = EXCLUDED.model_id,
    material = EXCLUDED.material,
    current_status = EXCLUDED.current_status,
    current_box_id = EXCLUDED.current_box_id,
    current_reception_id = EXCLUDED.current_reception_id,
    service_order_id = EXCLUDED.service_order_id,
    updated_at = now();

  UPDATE public.px_reception_equipment e SET
    capture_status = 'promoted',
    promoted_at = now(),
    promoted_service_order_id = m.os_id
  FROM _batch_os_map m
  WHERE e.id = m.equipment_id;

  SELECT count(*)::integer INTO v_remaining
  FROM public.px_reception_equipment
  WHERE reception_id = p_reception_id AND capture_status = 'active';

  IF v_remaining = 0 THEN
    SELECT count(*)::integer INTO v_total_captured
    FROM public.px_reception_equipment
    WHERE reception_id = p_reception_id AND capture_status = 'promoted';

    UPDATE public.receptions SET
      status = 'CLASIFICADA',
      received_units = v_total_captured,
      version = coalesce(version, 1) + 1
    WHERE id = p_reception_id
    RETURNING * INTO v_rec;

    PERFORM public.px_log_activity(
      p_reception_id, NULL, 'reception_finalized',
      coalesce(p_operator_name, 'Operador') || ' finalizÃ³ ' || v_rec.guide_number,
      p_operator_id, p_operator_name,
      jsonb_build_object('batched', true, 'batch_size', p_batch_size)
    );

    RETURN jsonb_build_object(
      'phase', 'done',
      'reception_id', v_rec.id,
      'guide_number', v_rec.guide_number,
      'status', v_rec.status,
      'promoted_this_batch', v_promoted_batch,
      'remaining_active', 0,
      'received_units', v_total_captured
    );
  END IF;

  IF upper(coalesce(v_rec.status, '')) <> 'FINALIZANDO' THEN
    UPDATE public.receptions SET status = 'FINALIZANDO' WHERE id = p_reception_id;
  END IF;

  RETURN jsonb_build_object(
    'phase', 'promoting',
    'reception_id', p_reception_id,
    'guide_number', v_rec.guide_number,
    'status', 'FINALIZANDO',
    'promoted_this_batch', v_promoted_batch,
    'remaining_active', v_remaining,
    'next', 'Ejecute de nuevo hasta phase = done'
  );
END;
$$;

NOTIFY pgrst, 'reload schema';
