-- =============================================================================
-- 317 — INC-CAC-01 (G3): Manejo estructurado de unique_violation en writer CAC
-- =============================================================================
-- Interviene classify_equipment_batch_tx_validated_write (no modificada por 312)
-- y preserva el contrato RC1 en classify_equipment_batch_tx:
--   * GET STACKED DIAGNOSTICS dentro de EXCEPTION WHEN unique_violation
--     (RETURNED_SQLSTATE, CONSTRAINT_NAME, TABLE_NAME, SCHEMA_NAME,
--      MESSAGE_TEXT, PG_EXCEPTION_DETAIL, PG_EXCEPTION_CONTEXT).
--   * Clasificación explícita por restricción responsable:
--     - uniq_service_orders_active_main_serial -> ACTIVE_MAIN_SERIAL_CONFLICT
--       (o CONCURRENT_CLASSIFICATION si no hay evidencia de OS activa).
--     - uq_service_orders_open_per_series -> ACTIVE_SERIES_CONFLICT
--       (o CONCURRENT_CLASSIFICATION si no hay evidencia de OS activa).
--     - uq_service_orders_os_label / *os_label* / *os_number* -> OS_NUMBER_COLLISION.
--     - Cualquier otra restricción -> UNEXPECTED_UNIQUE_VIOLATION.
--   * Nunca inventa serie duplicada, número de OS ni estado cuando no existe
--     evidencia real de una OS activa.
--   * No emite eventos de dominio ni contabiliza errores técnicos como éxito.
--   * Preserva permisos estrictos (writer sin EXECUTE para PUBLIC/anon/authenticated/service_role).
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
  -- GET STACKED DIAGNOSTICS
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

    -- Anti-duplicado cruzado en lote (cualquier S1–S4)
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

    -- Idempotencia: solo por S1 (main_serial) con mismo recepción Y mismo SAP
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

    -- Series secundarias (o cualquier slot) en OS activa de otro equipo
    IF NOT v_reuse THEN
      FOREACH v_sn IN ARRAY v_all_serials
      LOOP
        SELECT * INTO v_active
        FROM public.series_active_service_order(v_sn)
        LIMIT 1;

        IF FOUND AND v_active.service_order_id IS NOT NULL THEN
          SELECT * INTO v_os_rec
          FROM public.service_orders
          WHERE id = v_active.service_order_id;

          IF public.normalize_equipment_serial(v_os_rec.main_serial) IS DISTINCT FROM v_main_key THEN
            v_skipped := v_skipped + 1;
            v_errors := v_errors || jsonb_build_object(
              'main_serial', v_main_serial,
              'serial', v_sn,
              'active_os', v_active.os_label,
              'active_status', v_active.status,
              'code', 'SERIAL_OWNED_BY_OTHER_EQUIPMENT',
              'error_category', 'operational_conflict',
              'error', format(
                'La serie %s ya pertenece al equipo %s (orden %s). No se puede fusionar con %s.',
                v_sn,
                v_os_rec.main_serial,
                coalesce(v_active.os_label, v_active.service_order_id::text),
                v_main_serial
              )
            );
            v_unit_skip := true;
            EXIT;
          END IF;
        END IF;
      END LOOP;
    END IF;

    IF v_unit_skip THEN
      CONTINUE;
    END IF;

    v_model_id := NULLIF(trim(COALESCE(v_unit->>'model_id', '')), '')::uuid;
    v_brand_id := NULLIF(trim(COALESCE(v_unit->>'brand_id', '')), '')::uuid;
    v_material := NULLIF(trim(COALESCE(v_unit->>'material', '')), '');

    IF NOT v_reuse THEN
      UPDATE public.service_orders so
      SET status = 'DESPACHADO',
          closed_at = coalesce(so.closed_at, now())
      WHERE public.normalize_equipment_serial(so.main_serial) = v_main_key
        AND NOT public.service_order_status_is_closed(so.status)
        AND EXISTS (
          SELECT 1
          FROM public.series s
          WHERE public.normalize_equipment_serial(s.serial_number) = ANY (v_all_serials)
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

          -- Diagnóstico interno solo en log de Postgres (no expuesto al operador)
          RAISE WARNING 'INC-CAC-01 unique_violation corr=% sqlstate=% schema=% table=% constraint=% detail=% msg=% ctx=%',
            v_correlation,
            coalesce(v_sqlstate, ''),
            coalesce(v_schema_name, ''),
            coalesce(v_table_name, ''),
            coalesce(v_constraint_name, ''),
            coalesce(v_exception_detail, ''),
            coalesce(v_message_text, ''),
            coalesce(v_exception_context, '');

          -- G3.1 — Conflicto de serie principal (uniq_service_orders_active_main_serial)
          IF v_constraint_key = 'uniq_service_orders_active_main_serial' THEN
            SELECT * INTO v_os_rec
            FROM public.service_orders so
            WHERE public.normalize_equipment_serial(so.main_serial) = v_main_key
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
              -- Sin evidencia de OS activa: conflicto concurrente / integridad, nunca duplicidad inventada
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

          -- G3.2 — Conflicto por serie asociada (uq_service_orders_open_per_series)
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

          -- G3.3 — Colisión de numeración (os_label u os_number)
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

          -- G3.4 — Restricción única desconocida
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
        SELECT s.service_order_id, public.normalize_equipment_serial(so.main_serial)
        INTO v_existing_os, v_existing_main
        FROM public.series s
        JOIN public.service_orders so ON so.id = s.service_order_id
        WHERE public.normalize_equipment_serial(s.serial_number) = v_sn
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

-- Actualizar fachada pública (post-312) solo para evitar emisión de eventos cuando
-- el writer retorna rechazo total o error técnico (units_processed = 0).
CREATE OR REPLACE FUNCTION public.classify_equipment_batch_tx(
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
SET statement_timeout = '300s'
AS $$
DECLARE
  v_unit jsonb;
  v_main text;
  v_main_key text;
  v_serials text[];
  v_lock_serial text;
  v_all_locks text[] := ARRAY[]::text[];
  v_claims jsonb := '{}'::jsonb;
  v_seen_main text[] := ARRAY[]::text[];
  v_valid_units jsonb := '[]'::jsonb;
  v_errors jsonb := '[]'::jsonb;
  v_skipped integer := 0;
  v_skip boolean;
  v_conflict_serial text;
  v_active record;
  v_active_order public.service_orders%ROWTYPE;
  v_existing_serials text[];
  v_result jsonb;
  v_corr text;
  v_writer_processed integer;
BEGIN
  -- classify-equipment-identity-final-v1 (public preflight face + RC1 + G3)
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  IF p_units IS NULL OR jsonb_typeof(p_units) <> 'array' OR jsonb_array_length(p_units) = 0 THEN
    RAISE EXCEPTION 'No hay equipos para clasificar.';
  END IF;

  v_corr := coalesce(nullif(trim(p_correlation_id), ''), p_reception_id::text);

  FOR v_unit IN SELECT value FROM jsonb_array_elements(p_units) AS t(value)
  LOOP
    v_main_key := public.normalize_equipment_serial(coalesce(v_unit->>'main_serial', ''));
    SELECT coalesce(array_agg(DISTINCT public.normalize_equipment_serial(x)), ARRAY[]::text[])
      INTO v_serials
    FROM jsonb_array_elements_text(
      CASE
        WHEN v_unit->'all_series' IS NOT NULL AND jsonb_typeof(v_unit->'all_series') = 'array'
          THEN v_unit->'all_series'
        ELSE jsonb_build_array(v_main_key)
      END
    ) AS t(x)
    WHERE public.is_valid_equipment_serial(x);

    IF public.is_valid_equipment_serial(v_main_key) AND NOT (v_main_key = ANY(v_serials)) THEN
      v_serials := array_append(v_serials, v_main_key);
    END IF;
    v_all_locks := v_all_locks || v_serials;
  END LOOP;

  FOR v_lock_serial IN
    SELECT DISTINCT sn FROM unnest(v_all_locks) AS t(sn) ORDER BY sn
  LOOP
    PERFORM pg_advisory_xact_lock(hashtext('classify_identity:' || v_lock_serial));
  END LOOP;

  FOR v_unit IN SELECT value FROM jsonb_array_elements(p_units) AS t(value)
  LOOP
    v_skip := false;
    v_conflict_serial := NULL;
    v_main := trim(coalesce(v_unit->>'main_serial', ''));
    v_main_key := public.normalize_equipment_serial(v_main);

    IF v_main = '' OR NOT public.is_valid_equipment_serial(v_main) THEN
      v_skipped := v_skipped + 1;
      v_errors := v_errors || jsonb_build_object(
        'code', 'INVALID_MAIN_SERIAL',
        'main_serial', v_main,
        'error', 'Serie principal inválida.'
      );
      CONTINUE;
    END IF;

    SELECT coalesce(array_agg(DISTINCT public.normalize_equipment_serial(x) ORDER BY public.normalize_equipment_serial(x)), ARRAY[]::text[])
      INTO v_serials
    FROM jsonb_array_elements_text(
      CASE
        WHEN v_unit->'all_series' IS NOT NULL AND jsonb_typeof(v_unit->'all_series') = 'array'
          THEN v_unit->'all_series'
        ELSE jsonb_build_array(v_main)
      END
    ) AS t(x)
    WHERE public.is_valid_equipment_serial(x);

    IF NOT (v_main_key = ANY(v_serials)) THEN
      SELECT array_agg(sn ORDER BY sn) INTO v_serials
      FROM unnest(array_append(v_serials, v_main_key)) AS t(sn);
    END IF;

    IF v_main_key = ANY(v_seen_main) THEN
      v_skipped := v_skipped + 1;
      v_errors := v_errors || jsonb_build_object(
        'code', 'BATCH_DUPLICATE_MAIN',
        'main_serial', v_main,
        'error', format('Serie duplicada: %s está repetida en este mismo lote.', v_main)
      );
      CONTINUE;
    END IF;
    v_seen_main := array_append(v_seen_main, v_main_key);

    FOREACH v_lock_serial IN ARRAY v_serials
    LOOP
      IF v_claims ? v_lock_serial AND (v_claims->>v_lock_serial) IS DISTINCT FROM v_main_key THEN
        v_conflict_serial := v_lock_serial;
        v_skip := true;
        EXIT;
      END IF;
    END LOOP;

    IF v_skip THEN
      v_skipped := v_skipped + 1;
      v_errors := v_errors || jsonb_build_object(
        'code', 'BATCH_SERIAL_CROSS_EQUIPMENT',
        'main_serial', v_main,
        'serial', v_conflict_serial,
        'error', format('La serie %s ya fue reclamada por otro equipo en este mismo lote.', v_conflict_serial)
      );
      CONTINUE;
    END IF;

    FOREACH v_lock_serial IN ARRAY v_serials
    LOOP
      v_claims := v_claims || jsonb_build_object(v_lock_serial, v_main_key);
    END LOOP;

    SELECT * INTO v_active
    FROM public.series_active_service_order(v_main_key)
    LIMIT 1;

    IF FOUND AND v_active.service_order_id IS NOT NULL THEN
      SELECT * INTO v_active_order
      FROM public.service_orders
      WHERE id = v_active.service_order_id;

      SELECT coalesce(array_agg(DISTINCT public.normalize_equipment_serial(s.serial_number) ORDER BY public.normalize_equipment_serial(s.serial_number)), ARRAY[]::text[])
        INTO v_existing_serials
      FROM public.series s
      WHERE s.service_order_id = v_active_order.id
        AND public.is_valid_equipment_serial(s.serial_number);

      IF public.normalize_equipment_serial(v_active_order.main_serial) IS DISTINCT FROM v_main_key
         OR v_active_order.reception_id IS DISTINCT FROM p_reception_id
         OR v_active_order.sap_transfer_id IS DISTINCT FROM p_sap_transfer_id
         OR v_existing_serials IS DISTINCT FROM v_serials THEN
        v_skipped := v_skipped + 1;
        v_errors := v_errors || jsonb_build_object(
          'code', 'EQUIPMENT_IDENTITY_MISMATCH',
          'main_serial', v_main,
          'active_os', v_active.os_label,
          'active_status', v_active.status,
          'error', 'La identidad S1-S4 o el contexto recepción/SAP no coincide con la OS activa.'
        );
        CONTINUE;
      END IF;
    ELSE
      SELECT q.sn, q.service_order_id, q.os_label, q.status
        INTO v_active
      FROM (
        SELECT sn, a.*
        FROM unnest(v_serials) AS u(sn)
        CROSS JOIN LATERAL public.series_active_service_order(u.sn) a
        LIMIT 1
      ) q;

      IF FOUND AND v_active.service_order_id IS NOT NULL THEN
        v_skipped := v_skipped + 1;
        v_errors := v_errors || jsonb_build_object(
          'code', 'PARTIAL_SERIAL_MATCH',
          'main_serial', v_main,
          'serial', v_active.sn,
          'active_os', v_active.os_label,
          'active_status', v_active.status,
          'error', format('La serie %s pertenece a otra identidad de equipo activa.', v_active.sn)
        );
        CONTINUE;
      END IF;
    END IF;

    v_valid_units := v_valid_units || jsonb_build_array(
      jsonb_set(v_unit, '{main_serial}', to_jsonb(v_main_key), true)
        || jsonb_build_object('all_series', to_jsonb(v_serials))
    );
  END LOOP;

  IF jsonb_array_length(v_valid_units) = 0 THEN
    RETURN jsonb_build_object(
      'rejected_all', true,
      'classification_outcome', 'rejected_all',
      'service_orders', '[]'::jsonb,
      'series_ids', '[]'::jsonb,
      'errors', v_errors,
      'units_processed', 0,
      'units_skipped', v_skipped,
      'correlation_id', v_corr
    );
  END IF;

  v_result := public.classify_equipment_batch_tx_validated_write(
    p_reception_id,
    p_sap_transfer_id,
    v_valid_units,
    p_registered_by,
    p_correlation_id
  );

  v_writer_processed := coalesce((v_result->>'units_processed')::integer, 0);

  IF v_writer_processed = 0 THEN
    RETURN jsonb_set(
      jsonb_set(
        v_result,
        '{units_skipped}',
        to_jsonb(coalesce((v_result->>'units_skipped')::integer, 0) + v_skipped)
      ),
      '{errors}',
      coalesce(v_result->'errors', '[]'::jsonb) || v_errors
    );
  END IF;

  IF to_regprocedure('public.classify_equipment_batch_tx_emit_cac_events(uuid,uuid,text,text,jsonb)') IS NOT NULL THEN
    PERFORM public.classify_equipment_batch_tx_emit_cac_events(
      p_reception_id,
      p_sap_transfer_id,
      p_registered_by,
      v_corr,
      v_result
    );
  END IF;

  IF to_regprocedure('public.emit_domain_event(text,text,text,jsonb,text,text,text,uuid)') IS NOT NULL THEN
    PERFORM public.emit_domain_event(
      'equipment.batch_classified',
      'reception',
      p_reception_id::text,
      jsonb_build_object(
        'sapTransferId', p_sap_transfer_id,
        'unitsProcessed', v_writer_processed,
        'unitsSkipped', coalesce((v_result->>'units_skipped')::integer, 0) + v_skipped,
        'errors', coalesce(v_result->'errors', '[]'::jsonb) || v_errors,
        'registeredBy', p_registered_by
      ),
      v_corr,
      'cac',
      p_registered_by
    );
  END IF;

  RETURN jsonb_set(
    jsonb_set(
      v_result,
      '{units_skipped}',
      to_jsonb(coalesce((v_result->>'units_skipped')::integer, 0) + v_skipped)
    ),
    '{errors}',
    coalesce(v_result->'errors', '[]'::jsonb) || v_errors
  );
END;
$$;

REVOKE ALL ON FUNCTION public.classify_equipment_batch_tx(uuid, uuid, jsonb, text, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.classify_equipment_batch_tx(uuid, uuid, jsonb, text, text)
  TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
