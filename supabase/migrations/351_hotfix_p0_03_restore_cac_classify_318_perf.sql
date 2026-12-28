-- =============================================================================
-- P0-03 — Restaurar optimización certificada 318 tras regresión 317 en prod
-- =============================================================================
-- Evidencia prod: classify_equipment_batch_tx_validated_write sin serial_normalized;
-- migración 317 aplicada después de 318 (mismo patrón 305/306).
-- Cuerpo: 318_cac_classify_perf_setbased_and_tray.sql (series_active_service_order,
-- upsert_cac_tray_unit_from_os, classify_equipment_batch_tx_validated_write).
-- Rollback: re-aplicar 317_cac_classify_structured_unique_violation.sql (no recomendado).
-- =============================================================================
-- 318 — CAC-PERF-02 / CAC-PERF-04: Eliminación de Seq Scans en series +
--       consolidación single-pass en upsert_cac_tray_unit_from_os
-- =============================================================================
-- Basado en evidencia CAC-PERF-01 (tc-erp-isolated-cac):
--   1. series_active_service_order: garantiza lookup por s.serial_normalized
--      (idx_series_serial_normalized_active_lookup) y so.main_serial_normalized
--      (idx_so_main_serial_normalized_open) en lugar de normalize_equipment_serial(col).
--   2. classify_equipment_batch_tx_validated_write (preserva 100% contrato 317
--      GET STACKED DIAGNOSTICS + permisos REVOKE ALL):
--      Reemplaza normalize_equipment_serial(s.serial_number) por s.serial_normalized
--      en el cierre de OS terminales y en el guard por serie (evita Seq Scan sobre
--      ~220k filas de public.series por cada serie S1-S4).
--   3. upsert_cac_tray_unit_from_os: consolida 4-5 SELECT separados sobre
--      public.series WHERE service_order_id = p_os_id en 1 sola pasada agregada
--      (misma cardinalidad, ordenamiento S1 primero y reglas de estado).
--   4. Cero índices redundantes, cero cambios en RLS/RBAC, cero cambios en LAB/PX/QC.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.series_active_service_order(p_serial text)
RETURNS TABLE (
  service_order_id uuid,
  os_label text,
  status text,
  series_status text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH sn AS (
    SELECT public.normalize_equipment_serial(p_serial) AS serial
    WHERE public.is_valid_equipment_serial(p_serial)
  )
  SELECT
    so.id,
    so.os_label,
    so.status,
    s.current_status::text
  FROM sn
  JOIN public.series s
    ON s.serial_normalized = sn.serial
   AND s.service_order_id IS NOT NULL
  JOIN public.service_orders so ON so.id = s.service_order_id
  WHERE NOT public.service_order_status_is_closed(so.status)
    AND NOT public.series_status_is_terminal(s.current_status::text)

  UNION ALL

  SELECT
    so.id,
    so.os_label,
    so.status,
    NULL::text
  FROM sn
  JOIN public.service_orders so
    ON so.main_serial_normalized = sn.serial
  WHERE NOT public.service_order_status_is_closed(so.status)
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.series_active_service_order(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.series_active_service_order(text) TO authenticated, service_role;

COMMENT ON FUNCTION public.series_active_service_order(text) IS
  '318 (CAC-PERF-02): Lookup indexado por series.serial_normalized y service_orders.main_serial_normalized (sin Seq Scan).';

-- =============================================================================
-- CAC-PERF-04: upsert_cac_tray_unit_from_os — 1 sola pasada sobre public.series
-- =============================================================================
CREATE OR REPLACE FUNCTION public.upsert_cac_tray_unit_from_os(
  p_os_id uuid,
  p_classifier_name text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_os public.service_orders%ROWTYPE;
  v_rec public.receptions%ROWTYPE;
  v_rg public.reception_guides%ROWTYPE;
  v_sap public.sap_transfer_documents%ROWTYPE;
  v_model public.models%ROWTYPE;
  v_serials text[];
  v_series_ids uuid[];
  v_classified_at timestamptz;
  v_guide text;
  v_agency_raw text;
  v_unit_status text;
  v_unit_status_label text;
  v_os_number integer;
  v_excluded_reason text;
  v_is_active boolean := true;
  v_has_non_excluded boolean := false;
  v_has_returned boolean := false;
  v_has_non_returned boolean := false;
  v_has_recepcionado boolean := false;
  v_latest_status text;
  v_rec_status text;
  v_search_text text;
  v_classifier text;
BEGIN
  SELECT * INTO v_os FROM public.service_orders WHERE id = p_os_id;
  IF NOT FOUND OR COALESCE(v_os.os_label, '') NOT LIKE 'TC-%' THEN
    RETURN;
  END IF;

  SELECT * INTO v_rec FROM public.receptions WHERE id = v_os.reception_id;
  IF NOT FOUND OR lower(COALESCE(v_rec.source::text, '')) <> 'cac' THEN
    RETURN;
  END IF;

  v_rec_status := upper(trim(COALESCE(v_rec.status, '')));
  IF v_rec_status IN (
    'ELIMINADO', 'ELIMINADO POR BODEGA', 'DEVUELTO_A_AGENCIA', 'FINALIZADO', 'PROCESADO'
  ) THEN
    v_is_active := false;
    v_excluded_reason := 'reception_' || lower(v_rec_status);
  END IF;

  IF v_os.reception_guide_id IS NOT NULL THEN
    SELECT * INTO v_rg FROM public.reception_guides WHERE id = v_os.reception_guide_id;
  END IF;

  IF v_os.sap_transfer_id IS NOT NULL THEN
    SELECT * INTO v_sap FROM public.sap_transfer_documents WHERE id = v_os.sap_transfer_id;
  END IF;

  IF v_os.model_id IS NOT NULL THEN
    SELECT * INTO v_model FROM public.models WHERE id = v_os.model_id;
  END IF;

  -- Single-pass scan sobre public.series usando idx_series_service_order_id
  WITH os_series AS (
    SELECT
      s.id,
      s.serial_number,
      s.brand_id,
      s.current_status::text AS st,
      s.created_at,
      s.updated_at,
      CASE WHEN upper(trim(s.serial_number)) = upper(trim(v_os.main_serial)) THEN 0 ELSE 1 END AS main_rank
    FROM public.series s
    WHERE s.service_order_id = p_os_id
  )
  SELECT
    COALESCE(array_agg(serial_number ORDER BY main_rank, created_at) FILTER (WHERE brand_id IS NOT NULL), '{}'),
    COALESCE(array_agg(id ORDER BY main_rank, created_at) FILTER (WHERE brand_id IS NOT NULL), '{}'),
    COALESCE(bool_or(brand_id IS NOT NULL AND lower(COALESCE(st, '')) NOT IN ('in_scraps', 'dispatched')), false),
    COALESCE(bool_or(lower(COALESCE(st, '')) = 'returned'), false),
    COALESCE(bool_or(lower(COALESCE(st, '')) <> 'returned'), false),
    COALESCE(bool_or(upper(COALESCE(st, '')) = 'RECEPCIONADO_BODEGA_GENERAL'), false),
    (ARRAY_AGG(st ORDER BY updated_at DESC NULLS LAST) FILTER (WHERE brand_id IS NOT NULL))[1]
  INTO
    v_serials,
    v_series_ids,
    v_has_non_excluded,
    v_has_returned,
    v_has_non_returned,
    v_has_recepcionado,
    v_latest_status
  FROM os_series;

  IF COALESCE(array_length(v_serials, 1), 0) = 0 THEN
    v_is_active := false;
    v_excluded_reason := COALESCE(v_excluded_reason, 'no_series');
  ELSIF NOT v_has_non_excluded THEN
    v_is_active := false;
    v_excluded_reason := COALESCE(v_excluded_reason, 'series_excluded');
  END IF;

  v_guide := COALESCE(v_rg.guide_number, v_rec.guide_number, '---');
  v_agency_raw := NULLIF(trim(COALESCE(v_sap.agency, v_rg.agency, '')), '');

  v_classified_at := COALESCE(
    v_os.created_at,
    v_rg.classified_at,
    v_rec.created_at,
    now()
  );

  v_os_number := COALESCE(NULLIF(regexp_replace(COALESCE(v_os.os_label, ''), '\D', '', 'g'), '')::integer, 0);

  IF COALESCE(v_sap.status, '') = 'DEVUELTO_BLOQUE' THEN
    v_unit_status := 'returned';
    v_unit_status_label := 'Devuelto';
  ELSIF v_has_returned AND NOT v_has_non_returned THEN
    v_unit_status := 'returned';
    v_unit_status_label := 'Devuelto';
  ELSIF v_has_recepcionado OR COALESCE(v_sap.status, '') = 'PENDIENTE_INGRESO_BODEGA' THEN
    v_unit_status := 'RECEPCIONADO_BODEGA_GENERAL';
    v_unit_status_label := public.cac_tray_status_label(v_unit_status);
  ELSE
    v_unit_status := COALESCE(v_latest_status, '---');
    v_unit_status_label := public.cac_tray_status_label(v_unit_status);
  END IF;

  v_search_text := lower(concat_ws(' ',
    v_guide,
    v_os.os_label,
    COALESCE(v_sap.sap_document_number, ''),
    COALESCE(v_os.main_serial, ''),
    array_to_string(v_serials, ' ')
  ));

  v_classifier := COALESCE(
    public.resolve_cac_classifier_label(p_classifier_name),
    public.resolve_cac_classifier_label(v_rg.classified_by),
    public.extract_cac_classifier_from_notes(v_rec.notes)
  );

  INSERT INTO public.cac_tray_units (
    service_order_id, reception_id, sap_transfer_id, reception_guide_id,
    classified_at, os_label, os_number,
    guide_number, pilot_name, carrier, received_by_name,
    agency_code, agency_name, sap_document_number,
    unit_status, unit_status_label, reentry_count,
    tech_id, brand_id, model_id,
    serial_numbers, series_ids,
    search_text,
    is_active, excluded_reason, updated_at
  ) VALUES (
    p_os_id, v_rec.id, v_os.sap_transfer_id, v_os.reception_guide_id,
    v_classified_at, v_os.os_label, v_os_number,
    v_guide,
    NULLIF(trim(substring(COALESCE(v_rec.notes, '') FROM 'Piloto:\s*([^\n]+)')), ''),
    v_rec.carrier,
    v_classifier,
    v_agency_raw,
    v_agency_raw,
    COALESCE(v_sap.sap_document_number, '---'),
    v_unit_status, v_unit_status_label, COALESCE(v_os.reentry_count, 1),
    v_model.technology_id, v_os.brand_id, v_os.model_id,
    v_serials, v_series_ids,
    v_search_text,
    v_is_active, v_excluded_reason, now()
  )
  ON CONFLICT (service_order_id) DO UPDATE SET
    reception_id = EXCLUDED.reception_id,
    sap_transfer_id = EXCLUDED.sap_transfer_id,
    reception_guide_id = EXCLUDED.reception_guide_id,
    classified_at = EXCLUDED.classified_at,
    os_label = EXCLUDED.os_label,
    os_number = EXCLUDED.os_number,
    guide_number = EXCLUDED.guide_number,
    pilot_name = EXCLUDED.pilot_name,
    carrier = EXCLUDED.carrier,
    received_by_name = COALESCE(EXCLUDED.received_by_name, public.cac_tray_units.received_by_name),
    agency_code = EXCLUDED.agency_code,
    agency_name = EXCLUDED.agency_name,
    sap_document_number = EXCLUDED.sap_document_number,
    unit_status = EXCLUDED.unit_status,
    unit_status_label = EXCLUDED.unit_status_label,
    reentry_count = EXCLUDED.reentry_count,
    tech_id = EXCLUDED.tech_id,
    brand_id = EXCLUDED.brand_id,
    model_id = EXCLUDED.model_id,
    serial_numbers = EXCLUDED.serial_numbers,
    series_ids = EXCLUDED.series_ids,
    search_text = EXCLUDED.search_text,
    is_active = EXCLUDED.is_active,
    excluded_reason = EXCLUDED.excluded_reason,
    updated_at = now();
END;
$$;

-- =============================================================================
-- CAC-PERF-02: classify_equipment_batch_tx_validated_write (indexado sobre
--              serial_normalized y main_serial_normalized, preservando 317)
-- =============================================================================
CREATE OR REPLACE FUNCTION public.classify_equipment_batch_tx_validated_write(
  p_reception_id uuid,
  p_sap_transfer_id uuid,
  p_units jsonb,
  p_registered_by text DEFAULT NULL,
  p_correlation_id text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sap record;
  v_unit jsonb;
  v_main_serial text;
  v_main_key text;
  v_model_id uuid;
  v_brand_id uuid;
  v_material text;
  v_reentry_count integer;
  v_os_id uuid;
  v_os_rec public.service_orders%ROWTYPE;
  v_sn text;
  v_series_id uuid;
  v_processed integer := 0;
  v_skipped integer := 0;
  v_service_orders jsonb := '[]'::jsonb;
  v_series_ids jsonb := '[]'::jsonb;
  v_errors jsonb := '[]'::jsonb;
  v_correlation text;
  v_all_serials text[];
  v_sorted_serials text[];
  v_active record;
  v_seen_main text[] := ARRAY[]::text[];
  v_serial_owners jsonb := '{}'::jsonb;
  v_reuse boolean;
  v_unit_skip boolean;
  v_existing_os uuid;
  v_existing_main text;
  v_has_technical_error boolean := false;
  v_sqlstate text;
  v_constraint_name text;
  v_constraint_key text;
  v_table_name text;
  v_schema_name text;
  v_message_text text;
  v_exception_detail text;
  v_exception_context text;
BEGIN
  PERFORM set_config('statement_timeout', '300s', true);

  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  v_correlation := coalesce(nullif(trim(p_correlation_id), ''), p_reception_id::text);

  IF p_units IS NULL OR jsonb_typeof(p_units) <> 'array' OR jsonb_array_length(p_units) = 0 THEN
    RAISE EXCEPTION 'No hay equipos para clasificar.';
  END IF;

  SELECT * INTO v_sap
  FROM public.sap_transfer_documents
  WHERE id = p_sap_transfer_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Documento SAP no encontrado.';
  END IF;

  IF v_sap.reception_id <> p_reception_id THEN
    RAISE EXCEPTION 'El documento SAP no pertenece a la recepción indicada.';
  END IF;

  FOR v_unit IN SELECT value FROM jsonb_array_elements(p_units) AS t(value)
  LOOP
    v_unit_skip := false;
    v_main_serial := trim(COALESCE(v_unit->>'main_serial', ''));
    IF v_main_serial = '' OR NOT public.is_valid_equipment_serial(v_main_serial) THEN
      v_skipped := v_skipped + 1;
      v_errors := v_errors || jsonb_build_object(
        'main_serial', v_main_serial,
        'code', 'INVALID_MAIN_SERIAL',
        'error_category', 'operational_validation',
        'error', 'Serie principal inválida.'
      );
      CONTINUE;
    END IF;

    v_main_key := public.normalize_equipment_serial(v_main_serial);

    IF v_main_key = ANY (v_seen_main) THEN
      v_skipped := v_skipped + 1;
      v_errors := v_errors || jsonb_build_object(
        'main_serial', v_main_serial,
        'code', 'BATCH_DUPLICATE_MAIN',
        'error_category', 'operational_conflict',
        'error', format(
          'Serie duplicada: %s está repetida en este mismo lote. Quite el duplicado e intente de nuevo.',
          v_main_serial
        )
      );
      CONTINUE;
    END IF;
    v_seen_main := array_append(v_seen_main, v_main_key);

    PERFORM pg_advisory_xact_lock(hashtext('classify_identity:' || v_main_key));

    SELECT COALESCE(
      array_agg(DISTINCT public.normalize_equipment_serial(x)) FILTER (WHERE public.is_valid_equipment_serial(x)),
      ARRAY[v_main_key]
    )
    INTO v_all_serials
    FROM jsonb_array_elements_text(
      CASE
        WHEN v_unit->'all_series' IS NOT NULL AND jsonb_typeof(v_unit->'all_series') = 'array'
          THEN v_unit->'all_series'
        ELSE jsonb_build_array(v_main_serial)
      END
    ) AS t(x);

    IF NOT (v_main_key = ANY (v_all_serials)) THEN
      v_all_serials := array_append(v_all_serials, v_main_key);
    END IF;

    FOREACH v_sn IN ARRAY v_all_serials
    LOOP
      IF v_serial_owners ? v_sn THEN
        IF (v_serial_owners->>v_sn) IS DISTINCT FROM v_main_key THEN
          v_skipped := v_skipped + 1;
          v_errors := v_errors || jsonb_build_object(
            'main_serial', v_main_serial,
            'serial', v_sn,
            'code', 'BATCH_SERIAL_CROSS_EQUIPMENT',
            'error_category', 'operational_conflict',
            'error', format(
              'La serie %s ya fue reclamada por otro equipo en este mismo lote (S1 %s).',
              v_sn,
              v_serial_owners->>v_sn
            )
          );
          v_unit_skip := true;
          EXIT;
        END IF;
      ELSE
        v_serial_owners := v_serial_owners || jsonb_build_object(v_sn, v_main_key);
      END IF;
    END LOOP;

    IF v_unit_skip THEN
      CONTINUE;
    END IF;

    SELECT array_agg(x ORDER BY x)
    INTO v_sorted_serials
    FROM unnest(v_all_serials) AS t(x);

    FOREACH v_sn IN ARRAY v_sorted_serials
    LOOP
      PERFORM pg_advisory_xact_lock(hashtext('classify_identity:' || v_sn));
    END LOOP;

    v_reuse := false;
    v_os_id := NULL;

    -- Idempotencia S1 con lookup indexado
    SELECT * INTO v_active
    FROM public.series_active_service_order(v_main_key)
    LIMIT 1;

    IF FOUND AND v_active.service_order_id IS NOT NULL THEN
      SELECT * INTO v_os_rec
      FROM public.service_orders
      WHERE id = v_active.service_order_id;

      IF public.normalize_equipment_serial(v_os_rec.main_serial) = v_main_key
         AND v_os_rec.sap_transfer_id IS NOT DISTINCT FROM p_sap_transfer_id
         AND v_os_rec.reception_id IS NOT DISTINCT FROM p_reception_id THEN
        v_reuse := true;
        v_os_id := v_os_rec.id;
      ELSE
        v_skipped := v_skipped + 1;
        v_errors := v_errors || jsonb_build_object(
          'main_serial', v_main_serial,
          'active_os', v_active.os_label,
          'active_status', v_active.status,
          'code', 'ACTIVE_OS_CONTEXT_MISMATCH',
          'error_category', 'operational_conflict',
          'error', format(
            'Serie duplicada: %s ya está registrada con la orden %s (estado %s). No se puede ingresar de nuevo hasta cerrar o despachar ese ciclo.',
            v_main_serial,
            coalesce(v_active.os_label, v_active.service_order_id::text),
            v_active.status
          )
        );
        CONTINUE;
      END IF;
    END IF;

    -- Validación set-based de series secundarias (evita N+1 por serie)
    IF NOT v_reuse THEN
      SELECT q.sn, q.service_order_id, q.os_label, q.status, so_other.main_serial AS other_main
        INTO v_active
      FROM (
        SELECT u.sn, a.service_order_id, a.os_label, a.status
        FROM unnest(v_all_serials) AS u(sn)
        CROSS JOIN LATERAL public.series_active_service_order(u.sn) a
        WHERE a.service_order_id IS NOT NULL
      ) q
      JOIN public.service_orders so_other ON so_other.id = q.service_order_id
      WHERE public.normalize_equipment_serial(so_other.main_serial) IS DISTINCT FROM v_main_key
      LIMIT 1;

      IF FOUND AND v_active.service_order_id IS NOT NULL THEN
        v_skipped := v_skipped + 1;
        v_errors := v_errors || jsonb_build_object(
          'main_serial', v_main_serial,
          'serial', v_active.sn,
          'active_os', v_active.os_label,
          'active_status', v_active.status,
          'code', 'SERIAL_OWNED_BY_OTHER_EQUIPMENT',
          'error_category', 'operational_conflict',
          'error', format(
            'La serie %s ya pertenece al equipo %s (orden %s). No se puede fusionar con %s.',
            v_active.sn,
            v_active.other_main,
            coalesce(v_active.os_label, v_active.service_order_id::text),
            v_main_serial
          )
        );
        CONTINUE;
      END IF;
    END IF;

    v_model_id := NULLIF(trim(COALESCE(v_unit->>'model_id', '')), '')::uuid;
    v_brand_id := NULLIF(trim(COALESCE(v_unit->>'brand_id', '')), '')::uuid;
    v_material := NULLIF(trim(COALESCE(v_unit->>'material', '')), '');

    IF NOT v_reuse THEN
      -- Indexado sobre main_serial_normalized y s.serial_normalized (sin Seq Scan)
      UPDATE public.service_orders so
      SET status = 'DESPACHADO',
          closed_at = coalesce(so.closed_at, now())
      WHERE so.main_serial_normalized = v_main_key
        AND NOT public.service_order_status_is_closed(so.status)
        AND EXISTS (
          SELECT 1
          FROM public.series s
          WHERE s.serial_normalized = ANY (v_all_serials)
            AND public.series_status_is_terminal(s.current_status::text)
        );

      v_reentry_count := public.next_equipment_reentry_count(v_all_serials);

      BEGIN
        INSERT INTO public.service_orders (
          reception_id,
          reception_guide_id,
          sap_transfer_id,
          model_id,
          brand_id,
          main_serial,
          reentry_count,
          status
        ) VALUES (
          p_reception_id,
          v_sap.reception_guide_id,
          p_sap_transfer_id,
          v_model_id,
          v_brand_id,
          v_main_serial,
          v_reentry_count,
          'INGRESADO'
        )
        RETURNING * INTO v_os_rec;

        v_os_id := v_os_rec.id;
      EXCEPTION
        WHEN unique_violation THEN
          GET STACKED DIAGNOSTICS
            v_sqlstate = RETURNED_SQLSTATE,
            v_constraint_name = CONSTRAINT_NAME,
            v_table_name = TABLE_NAME,
            v_schema_name = SCHEMA_NAME,
            v_message_text = MESSAGE_TEXT,
            v_exception_detail = PG_EXCEPTION_DETAIL,
            v_exception_context = PG_EXCEPTION_CONTEXT;

          v_constraint_key := lower(coalesce(nullif(trim(v_constraint_name), ''), ''));

          RAISE WARNING 'INC-CAC-01 unique_violation corr=% sqlstate=% schema=% table=% constraint=% detail=% msg=% ctx=%',
            v_correlation,
            coalesce(v_sqlstate, ''),
            coalesce(v_schema_name, ''),
            coalesce(v_table_name, ''),
            coalesce(v_constraint_name, ''),
            coalesce(v_exception_detail, ''),
            coalesce(v_message_text, ''),
            coalesce(v_exception_context, '');

          IF v_constraint_key = 'uniq_service_orders_active_main_serial' THEN
            SELECT * INTO v_os_rec
            FROM public.service_orders so
            WHERE so.main_serial_normalized = v_main_key
              AND NOT public.service_order_status_is_closed(so.status)
            ORDER BY so.created_at DESC
            LIMIT 1;

            IF FOUND
               AND v_os_rec.sap_transfer_id IS NOT DISTINCT FROM p_sap_transfer_id
               AND v_os_rec.reception_id IS NOT DISTINCT FROM p_reception_id THEN
              v_reuse := true;
              v_os_id := v_os_rec.id;
            ELSIF FOUND THEN
              v_skipped := v_skipped + 1;
              v_errors := v_errors || jsonb_build_object(
                'main_serial', v_main_serial,
                'active_os', coalesce(v_os_rec.os_label, v_os_rec.id::text),
                'active_status', v_os_rec.status,
                'code', 'ACTIVE_MAIN_SERIAL_CONFLICT',
                'error_category', 'operational_conflict',
                'is_technical_error', false,
                'constraint_name', v_constraint_name,
                'correlation_id', v_correlation,
                'error', format(
                  'Serie duplicada: %s ya está registrada con la orden %s (estado %s). No se puede ingresar de nuevo hasta cerrar o despachar ese ciclo.',
                  v_main_serial,
                  coalesce(v_os_rec.os_label, v_os_rec.id::text),
                  v_os_rec.status
                )
              );
              CONTINUE;
            ELSE
              v_has_technical_error := true;
              v_skipped := v_skipped + 1;
              v_errors := v_errors || jsonb_build_object(
                'main_serial', v_main_serial,
                'code', 'CONCURRENT_CLASSIFICATION',
                'error_category', 'technical_concurrency',
                'is_technical_error', true,
                'constraint_name', v_constraint_name,
                'correlation_id', v_correlation,
                'error', 'Conflicto concurrente al crear la orden de servicio. Verifique si el equipo ya fue procesado e intente nuevamente.'
              );
              CONTINUE;
            END IF;

          ELSIF v_constraint_key = 'uq_service_orders_open_per_series' THEN
            SELECT q.sn, q.service_order_id, q.os_label, q.status
              INTO v_active
            FROM (
              SELECT sn, a.*
              FROM unnest(v_all_serials) AS u(sn)
              CROSS JOIN LATERAL public.series_active_service_order(u.sn) a
              LIMIT 1
            ) q;

            IF FOUND AND v_active.service_order_id IS NOT NULL THEN
              v_skipped := v_skipped + 1;
              v_errors := v_errors || jsonb_build_object(
                'main_serial', v_main_serial,
                'serial', v_active.sn,
                'active_os', coalesce(v_active.os_label, v_active.service_order_id::text),
                'active_status', v_active.status,
                'code', 'ACTIVE_SERIES_CONFLICT',
                'error_category', 'operational_conflict',
                'is_technical_error', false,
                'constraint_name', v_constraint_name,
                'correlation_id', v_correlation,
                'error', format(
                  'La serie asociada %s ya pertenece a la orden activa %s (estado %s).',
                  v_active.sn,
                  coalesce(v_active.os_label, v_active.service_order_id::text),
                  v_active.status
                )
              );
            ELSE
              v_has_technical_error := true;
              v_skipped := v_skipped + 1;
              v_errors := v_errors || jsonb_build_object(
                'main_serial', v_main_serial,
                'code', 'CONCURRENT_CLASSIFICATION',
                'error_category', 'technical_concurrency',
                'is_technical_error', true,
                'constraint_name', v_constraint_name,
                'correlation_id', v_correlation,
                'error', 'Conflicto concurrente sobre la serie asociada al crear la orden de servicio. Intente nuevamente.'
              );
            END IF;
            CONTINUE;

          ELSIF v_constraint_key = 'uq_service_orders_os_label'
             OR v_constraint_key LIKE '%os_label%'
             OR v_constraint_key LIKE '%os_number%' THEN
            v_has_technical_error := true;
            v_skipped := v_skipped + 1;
            v_errors := v_errors || jsonb_build_object(
              'main_serial', v_main_serial,
              'code', 'OS_NUMBER_COLLISION',
              'error_category', 'technical_numbering',
              'is_technical_error', true,
              'constraint_name', v_constraint_name,
              'correlation_id', v_correlation,
              'error', 'Error técnico en la numeración de órdenes de servicio. No corresponde a una serie duplicada; contacte a soporte técnico.'
            );
            CONTINUE;

          ELSE
            v_has_technical_error := true;
            v_skipped := v_skipped + 1;
            v_errors := v_errors || jsonb_build_object(
              'main_serial', v_main_serial,
              'code', 'UNEXPECTED_UNIQUE_VIOLATION',
              'error_category', 'technical_integrity',
              'is_technical_error', true,
              'constraint_name', coalesce(nullif(trim(v_constraint_name), ''), 'unknown'),
              'correlation_id', v_correlation,
              'error', 'Error técnico de integridad al crear la orden de servicio. No se registró la unidad; contacte a soporte técnico.'
            );
            CONTINUE;
          END IF;
      END;
    END IF;

    FOREACH v_sn IN ARRAY v_all_serials
    LOOP
      BEGIN
        -- Indexado sobre s.serial_normalized (idx_series_serial_normalized_active_lookup)
        SELECT s.service_order_id, so.main_serial_normalized
        INTO v_existing_os, v_existing_main
        FROM public.series s
        JOIN public.service_orders so ON so.id = s.service_order_id
        WHERE s.serial_normalized = v_sn
          AND s.service_order_id IS NOT NULL
          AND NOT public.service_order_status_is_closed(so.status)
          AND NOT public.series_status_is_terminal(s.current_status::text)
        LIMIT 1;

        IF FOUND
           AND v_existing_os IS NOT NULL
           AND v_existing_os IS DISTINCT FROM v_os_id
           AND v_existing_main IS DISTINCT FROM v_main_key THEN
          RAISE EXCEPTION
            'La serie % ya posee una Orden de Servicio activa de otro equipo.',
            v_sn
            USING ERRCODE = 'check_violation';
        END IF;

        INSERT INTO public.series (
          serial_number,
          current_reception_id,
          service_order_id,
          sap_transfer_id,
          current_status,
          model_id,
          brand_id,
          material,
          updated_at
        ) VALUES (
          v_sn,
          p_reception_id,
          v_os_id,
          p_sap_transfer_id,
          'RECEPCIONADO_BODEGA_GENERAL',
          v_model_id,
          v_brand_id,
          v_material,
          now()
        )
        ON CONFLICT (serial_number) DO UPDATE SET
          current_reception_id = EXCLUDED.current_reception_id,
          service_order_id = EXCLUDED.service_order_id,
          sap_transfer_id = EXCLUDED.sap_transfer_id,
          current_status = EXCLUDED.current_status,
          model_id = EXCLUDED.model_id,
          brand_id = EXCLUDED.brand_id,
          material = COALESCE(EXCLUDED.material, public.series.material),
          updated_at = now()
        WHERE
          public.series.service_order_id IS NULL
          OR public.series.service_order_id = EXCLUDED.service_order_id
          OR public.service_order_status_is_closed((
               SELECT so2.status FROM public.service_orders so2
               WHERE so2.id = public.series.service_order_id
             ))
          OR public.series_status_is_terminal(public.series.current_status::text)
        RETURNING id INTO v_series_id;

        IF v_series_id IS NOT NULL THEN
          v_series_ids := v_series_ids || to_jsonb(v_series_id);
        ELSE
          RAISE EXCEPTION
            'La serie % ya posee una Orden de Servicio activa.',
            v_sn
            USING ERRCODE = 'check_violation';
        END IF;
      EXCEPTION
        WHEN check_violation THEN
          IF NOT v_reuse THEN
            DELETE FROM public.service_orders WHERE id = v_os_id;
          END IF;
          v_skipped := v_skipped + 1;
          v_errors := v_errors || jsonb_build_object(
            'main_serial', v_main_serial,
            'serial', v_sn,
            'code', 'SERIAL_ACTIVE_CONFLICT',
            'error_category', 'operational_conflict',
            'error', SQLERRM
          );
          v_os_id := NULL;
          EXIT;
      END;
    END LOOP;

    IF v_os_id IS NULL THEN
      CONTINUE;
    END IF;

    PERFORM public.upsert_cac_tray_unit_from_os(v_os_id, p_registered_by);

    IF NOT v_reuse AND to_regprocedure('public.emit_domain_event(text,text,text,jsonb,text,text,text,uuid)') IS NOT NULL THEN
      PERFORM public.emit_domain_event(
        'equipment.classified',
        'service_order',
        v_os_id::text,
        jsonb_build_object(
          'receptionId', p_reception_id,
          'sapTransferId', p_sap_transfer_id,
          'mainSerial', v_main_serial,
          'reentryCount', v_reentry_count,
          'registeredBy', p_registered_by
        ),
        v_correlation,
        'cac',
        p_registered_by
      );
    END IF;

    SELECT * INTO v_os_rec FROM public.service_orders WHERE id = v_os_id;
    v_service_orders := v_service_orders || row_to_json(v_os_rec)::jsonb;
    v_processed := v_processed + 1;
  END LOOP;

  IF v_processed = 0 THEN
    IF jsonb_array_length(v_errors) > 0 THEN
      RETURN jsonb_build_object(
        'rejected_all', true,
        'classification_outcome', CASE WHEN v_has_technical_error THEN 'technical_error' ELSE 'rejected_all' END,
        'technical_error', v_has_technical_error,
        'service_orders', '[]'::jsonb,
        'series_ids', '[]'::jsonb,
        'registered_by', p_registered_by,
        'correlation_id', v_correlation,
        'units_processed', 0,
        'units_skipped', v_skipped,
        'errors', v_errors
      );
    END IF;

    RAISE EXCEPTION 'No hay equipos para clasificar. Lote vacío o series inválidas.';
  END IF;

  RETURN jsonb_build_object(
    'service_orders', v_service_orders,
    'series_ids', v_series_ids,
    'registered_by', p_registered_by,
    'correlation_id', v_correlation,
    'units_processed', v_processed,
    'units_skipped', v_skipped,
    'technical_error', v_has_technical_error,
    'errors', v_errors
  );
END;
$$;

REVOKE ALL ON FUNCTION public.classify_equipment_batch_tx_validated_write(uuid, uuid, jsonb, text, text)
  FROM PUBLIC, anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';
