-- 354 — G985 intelligent import: soft-fail conflicts, versioned snapshot, G16 guards.
-- Número 354: 353 ya está ocupado por dispatch_pallet_rpc_idempotency_rls.
-- Does not rewrite 290/325/337/347/348. Apply on QA only until GO + backup.

-- -----------------------------------------------------------------------------
-- 1) Job metrics + completed_with_observations
-- -----------------------------------------------------------------------------
ALTER TABLE public.sap_import_jobs
  ADD COLUMN IF NOT EXISTS conflict_serials_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS equivalent_duplicate_rows integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS processed_serials_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS duration_ms integer;

DO $$
DECLARE
  v_con text;
BEGIN
  FOR v_con IN
    SELECT c.conname
    FROM pg_constraint c
    WHERE c.conrelid = 'public.sap_import_jobs'::regclass
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%status%'
  LOOP
    EXECUTE format('ALTER TABLE public.sap_import_jobs DROP CONSTRAINT %I', v_con);
  END LOOP;
END
$$;

ALTER TABLE public.sap_import_jobs
  ADD CONSTRAINT sap_import_jobs_status_check
  CHECK (status IN (
    'uploading', 'uploaded', 'staging', 'staged', 'matching', 'syncing',
    'completed', 'completed_with_observations', 'failed'
  ));

-- -----------------------------------------------------------------------------
-- 2) Append-only inconsistencies (per job; never overwrite historical jobs)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sap_g985_import_inconsistencies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id uuid NOT NULL REFERENCES public.sap_import_jobs(id) ON DELETE RESTRICT,
  file_name text NOT NULL DEFAULT '',
  file_hash text NOT NULL DEFAULT '',
  serial_raw text NOT NULL DEFAULT '',
  serial_normalized text NOT NULL,
  excel_row_number integer NOT NULL,
  material text,
  material_text text,
  centro text,
  almacen text,
  lote text,
  lote_stock text,
  valuation text,
  status_sap text,
  sap_modified_at timestamptz,
  inconsistency_type text NOT NULL
    CHECK (inconsistency_type IN (
      'CONFLICTO_MATERIAL',
      'CONFLICTO_VALORACION',
      'CONFLICTO_MATERIAL_VALORACION',
      'DUPLICADO_EQUIVALENTE',
      'LONGITUD_INVALIDA'
    )),
  reconciliation_status text NOT NULL DEFAULT 'pending'
    CHECK (reconciliation_status IN ('pending', 'resolved', 'wont_fix')),
  resolved_by uuid,
  resolved_at timestamptz,
  resolution_justification text,
  previous_value jsonb,
  confirmed_value jsonb,
  evidence_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (job_id, serial_normalized, excel_row_number)
);

CREATE INDEX IF NOT EXISTS idx_sap_g985_inconsistencies_job
  ON public.sap_g985_import_inconsistencies (job_id, inconsistency_type);

CREATE INDEX IF NOT EXISTS idx_sap_g985_inconsistencies_serial_pending
  ON public.sap_g985_import_inconsistencies (serial_normalized, job_id)
  WHERE reconciliation_status = 'pending'
    AND inconsistency_type <> 'DUPLICADO_EQUIVALENTE';

ALTER TABLE public.sap_g985_import_inconsistencies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sap_g985_import_inconsistencies FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.sap_g985_import_inconsistencies FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.sap_g985_import_inconsistencies TO authenticated;
GRANT ALL ON TABLE public.sap_g985_import_inconsistencies TO service_role;

DROP POLICY IF EXISTS sap_g985_import_inconsistencies_select ON public.sap_g985_import_inconsistencies;
CREATE POLICY sap_g985_import_inconsistencies_select
  ON public.sap_g985_import_inconsistencies
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.sap_import_jobs j
      WHERE j.id = job_id
        AND (
          j.created_by = (SELECT auth.uid())
          OR EXISTS (
            SELECT 1
            FROM public.user_roles ur
            WHERE ur.user_id = (SELECT auth.uid())
              AND ur.role::text IN ('admin', 'supervisor')
          )
        )
    )
  );

