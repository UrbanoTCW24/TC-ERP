-- =============================================================================
-- 290: Carga directa G985 en Supabase Storage (TUS / Signed URL) + ETL Set-Based
-- =============================================================================
-- Resuelve:
--   1) Límite de 4.5 MB de funciones de Vercel al subir/responder archivos G985
--      de 7–10 MB (~149k filas): el navegador sube directo al bucket privado
--      `sap-imports` (TUS reanudable >6 MB o Signed Upload URL).
--   2) Cuello de botella del cruce secuencial (187 lotes × 16 queries HTTP =
--      2,992 llamadas PostgREST, >20 min): las series únicas se indexan por
--      bloques con UNNEST en `public.sap_import_staging` y el cruce + sync se
--      ejecuta de forma set-based dentro de PostgreSQL en segundos.
--   3) Durabilidad y recuperación: `public.sap_import_jobs` persiste etapa,
--      lote actual/total, métricas, bitácora y errores para reintentos
--      idempotentes y reconexión al recargar la página.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1) Bucket privado `sap-imports` y políticas RLS en `storage.objects`
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'storage') THEN
    INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    VALUES (
      'sap-imports',
      'sap-imports',
      false,
      52428800, -- 50 MB
      ARRAY[
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'application/vnd.ms-excel',
        'text/csv',
        'text/plain',
        'application/octet-stream'
      ]
    )
    ON CONFLICT (id) DO UPDATE
      SET public = false,
          file_size_limit = EXCLUDED.file_size_limit,
          allowed_mime_types = EXCLUDED.allowed_mime_types;

    EXECUTE 'DROP POLICY IF EXISTS sap_imports_user_insert ON storage.objects';
    EXECUTE $pol$
      CREATE POLICY sap_imports_user_insert
      ON storage.objects
      FOR INSERT
      TO authenticated
      WITH CHECK (
        bucket_id = 'sap-imports'
        AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
      )
    $pol$;

    EXECUTE 'DROP POLICY IF EXISTS sap_imports_user_update ON storage.objects';
    EXECUTE $pol$
      CREATE POLICY sap_imports_user_update
      ON storage.objects
      FOR UPDATE
      TO authenticated
      USING (
        bucket_id = 'sap-imports'
        AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
      )
      WITH CHECK (
        bucket_id = 'sap-imports'
        AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
      )
    $pol$;

    EXECUTE 'DROP POLICY IF EXISTS sap_imports_user_select ON storage.objects';
    EXECUTE $pol$
      CREATE POLICY sap_imports_user_select
      ON storage.objects
      FOR SELECT
      TO authenticated
      USING (
        bucket_id = 'sap-imports'
        AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
      )
    $pol$;

    EXECUTE 'DROP POLICY IF EXISTS sap_imports_user_delete ON storage.objects';
    EXECUTE $pol$
      CREATE POLICY sap_imports_user_delete
      ON storage.objects
      FOR DELETE
      TO authenticated
      USING (
        bucket_id = 'sap-imports'
        AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
      )
    $pol$;
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 2) Tabla de trabajos ETL (`public.sap_import_jobs`) y staging (`public.sap_import_staging`)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sap_import_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_by uuid NOT NULL,
  usuario_nombre text NOT NULL DEFAULT 'Usuario Activo',
  file_name text NOT NULL,
  file_size bigint NOT NULL DEFAULT 0,
  file_hash text NOT NULL DEFAULT '',
  file_format text NOT NULL DEFAULT 'xlsx',
  storage_bucket text NOT NULL DEFAULT 'sap-imports',
  storage_path text NOT NULL,
  status text NOT NULL DEFAULT 'uploading'
    CHECK (status IN ('uploading', 'uploaded', 'staging', 'staged', 'matching', 'syncing', 'completed', 'failed')),
  stage text NOT NULL DEFAULT 'uploading',
  current_batch integer NOT NULL DEFAULT 0,
  total_batches integer NOT NULL DEFAULT 0,
  total_rows integer NOT NULL DEFAULT 0,
  unique_serials integer NOT NULL DEFAULT 0,
  duplicate_rows integer NOT NULL DEFAULT 0,
  staged_serials integer NOT NULL DEFAULT 0,
  matched_series_count integer NOT NULL DEFAULT 0,
  matched_equipos_count integer NOT NULL DEFAULT 0,
  validados_count integer NOT NULL DEFAULT 0,
  inconsistencies_count integer NOT NULL DEFAULT 0,
  unmatched_series_count integer NOT NULL DEFAULT 0,
  unmatched_equipos_count integer NOT NULL DEFAULT 0,
  upload_id uuid REFERENCES public.sap_uploads(id) ON DELETE SET NULL,
  session_id uuid REFERENCES public.sap_validation_sessions(id) ON DELETE SET NULL,
  error_message text,
  log_entries jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_sap_import_jobs_user_recent
  ON public.sap_import_jobs (created_by, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sap_import_jobs_status
  ON public.sap_import_jobs (status, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_sap_import_jobs_upload_id
  ON public.sap_import_jobs (upload_id)
  WHERE upload_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_sap_import_jobs_session_id
  ON public.sap_import_jobs (session_id)
  WHERE session_id IS NOT NULL;

ALTER TABLE public.sap_import_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sap_import_jobs FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.sap_import_jobs FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.sap_import_jobs TO authenticated;
GRANT ALL ON TABLE public.sap_import_jobs TO service_role;

DROP POLICY IF EXISTS sap_import_jobs_select_policy ON public.sap_import_jobs;
CREATE POLICY sap_import_jobs_select_policy
  ON public.sap_import_jobs
  FOR SELECT
  TO authenticated
  USING (
    created_by = (SELECT auth.uid())
    OR EXISTS (
      SELECT 1
      FROM public.user_roles ur
      WHERE ur.user_id = (SELECT auth.uid())
        AND ur.role::text IN ('admin', 'supervisor')
    )
  );

CREATE TABLE IF NOT EXISTS public.sap_import_staging (
  job_id uuid NOT NULL REFERENCES public.sap_import_jobs(id) ON DELETE CASCADE,
  serial_normalized text NOT NULL,
  material text,
  valuation text,
  PRIMARY KEY (job_id, serial_normalized)
);

ALTER TABLE public.sap_import_staging ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sap_import_staging FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.sap_import_staging FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.sap_import_staging TO service_role;

COMMENT ON TABLE public.sap_import_jobs IS
  '290: Estado durable y checkpoints de importación ETL G985 SAP.';
COMMENT ON TABLE public.sap_import_staging IS
  '290: Staging temporal por job_id para cruce set-based contra public.series.';

-- -----------------------------------------------------------------------------
-- 3) Índices parciales en `public.series` para acelerar JOIN set-based por slot
-- -----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_series_active_serial_normalized
  ON public.series (serial_normalized)
  WHERE service_order_id IS NOT NULL AND serial_normalized IS NOT NULL AND serial_normalized <> '';

CREATE INDEX IF NOT EXISTS idx_series_active_s2
  ON public.series (s2)
  WHERE service_order_id IS NOT NULL AND s2 IS NOT NULL AND s2 <> '';

CREATE INDEX IF NOT EXISTS idx_series_active_s3
  ON public.series (s3)
  WHERE service_order_id IS NOT NULL AND s3 IS NOT NULL AND s3 <> '';

CREATE INDEX IF NOT EXISTS idx_series_active_s4
  ON public.series (s4)
  WHERE service_order_id IS NOT NULL AND s4 IS NOT NULL AND s4 <> '';

-- -----------------------------------------------------------------------------
-- 4) RPC: Staging por lote con UNNEST e idempotencia (`sap_job_stage_batch`)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sap_job_stage_batch(
  p_job_id uuid,
  p_batch_index integer,
  p_total_batches integer,
  p_serials text[],
  p_materials text[],
  p_valuations text[]
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_inserted integer := 0;
  v_total_staged integer := 0;
  v_is_last boolean := (p_batch_index >= p_total_batches);
BEGIN
  IF p_job_id IS NULL THEN
    RAISE EXCEPTION 'JOB_ID_REQUIRED';
  END IF;

  INSERT INTO public.sap_import_staging (job_id, serial_normalized, material, valuation)
  SELECT
    p_job_id,
    u.sn,
    NULLIF(trim(u.mat), ''),
    NULLIF(trim(u.val), '')
  FROM unnest(
    coalesce(p_serials, '{}'::text[]),
    coalesce(p_materials, '{}'::text[]),
    coalesce(p_valuations, '{}'::text[])
  ) AS u(sn, mat, val)
  WHERE u.sn IS NOT NULL AND u.sn <> ''
  ON CONFLICT (job_id, serial_normalized) DO UPDATE
    SET material = COALESCE(public.sap_import_staging.material, EXCLUDED.material),
        valuation = COALESCE(public.sap_import_staging.valuation, EXCLUDED.valuation);

  GET DIAGNOSTICS v_inserted = ROW_COUNT;

  SELECT count(*)::int INTO v_total_staged
  FROM public.sap_import_staging
  WHERE job_id = p_job_id;

  UPDATE public.sap_import_jobs
  SET status = CASE WHEN v_is_last THEN 'staged' ELSE 'staging' END,
      stage = CASE WHEN v_is_last THEN 'staged' ELSE 'staging' END,
      current_batch = GREATEST(current_batch, p_batch_index),
      total_batches = GREATEST(total_batches, p_total_batches),
      staged_serials = v_total_staged,
      updated_at = now()
  WHERE id = p_job_id;

  RETURN jsonb_build_object(
    'job_id', p_job_id,
    'batch_index', p_batch_index,
    'total_batches', p_total_batches,
    'batch_rows', v_inserted,
    'staged_serials', v_total_staged,
    'status', CASE WHEN v_is_last THEN 'staged' ELSE 'staging' END
  );
END;
$$;

-- -----------------------------------------------------------------------------
-- 5) RPC: Cruce en cascada set-based + sincronización atómica (`sap_job_finalize_etl`)
-- -----------------------------------------------------------------------------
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

  -- Idempotencia: si ya finalizó, devolver resultado persistido sin re-ejecutar.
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

  -- Actualizar estadísticas de la tabla de staging para asegurar Hash Join / Index Scan
  ANALYZE public.sap_import_staging;

  -- OS despachadas (excluidas del universo de revalidación según migración 20260905010828)
  CREATE TEMP TABLE tmp_sap_dispatched_os (
    id uuid PRIMARY KEY
  ) ON COMMIT DROP;

  INSERT INTO tmp_sap_dispatched_os (id)
  SELECT DISTINCT s.service_order_id
  FROM public.series s
  WHERE s.service_order_id IS NOT NULL
    AND s.current_status::text = 'dispatched';

  ANALYZE tmp_sap_dispatched_os;

  -- Cruce en cascada por las 4 columnas (serial_normalized, s2, s3, s4) deduplicado por (series_id, matched_norm)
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

  -- Series TC únicas con coincidencia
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

  -- Equipos (service_orders) con coincidencia y regla de inconsistencia (>2 materiales distintos)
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

  -- Registro de carga y sesión activa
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

  -- Actualizar series con match (excluyendo OS despachadas)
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

  -- Actualizar equipos con match (excluyendo OS despachadas)
  UPDATE public.service_orders so
  SET sap_integration_status = e.sap_integration_status,
      last_sap_sync = now()
  FROM tmp_sap_matched_equipos e
  WHERE so.id = e.id
    AND NOT EXISTS (
      SELECT 1 FROM tmp_sap_dispatched_os d WHERE d.id = so.id
    );

  -- Alinear series hermanas de equipos validados (regla migración 185)
  UPDATE public.series s
  SET sap_status = 'Validado',
      sap_validation_id = v_session_id
  FROM tmp_sap_matched_equipos e
  WHERE s.service_order_id = e.id
    AND NOT EXISTS (
      SELECT 1 FROM tmp_sap_matched_series m WHERE m.id = s.id
    )
    AND COALESCE(s.sap_status, '') IS DISTINCT FROM 'Validado';

  -- Reset set-based de equipos y series sin coincidencia (solo en planta / no despachadas)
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

  -- Detalle forense (tope 5,000 registros para consulta forense ágil)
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

  -- Limpiar staging del job finalizado
  DELETE FROM public.sap_import_staging
  WHERE job_id = p_job_id;

  -- Actualizar estado final del job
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

