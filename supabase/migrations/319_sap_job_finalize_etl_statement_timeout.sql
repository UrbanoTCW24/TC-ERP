-- SAP-02: sap_job_finalize_etl — evita 57014 "canceling statement due to statement timeout"
-- en G985 ~141k filas (cruce 4-way JOIN + reset unmatched). Paridad con 307 (sap_sync_matches_finalize).
-- Alcance: timeout solo dentro de la función (no ALTER ROLE global).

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

NOTIFY pgrst, 'reload schema';