-- -----------------------------------------------------------------------------
-- 3) Version metadata (no second inventory copy)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sap_g985_inventory_versions (
  job_id uuid PRIMARY KEY REFERENCES public.sap_import_jobs(id) ON DELETE RESTRICT,
  file_hash text NOT NULL DEFAULT '',
  file_name text NOT NULL DEFAULT '',
  published_at timestamptz NOT NULL DEFAULT now(),
  published_by uuid,
  row_count integer NOT NULL DEFAULT 0,
  conflict_count integer NOT NULL DEFAULT 0,
  previous_job_id uuid REFERENCES public.sap_import_jobs(id) ON DELETE SET NULL,
  authorize_supersede boolean NOT NULL DEFAULT false,
  supersede_authorized_by uuid
);

ALTER TABLE public.sap_g985_inventory_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sap_g985_inventory_versions FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.sap_g985_inventory_versions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.sap_g985_inventory_versions TO authenticated;
GRANT ALL ON TABLE public.sap_g985_inventory_versions TO service_role;

DROP POLICY IF EXISTS sap_g985_inventory_versions_select ON public.sap_g985_inventory_versions;
CREATE POLICY sap_g985_inventory_versions_select
  ON public.sap_g985_inventory_versions
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.user_roles ur
      WHERE ur.user_id = (SELECT auth.uid())
        AND ur.role::text IN ('admin', 'supervisor')
    )
    OR EXISTS (
      SELECT 1
      FROM public.sap_import_jobs j
      WHERE j.id = job_id
        AND j.created_by = (SELECT auth.uid())
    )
  );