REVOKE ALL ON FUNCTION public.sap_job_stage_batch(uuid, integer, integer, text[], text[], text[])
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sap_job_finalize_etl(uuid, boolean)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.sap_job_stage_batch(uuid, integer, integer, text[], text[], text[])
  TO service_role;
GRANT EXECUTE ON FUNCTION public.sap_job_finalize_etl(uuid, boolean)
  TO service_role;

-- Espejo en schema internal si existe (para rpcInternal)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'internal') THEN
    EXECUTE $fn$
      CREATE OR REPLACE FUNCTION internal.sap_job_stage_batch(
        p_job_id uuid,
        p_batch_index integer,
        p_total_batches integer,
        p_serials text[],
        p_materials text[],
        p_valuations text[]
      )
      RETURNS jsonb
      LANGUAGE sql
      SECURITY DEFINER
      SET search_path = public
      AS $s$
        SELECT public.sap_job_stage_batch(
          p_job_id, p_batch_index, p_total_batches, p_serials, p_materials, p_valuations
        )
      $s$
    $fn$;

    EXECUTE $fn$
      CREATE OR REPLACE FUNCTION internal.sap_job_finalize_etl(
        p_job_id uuid,
        p_reset_unmatched boolean DEFAULT true
      )
      RETURNS jsonb
      LANGUAGE sql
      SECURITY DEFINER
      SET search_path = public
      AS $s$
        SELECT public.sap_job_finalize_etl(p_job_id, p_reset_unmatched)
      $s$
    $fn$;

    EXECUTE 'GRANT EXECUTE ON FUNCTION internal.sap_job_stage_batch(uuid, integer, integer, text[], text[], text[]) TO service_role';
    EXECUTE 'GRANT EXECUTE ON FUNCTION internal.sap_job_finalize_etl(uuid, boolean) TO service_role';
  END IF;