-- -----------------------------------------------------------------------------
-- 4) Open conflict helper (current published snapshot job only)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sap_g985_serial_has_open_conflict(p_serial text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  v_norm text;
  v_job uuid;
BEGIN
  v_norm := public.normalize_equipment_serial(coalesce(p_serial, ''));
  IF v_norm IS NULL OR v_norm = '' THEN
    RETURN false;
  END IF;
  SELECT i.snapshot_job_id INTO v_job
  FROM public.sap_g985_serial_inventory i
  LIMIT 1;
  IF v_job IS NULL THEN
    RETURN false;
  END IF;
  RETURN EXISTS (
    SELECT 1
    FROM public.sap_g985_import_inconsistencies inc
    WHERE inc.job_id = v_job
      AND inc.serial_normalized = v_norm
      AND inc.reconciliation_status = 'pending'
      AND inc.inconsistency_type <> 'DUPLICADO_EQUIVALENTE'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.sap_g985_serial_has_open_conflict(text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.sap_g985_serial_has_open_conflict(text)
  TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 5) Publish snapshot: skip pending conflicts, version row, stale guard
-- -----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.sap_g985_publish_inventory_snapshot(uuid);

CREATE OR REPLACE FUNCTION public.sap_g985_publish_inventory_snapshot(
  p_job_id uuid,
  p_authorize_supersede boolean DEFAULT false,
  p_authorize_by uuid DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  v_job public.sap_import_jobs%ROWTYPE;
  v_current_job uuid;
  v_current_created timestamptz;
  v_conflict_count integer := 0;
  v_row_count integer := 0;
  v_role_ok boolean := false;
BEGIN
  IF p_job_id IS NULL THEN
    RAISE EXCEPTION 'JOB_ID_REQUIRED';
  END IF;

  SELECT * INTO v_job FROM public.sap_import_jobs WHERE id = p_job_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'JOB_NOT_FOUND';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.sap_import_staging s WHERE s.job_id = p_job_id) THEN
    RETURN;
  END IF;

  SELECT i.snapshot_job_id INTO v_current_job
  FROM public.sap_g985_serial_inventory i
  LIMIT 1;

  IF v_current_job IS NOT NULL AND v_current_job IS DISTINCT FROM p_job_id THEN
    SELECT created_at INTO v_current_created
    FROM public.sap_import_jobs
    WHERE id = v_current_job;
    IF v_current_created IS NOT NULL AND v_current_created > v_job.created_at THEN
      IF coalesce(p_authorize_supersede, false) IS NOT TRUE THEN
        RAISE EXCEPTION 'SAP_STALE_PUBLISH: Un inventario G985 más reciente ya está publicado. Requiere autorización de supervisor.';
      END IF;
      IF p_authorize_by IS NULL THEN
        RAISE EXCEPTION 'SAP_STALE_PUBLISH: Autorización de supersede sin usuario.';
      END IF;
      SELECT EXISTS (
        SELECT 1 FROM public.user_roles ur
        WHERE ur.user_id = p_authorize_by
          AND ur.role::text IN ('admin', 'supervisor')
      ) INTO v_role_ok;
      IF NOT v_role_ok THEN
        RAISE EXCEPTION 'SAP_STALE_PUBLISH: Solo admin/supervisor puede autorizar supersede.';
      END IF;
    END IF;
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

  UPDATE public.sap_g985_import_inconsistencies inc
  SET previous_value = jsonb_build_object(
    'material', inv.material,
    'valuation', inv.valuation,
    'snapshot_job_id', inv.snapshot_job_id,
    'snapshotted_at', inv.snapshotted_at,
    'note', 'Valor histórico previo; no vigente automáticamente'
  )
  FROM public.sap_g985_serial_inventory inv
  WHERE inc.job_id = p_job_id
    AND inc.serial_normalized = inv.serial_normalized
    AND inc.previous_value IS NULL
    AND inc.inconsistency_type <> 'DUPLICADO_EQUIVALENTE';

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
    AND NOT EXISTS (
      SELECT 1
      FROM public.sap_g985_import_inconsistencies inc
      WHERE inc.job_id = p_job_id
        AND inc.serial_normalized = stg.serial_normalized
        AND inc.reconciliation_status = 'pending'
        AND inc.inconsistency_type <> 'DUPLICADO_EQUIVALENTE'
    )
  ORDER BY stg.serial_normalized;

  GET DIAGNOSTICS v_row_count = ROW_COUNT;

  SELECT count(DISTINCT inc.serial_normalized)::int INTO v_conflict_count
  FROM public.sap_g985_import_inconsistencies inc
  WHERE inc.job_id = p_job_id
    AND inc.reconciliation_status = 'pending'
    AND inc.inconsistency_type <> 'DUPLICADO_EQUIVALENTE';

  INSERT INTO public.sap_g985_inventory_versions (
    job_id, file_hash, file_name, published_at, published_by,
    row_count, conflict_count, previous_job_id,
    authorize_supersede, supersede_authorized_by
  ) VALUES (
    p_job_id,
    coalesce(v_job.file_hash, ''),
    coalesce(v_job.file_name, ''),
    now(),
    v_job.created_by,
    v_row_count,
    v_conflict_count,
    v_current_job,
    coalesce(p_authorize_supersede, false) AND v_current_job IS DISTINCT FROM p_job_id
      AND v_current_created IS NOT NULL AND v_current_created > v_job.created_at,
    CASE
      WHEN coalesce(p_authorize_supersede, false) AND v_current_created IS NOT NULL
        AND v_current_created > v_job.created_at
      THEN p_authorize_by
      ELSE NULL
    END
  )
  ON CONFLICT (job_id) DO UPDATE
  SET published_at = excluded.published_at,
      row_count = excluded.row_count,
      conflict_count = excluded.conflict_count,
      file_hash = excluded.file_hash,
      file_name = excluded.file_name;

  ANALYZE public.sap_g985_serial_inventory;
END;
$$;

REVOKE ALL ON FUNCTION public.sap_g985_publish_inventory_snapshot(uuid, boolean, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sap_g985_publish_inventory_snapshot(uuid, boolean, uuid)
  TO service_role;

-- -----------------------------------------------------------------------------
-- 6) Finalize: idempotent terminal observations + observations status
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
  v_conflict_serials integer := 0;
  v_terminal text;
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

  IF v_job.status IN ('completed', 'completed_with_observations') THEN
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
      'conflict_serials_count', v_job.conflict_serials_count,
      'status', v_job.status,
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

  CREATE TEMP TABLE tmp_sap_observed_serials (
    serial_normalized text PRIMARY KEY
  ) ON COMMIT DROP;

  INSERT INTO tmp_sap_observed_serials (serial_normalized)
  SELECT DISTINCT inc.serial_normalized
  FROM public.sap_g985_import_inconsistencies inc
  WHERE inc.job_id = p_job_id
    AND inc.reconciliation_status = 'pending'
    AND inc.inconsistency_type <> 'DUPLICADO_EQUIVALENTE'
    AND inc.serial_normalized IS NOT NULL
    AND inc.serial_normalized <> '';

  ANALYZE tmp_sap_observed_serials;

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
      )
      AND NOT EXISTS (
        SELECT 1
        FROM public.series s
        WHERE s.service_order_id = so.id
          AND (
            EXISTS (
              SELECT 1 FROM tmp_sap_observed_serials o
              WHERE o.serial_normalized = coalesce(s.serial_normalized, '')
            )
            OR EXISTS (
              SELECT 1 FROM tmp_sap_observed_serials o
              WHERE o.serial_normalized = coalesce(s.s2, '')
            )
            OR EXISTS (
              SELECT 1 FROM tmp_sap_observed_serials o
              WHERE o.serial_normalized = coalesce(s.s3, '')
            )
            OR EXISTS (
              SELECT 1 FROM tmp_sap_observed_serials o
              WHERE o.serial_normalized = coalesce(s.s4, '')
            )
          )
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
      )
      AND NOT EXISTS (
        SELECT 1 FROM tmp_sap_observed_serials o
        WHERE o.serial_normalized = coalesce(s.serial_normalized, '')
           OR o.serial_normalized = coalesce(s.s2, '')
           OR o.serial_normalized = coalesce(s.s3, '')
           OR o.serial_normalized = coalesce(s.s4, '')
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

  SELECT count(DISTINCT inc.serial_normalized)::int INTO v_conflict_serials
  FROM public.sap_g985_import_inconsistencies inc
  WHERE inc.job_id = p_job_id
    AND inc.inconsistency_type IN (
      'CONFLICTO_MATERIAL',
      'CONFLICTO_VALORACION',
      'CONFLICTO_MATERIAL_VALORACION'
    );

  v_terminal := CASE
    WHEN v_conflict_serials > 0
      OR EXISTS (
        SELECT 1
        FROM public.sap_g985_import_inconsistencies inc
        WHERE inc.job_id = p_job_id
          AND inc.inconsistency_type = 'LONGITUD_INVALIDA'
      )
    THEN 'completed_with_observations'
    ELSE 'completed'
  END;

  UPDATE public.sap_import_jobs
  SET status = v_terminal,
      stage = v_terminal,
      upload_id = v_upload_id,
      session_id = v_session_id,
      matched_series_count = v_series_matched,
      matched_equipos_count = v_equipos_matched,
      validados_count = v_validados,
      inconsistencies_count = v_inconsistencias,
      unmatched_series_count = v_series_unmatched,
      unmatched_equipos_count = v_equipos_unmatched,
      conflict_serials_count = v_conflict_serials,
      processed_serials_count = coalesce(v_job.staged_serials, 0),
      duration_ms = GREATEST(1, (EXTRACT(EPOCH FROM (now() - v_job.created_at)) * 1000)::int),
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
    'conflict_serials_count', v_conflict_serials,
    'status', v_terminal,
    'time_str', v_time_str
  );
END;
$$;

ALTER FUNCTION public.sap_job_finalize_etl(uuid, boolean) SET statement_timeout = '300s';

REVOKE ALL ON FUNCTION public.sap_job_finalize_etl(uuid, boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sap_job_finalize_etl(uuid, boolean)
  TO service_role;

-- -----------------------------------------------------------------------------
-- 7) PX preflight + capture: conflict ≠ not_found
-- -----------------------------------------------------------------------------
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
  PERFORM public.app_assert_any_role('admin', 'supervisor', 'receptor_px', 'receptor_cac');

  IF NOT public.sap_g985_published_inventory_is_ready() THEN
    RETURN jsonb_build_object('outcome', 'inventory_unavailable');
  END IF;
  v_norm := public.normalize_equipment_serial(coalesce(p_serial, ''));
  IF v_norm IS NULL OR v_norm = '' THEN
    RETURN jsonb_build_object('outcome', 'invalid_serial');
  END IF;
  IF public.sap_g985_serial_has_open_conflict(v_norm) THEN
    RETURN jsonb_build_object(
      'outcome', 'sap_conflict',
      'serial_normalized', v_norm,
      'code', 'SAP_SERIAL_CONFLICT',
      'message', 'Serie con inconsistencia SAP G985 pendiente. No se permite el ingreso como Obsoleto.'
    );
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

REVOKE ALL ON FUNCTION public.sap_g985_px_obsolete_scan_preflight(text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.sap_g985_px_obsolete_scan_preflight(text)
  TO authenticated, service_role;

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
      IF public.sap_g985_serial_has_open_conflict(v_sap_norm) THEN
        PERFORM public.px_log_activity(
          p_reception_id, p_box_id, 'capture_rejected_sap',
          coalesce(p_operator_name, 'Operador') || ' rechazó ' || v_sn || ' (conflicto SAP)',
          p_captured_by, p_operator_name,
          jsonb_build_object('serial', v_sn, 'serial_normalized', v_sap_norm, 'reason', 'sap_conflict')
        );
        RAISE EXCEPTION 'SAP_SERIAL_CONFLICT: Serie con inconsistencia SAP G985 pendiente. No se permite el ingreso como Obsoleto.';
      END IF;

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

-- -----------------------------------------------------------------------------
-- 8) Tarimas: refuse SAP-dependent ops when serial has open G985 conflict
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.dispatch_pallet_scan_add_tx(
  p_pallet_id uuid,
  p_token text,
  p_operator_id uuid,
  p_idempotency_key uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_p public.dispatch_pallets%ROWTYPE;
  v_cached jsonb;
  v_sid uuid;
  v_os uuid;
  v_field text;
  v_amb boolean;
  v_s public.series%ROWTYPE;
  v_bucket text;
  v_ids uuid[];
  v_id uuid;
BEGIN
  PERFORM public.dispatch_pallet_assert_bodega_role();

  IF p_idempotency_key IS NOT NULL THEN
    v_cached := public.dispatch_pallet_idempotency_get(p_idempotency_key);
    IF v_cached IS NOT NULL THEN RETURN v_cached; END IF;
  END IF;

  SELECT * INTO v_p FROM public.dispatch_pallets WHERE id = p_pallet_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  IF v_p.status <> 'ABIERTA' THEN RAISE EXCEPTION 'PALLET_CLOSED'; END IF;
  IF v_p.criteria_confirmed_at IS NULL THEN RAISE EXCEPTION 'CRITERIA_NOT_CONFIRMED'; END IF;
  IF v_p.capacity IS NOT NULL AND v_p.item_count >= v_p.capacity THEN
    RAISE EXCEPTION 'CAPACITY_REACHED';
  END IF;

  SELECT series_id, service_order_id, match_field, is_ambiguous
  INTO v_sid, v_os, v_field, v_amb
  FROM public.series_resolve_scan_token(p_token);

  IF v_amb THEN RAISE EXCEPTION 'SCAN_AMBIGUOUS'; END IF;
  IF v_sid IS NULL THEN RAISE EXCEPTION 'SCAN_NOT_FOUND'; END IF;

  SELECT coalesce(array_agg(s.id ORDER BY s.id), '{}') INTO v_ids
  FROM public.series s
  WHERE s.service_order_id = v_os;

  IF v_ids IS NOT NULL AND array_length(v_ids, 1) IS NOT NULL THEN
    PERFORM 1 FROM public.series WHERE id = ANY (v_ids) FOR UPDATE;
  END IF;

  FOREACH v_id IN ARRAY coalesce(v_ids, ARRAY[]::uuid[]) LOOP
    IF NOT public.series_is_equipo_listo_eligible(v_id) THEN
      RAISE EXCEPTION 'NOT_IN_EQUIPO_LISTO';
    END IF;
    SELECT * INTO v_s FROM public.series WHERE id = v_id;
    IF public.sap_g985_serial_has_open_conflict(coalesce(v_s.serial_normalized, v_s.serial_number))
       OR public.sap_g985_serial_has_open_conflict(coalesce(v_s.s2, ''))
       OR public.sap_g985_serial_has_open_conflict(coalesce(v_s.s3, ''))
       OR public.sap_g985_serial_has_open_conflict(coalesce(v_s.s4, '')) THEN
      RAISE EXCEPTION 'SAP_SERIAL_CONFLICT: Serie con inconsistencia SAP G985 pendiente. No se autoriza operación de tarima.';
    END IF;
    IF upper(trim(coalesce(v_s.material, ''))) <> upper(trim(v_p.material_sap)) THEN
      RAISE EXCEPTION 'CONSOLIDATION_MISMATCH: material';
    END IF;
    v_bucket := public.dispatch_pallet_classify_valuation_bucket(v_s.valuation);
    IF v_bucket IS DISTINCT FROM v_p.valuation_bucket THEN
      RAISE EXCEPTION 'CONSOLIDATION_MISMATCH: valoración';
    END IF;
    IF v_s.brand_id IS DISTINCT FROM v_p.brand_id OR v_s.model_id IS DISTINCT FROM v_p.model_id THEN
      RAISE EXCEPTION 'CONSOLIDATION_MISMATCH: marca/modelo';
    END IF;
    IF coalesce(v_s.current_box_id::text, '') <> '' THEN
      RAISE EXCEPTION 'ALREADY_RESERVED: Outbound u otra caja';
    END IF;
  END LOOP;

  FOREACH v_id IN ARRAY coalesce(v_ids, ARRAY[]::uuid[]) LOOP
    INSERT INTO public.dispatch_logistics_reservations (series_id, service_order_id, reservation_kind, reservation_ref_id)
    VALUES (v_id, v_os, 'PALLET', p_pallet_id);

    INSERT INTO public.dispatch_pallet_items (
      pallet_id, series_id, service_order_id, scanned_token, scanned_match_field, added_by
    ) VALUES (
      p_pallet_id, v_id, v_os, public.dispatch_pallet_normalize_token(p_token), v_field, p_operator_id
    );
  END LOOP;

  UPDATE public.dispatch_pallets
  SET item_count = item_count + 1, updated_at = now()
  WHERE id = p_pallet_id;

  PERFORM public.dispatch_pallet_log_event(p_pallet_id, 'SCAN_ADD', p_operator_id,
    jsonb_build_object('token', public.dispatch_pallet_normalize_token(p_token), 'series_ids', v_ids));

  v_cached := jsonb_build_object(
    'success', true,
    'pallet_id', p_pallet_id,
    'item_count', (SELECT item_count FROM public.dispatch_pallets WHERE id = p_pallet_id),
    'service_order_id', v_os
  );

  IF p_idempotency_key IS NOT NULL THEN
    PERFORM public.dispatch_pallet_idempotency_put(p_idempotency_key, 'dispatch_pallet_scan_add_tx', p_operator_id, v_cached);
  END IF;
  RETURN v_cached;
END;
$$;

-- Resolve (RBAC admin/supervisor) — audit fields; UI may stay minimal.
CREATE OR REPLACE FUNCTION public.sap_g985_resolve_inconsistency(
  p_id uuid,
  p_status text,
  p_justification text,
  p_confirmed_value jsonb DEFAULT NULL,
  p_evidence_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  v_row public.sap_g985_import_inconsistencies%ROWTYPE;
BEGIN
  PERFORM public.app_assert_any_role('admin', 'supervisor');
  IF p_status NOT IN ('resolved', 'wont_fix') THEN
    RAISE EXCEPTION 'INVALID_RECONCILIATION_STATUS';
  END IF;
  IF nullif(trim(coalesce(p_justification, '')), '') IS NULL THEN
    RAISE EXCEPTION 'JUSTIFICATION_REQUIRED';
  END IF;

  UPDATE public.sap_g985_import_inconsistencies
  SET reconciliation_status = p_status,
      resolved_by = auth.uid(),
      resolved_at = now(),
      resolution_justification = trim(p_justification),
      confirmed_value = p_confirmed_value,
      evidence_note = p_evidence_note
  WHERE id = p_id
    AND reconciliation_status = 'pending'
    AND inconsistency_type <> 'DUPLICADO_EQUIVALENTE'
  RETURNING * INTO v_row;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'INCONSISTENCY_NOT_PENDING';
  END IF;

  RETURN jsonb_build_object(
    'id', v_row.id,
    'job_id', v_row.job_id,
    'serial_normalized', v_row.serial_normalized,
    'reconciliation_status', v_row.reconciliation_status
  );
END;
$$;

REVOKE ALL ON FUNCTION public.sap_g985_resolve_inconsistency(uuid, text, text, jsonb, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sap_g985_resolve_inconsistency(uuid, text, text, jsonb, text)
  TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