END $$;

-- =============================================================================
-- 7) Optimización de Dashboard SAP (evita timeout de 60s en /api/sap/dashboard)
-- =============================================================================
CREATE INDEX IF NOT EXISTS idx_series_active_sap_status
  ON public.series (sap_status)
  WHERE service_order_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_series_dispatched_os
  ON public.series (service_order_id)
  WHERE service_order_id IS NOT NULL AND current_status = 'dispatched';

CREATE OR REPLACE FUNCTION public.count_sap_integration_kpis()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
WITH dispatched_series_os AS MATERIALIZED (
  SELECT DISTINCT s.service_order_id AS id
  FROM public.series s
  WHERE s.service_order_id IS NOT NULL
    AND s.current_status::text = 'dispatched'
),
classified_os AS (
  SELECT
    so.sap_integration_status,
    (
      upper(trim(coalesce(so.status, ''))) IN ('DESPACHADO', 'CERRADO')
      OR d.id IS NOT NULL
    ) AS is_dispatched,
    (
      upper(trim(coalesce(so.status, ''))) IN (
        'DEVUELTO',
        'DEVUELTO_A_AGENCIA',
        'DEVUELTO_BLOQUE'
      )
    ) AS is_devuelto
  FROM public.service_orders so
  LEFT JOIN dispatched_series_os d ON d.id = so.id
),
agg AS (
  SELECT
    count(*)::bigint AS historico,
    count(*) FILTER (WHERE is_dispatched)::bigint AS despachadas,
    count(*) FILTER (WHERE is_devuelto)::bigint AS devueltas,
    count(*) FILTER (WHERE NOT is_dispatched AND NOT is_devuelto)::bigint AS en_planta,
    count(*) FILTER (
      WHERE NOT is_dispatched AND NOT is_devuelto AND sap_integration_status = 'Validado SAP'
    )::bigint AS validados,
    count(*) FILTER (
      WHERE NOT is_dispatched AND NOT is_devuelto AND sap_integration_status = 'Pendiente Validación'
    )::bigint AS pendientes,
    count(*) FILTER (
      WHERE NOT is_dispatched AND NOT is_devuelto AND sap_integration_status = 'Sin Coincidencia'
    )::bigint AS sin_coincidencia,
    count(*) FILTER (
      WHERE NOT is_dispatched AND NOT is_devuelto AND sap_integration_status = 'Pendiente Revisión'
    )::bigint AS inconsistentes,
    count(*) FILTER (
      WHERE NOT is_dispatched AND NOT is_devuelto AND sap_integration_status = 'Obsoleto'
    )::bigint AS obsoletos,
    count(*) FILTER (WHERE sap_integration_status = 'Validado SAP')::bigint AS historico_validados,
    count(*) FILTER (WHERE sap_integration_status = 'Pendiente Validación')::bigint AS historico_pendientes,
    count(*) FILTER (WHERE sap_integration_status = 'Sin Coincidencia')::bigint AS historico_sin_coincidencia,
    count(*) FILTER (WHERE sap_integration_status = 'Pendiente Revisión')::bigint AS historico_inconsistentes,
    count(*) FILTER (WHERE sap_integration_status = 'Obsoleto')::bigint AS historico_obsoletos
  FROM classified_os
)
SELECT jsonb_build_object(
  'historico', historico,
  'despachadas', despachadas,
  'devueltas', devueltas,
  'enPlanta', en_planta,
  'validados', validados,
  'pendientes', pendientes,
  'sinCoincidencia', sin_coincidencia,
  'inconsistentes', inconsistentes,
  'obsoletos', obsoletos,
  'historicoValidados', historico_validados,
  'historicoPendientes', historico_pendientes,
  'historicoSinCoincidencia', historico_sin_coincidencia,
  'historicoInconsistentes', historico_inconsistentes,
  'historicoObsoletos', historico_obsoletos
)
FROM agg;
$$;

NOTIFY pgrst, 'reload schema';
