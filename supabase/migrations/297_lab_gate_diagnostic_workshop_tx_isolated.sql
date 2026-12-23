-- 297: Gate 01 Diagnóstico → Reacondicionado/Reparación (SOLO QA aislado).
-- Autoridad: PostgreSQL dentro de workshop_operate_batch_tx.

CREATE OR REPLACE FUNCTION public.lab_gate_normalize_serial(p_raw text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT NULLIF(upper(regexp_replace(trim(coalesce(p_raw, '')), '\s+', '', 'g')), '');
$$;

CREATE OR REPLACE FUNCTION public.lab_gate_effective_cutoff_utc()
RETURNS timestamptz
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT (
    coalesce(
      (SELECT effective_from FROM public.lab_gate_settings WHERE is_active ORDER BY version DESC LIMIT 1),
      DATE '2026-11-29'
    )::text || 'T06:00:00Z'
  )::timestamptz;
$$;

CREATE OR REPLACE FUNCTION public.lab_gate_runtime_enforced()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.lab_gate_settings s
    WHERE s.is_active
      AND s.transactional_gate_authorized
      AND s.general_obligation_enabled
      AND s.enforcement_mode = 'mandatory'
  )
  AND EXISTS (
    SELECT 1
    FROM public.lab_gate_settings s
    JOIN public.lab_gate_operation_policies op ON op.settings_id = s.id
    WHERE s.is_active
      AND op.operation_code = 'GATE:INITIAL_DIAGNOSTIC'
      AND op.block_when_mandatory
  );
$$;

CREATE OR REPLACE FUNCTION public.lab_gate_resolve_cycle_start(p_series_id uuid)
RETURNS TABLE (cycle_start timestamptz, confidence text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cycle timestamptz;
  v_source text;
BEGIN
  SELECT max(wm.created_at) INTO v_cycle
  FROM public.warehouse_movements wm
  WHERE wm.movement_type = 'DISPERSION_CAJA'
    AND p_series_id = ANY (coalesce(wm.series_ids, '{}'::uuid[]));

  SELECT max(eal.created_at) INTO v_source
  FROM public.erp_audit_logs eal
  WHERE eal.record_id = p_series_id::text
    AND eal.action = ANY (
      ARRAY[
        'INGRESO A TALLER',
        'TRASLADO MASIVO A TALLER',
        'TRASLADO A DIAGNÓSTICO'
      ]
    );

  v_cycle := greatest(coalesce(v_cycle, '-infinity'::timestamptz), coalesce(v_source, '-infinity'::timestamptz));
  IF v_cycle = '-infinity'::timestamptz THEN
    cycle_start := NULL;
    confidence := 'low';
    RETURN NEXT;
    RETURN;
  END IF;
  cycle_start := v_cycle;
  confidence := 'high';
  RETURN NEXT;
END;
$$;

CREATE OR REPLACE FUNCTION public.lab_gate_evaluate_initial_diagnostic(p_series_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_enforce boolean := false;
  v_tech_id uuid;
  v_tech_enabled boolean;
  v_cycle timestamptz;
  v_confidence text;
  v_cutoff timestamptz := public.lab_gate_effective_cutoff_utc();
  v_settings_id uuid;
  v_verdict text;
  v_recorded_at timestamptz;
  v_aliases text[] := '{}';
  v_alias text;
  v_sn text;
  v_reason text := 'MISSING';
  v_message text := 'No existe una corrida TC-LAB PASS vigente para este equipo.';
BEGIN
  IF NOT public.lab_gate_runtime_enforced() THEN
    RETURN jsonb_build_object(
      'enforce', false,
      'allow', true,
      'reason_code', 'ENFORCEMENT_OFF',
      'message', 'Gate transaccional no activo'
    );
  END IF;

  v_enforce := true;

  SELECT coalesce(m.technology_id, t.id)
    INTO v_tech_id
  FROM public.series s
  LEFT JOIN public.models m ON m.id = s.model_id
  LEFT JOIN public.technologies t ON t.id = m.technology_id
  WHERE s.id = p_series_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'enforce', v_enforce,
      'allow', false,
      'reason_code', 'SERIES_NOT_FOUND',
      'message', 'Serie no encontrada.'
    );
  END IF;

  IF v_tech_id IS NULL OR v_tech_id NOT IN (
    '301ed19a-1bf6-4745-bdfe-fe8b97b625b2'::uuid,
    'cdb3b1eb-3cac-43f8-aadb-288f24d02fd7'::uuid,
    '5a9cf06e-182e-4d77-9b34-c58c8a5f4e2f'::uuid
  ) THEN
    RETURN jsonb_build_object(
      'enforce', false,
      'allow', true,
      'reason_code', 'NOT_APPLICABLE_TECHNOLOGY',
      'message', 'Tecnología fuera del alcance del gate.'
    );
  END IF;

  SELECT s.id
    INTO v_settings_id
  FROM public.lab_gate_settings s
  WHERE s.is_active
  ORDER BY s.version DESC
  LIMIT 1;

  IF NOT coalesce(
    (
      SELECT lgt.enabled
      FROM public.lab_gate_technology_policies lgt
      WHERE lgt.settings_id = v_settings_id AND lgt.technology_id = v_tech_id
    ),
    true
  ) THEN
    RETURN jsonb_build_object(
      'enforce', v_enforce,
      'allow', false,
      'reason_code', 'TECH_DISABLED',
      'message', 'La tecnología está desactivada en la política de laboratorio.'
    );
  END IF;

  SELECT r.cycle_start, r.confidence INTO v_cycle, v_confidence
  FROM public.lab_gate_resolve_cycle_start(p_series_id) r;

  IF v_confidence <> 'high' OR v_cycle IS NULL THEN
    RETURN jsonb_build_object(
      'enforce', v_enforce,
      'allow', false,
      'reason_code', 'REQUIRES_REVIEW',
      'message', 'No se pudo determinar el ciclo de ingreso con confianza suficiente.'
    );
  END IF;

  IF v_cycle < v_cutoff THEN
    RETURN jsonb_build_object(
      'enforce', false,
      'allow', true,
      'reason_code', 'NOT_APPLICABLE_LEGACY_CYCLE',
      'message', 'Ciclo anterior a la vigencia del gate.'
    );
  END IF;

  SELECT coalesce(array_agg(DISTINCT a), '{}')
    INTO v_aliases
  FROM (
    SELECT public.lab_gate_normalize_serial(s.serial_number) AS a
    FROM public.series s WHERE s.id = p_series_id
    UNION ALL
    SELECT public.lab_gate_normalize_serial(s.s2) FROM public.series s WHERE s.id = p_series_id
    UNION ALL
    SELECT public.lab_gate_normalize_serial(s.s3) FROM public.series s WHERE s.id = p_series_id
    UNION ALL
    SELECT public.lab_gate_normalize_serial(s.s4) FROM public.series s WHERE s.id = p_series_id
  ) x
  WHERE a IS NOT NULL;

  IF coalesce(cardinality(v_aliases), 0) = 0 THEN
    RETURN jsonb_build_object(
      'enforce', v_enforce,
      'allow', false,
      'reason_code', 'NO_ALIASES',
      'message', 'El equipo no tiene seriales para consultar TC-LAB.'
    );
  END IF;

  SELECT upper(trim(coalesce(r.verdict, ''))), r.recorded_at
    INTO v_verdict, v_recorded_at
  FROM public.ont_runs r
  WHERE r.recorded_at >= v_cycle
    AND (
      public.lab_gate_normalize_serial(r.serial) = ANY (v_aliases)
      OR public.lab_gate_normalize_serial(r.mac) = ANY (v_aliases)
    )
  ORDER BY r.recorded_at DESC
  LIMIT 1;

  IF v_verdict IS NULL OR v_verdict = '' THEN
    SELECT upper(trim(coalesce(r.verdict, ''))), r.recorded_at
      INTO v_verdict, v_recorded_at
    FROM public.ont_runs r
    WHERE public.lab_gate_normalize_serial(r.serial) = ANY (v_aliases)
       OR public.lab_gate_normalize_serial(r.mac) = ANY (v_aliases)
    ORDER BY r.recorded_at DESC
    LIMIT 1;

    IF v_verdict IS NOT NULL AND v_recorded_at IS NOT NULL AND v_recorded_at < v_cycle THEN
      RETURN jsonb_build_object(
        'enforce', v_enforce,
        'allow', false,
        'reason_code', 'EXPIRED',
        'message', 'La certificación encontrada pertenece a un ciclo anterior.'
      );
    END IF;

    RETURN jsonb_build_object(
      'enforce', v_enforce,
      'allow', false,
      'reason_code', 'MISSING',
      'message', 'No existe una corrida de TC-LAB para este equipo en el ciclo actual.'
    );
  END IF;

  IF v_verdict = 'PASS' THEN
    RETURN jsonb_build_object(
      'enforce', v_enforce,
      'allow', true,
      'reason_code', 'PASS',
      'message', 'Certificación PASS vigente.'
    );
  END IF;

  v_reason := CASE
    WHEN v_verdict = 'FAIL' THEN 'FAIL'
    ELSE 'INCOMPLETE'
  END;
  v_message := CASE
    WHEN v_verdict = 'FAIL' THEN 'La última corrida TC-LAB es FAIL; se requiere PASS.'
    ELSE 'La corrida TC-LAB no tiene veredicto PASS válido.'
  END;

  RETURN jsonb_build_object(
    'enforce', v_enforce,
    'allow', false,
    'reason_code', v_reason,
    'message', v_message
  );
END;
$$;

REVOKE ALL ON FUNCTION public.lab_gate_evaluate_initial_diagnostic(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lab_gate_evaluate_initial_diagnostic(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.lab_gate_qa_set_transactional_authorized(p_enabled boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_guard text := coalesce(current_setting('lab_gate.qa_tx', true), '');
  v_updated integer := 0;
BEGIN
  IF v_guard <> '1' THEN
    RAISE EXCEPTION 'FORBIDDEN: lab_gate.qa_tx debe ser 1 (solo QA aislado)'
      USING ERRCODE = '42501';
  END IF;

  UPDATE public.lab_gate_settings
  SET transactional_gate_authorized = p_enabled
  WHERE is_active;

  GET DIAGNOSTICS v_updated = ROW_COUNT;

  RETURN jsonb_build_object(
    'ok', true,
    'transactional_gate_authorized', p_enabled,
    'rows', v_updated
  );
END;
$$;

REVOKE ALL ON FUNCTION public.lab_gate_qa_set_transactional_authorized(boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lab_gate_qa_set_transactional_authorized(boolean) TO service_role;

-- Patch workshop_operate_batch_tx (289): Gate 01 antes de mutar series.
CREATE OR REPLACE FUNCTION public.workshop_operate_batch_tx(
  p_series_ids uuid[],
  p_action_name text,
  p_result text,
  p_notes text DEFAULT '',
  p_diagnostics text[] DEFAULT '{}',
  p_operator_id uuid DEFAULT NULL,
  p_operator_name text DEFAULT NULL,
  p_idempotency_key uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jwt_role text := coalesce(auth.jwt() ->> 'role', '');
  v_uid uuid;
  v_action text := trim(coalesce(p_action_name, ''));
  v_result text := trim(coalesce(p_result, ''));
  v_notes text := coalesce(p_notes, '');
  v_diag_ids text[] := coalesce(p_diagnostics, '{}');
  v_diag_uuids uuid[] := '{}';
  v_next_status text;
  v_allowed_results text[];
  v_expected_origin text;
  v_processed integer := 0;
  v_audit_count integer := 0;
  v_requested integer := 0;
  v_expanded integer := 0;
  v_bad_status text;
  v_bad_id uuid;
  v_outcome_ok boolean;
  v_persist_diagnostics boolean := false;
  v_persist_repairs boolean := false;
  v_user_role text;
  v_request_hash text;
  v_prior_result jsonb;
  v_prior_hash text;
  v_prior_op uuid;
  v_out jsonb;
  v_gate_eval jsonb;
  v_tgt uuid;
BEGIN
  IF v_jwt_role = 'service_role' THEN
    RAISE EXCEPTION 'FORBIDDEN: workshop_operate_batch_tx requires user JWT, not service_role'
      USING ERRCODE = '42501';
  END IF;

  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'FORBIDDEN: authentication required'
      USING ERRCODE = '42501';
  END IF;

  IF p_operator_id IS NOT NULL AND p_operator_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'FORBIDDEN: operator_id does not match authenticated user'
      USING ERRCODE = '42501';
  END IF;

  PERFORM public.app_assert_any_role(
    'admin'::public.app_role,
    'supervisor'::public.app_role,
    'tecnico'::public.app_role,
    'qc'::public.app_role
  );

  IF p_series_ids IS NULL OR coalesce(cardinality(p_series_ids), 0) = 0 THEN
    RETURN jsonb_build_object(
      'success', true,
      'processed', 0,
      'requested_series', 0,
      'expanded_series', 0
    );
  END IF;

  v_requested := cardinality(p_series_ids);

  BEGIN
    SELECT coalesce(array_agg(DISTINCT trim(x)::uuid), '{}'::uuid[])
      INTO v_diag_uuids
    FROM unnest(v_diag_ids) AS x
    WHERE trim(x) <> '';
  EXCEPTION
    WHEN invalid_text_representation THEN
      RAISE EXCEPTION 'TRANSITION_NOT_ALLOWED: Identificador de catálogo inválido.'
        USING ERRCODE = 'P0001';
  END;

  v_request_hash := md5(
    convert_to(
      jsonb_build_object(
        'series', (
          SELECT coalesce(jsonb_agg(x ORDER BY x), '[]'::jsonb)
          FROM unnest(p_series_ids) AS x
        ),
        'action', v_action,
        'result', v_result,
        'notes', v_notes,
        'diagnostics', (
          SELECT coalesce(jsonb_agg(x ORDER BY x), '[]'::jsonb)
          FROM unnest(v_diag_ids) AS x
        )
      )::text,
      'UTF8'
    )
  );

  IF p_idempotency_key IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext(p_idempotency_key::text));

    SELECT i.result, i.request_hash, i.operator_id
      INTO v_prior_result, v_prior_hash, v_prior_op
    FROM public.workshop_operate_idempotency i
    WHERE i.idempotency_key = p_idempotency_key
    FOR UPDATE;

    IF FOUND THEN
      IF v_prior_op IS DISTINCT FROM v_uid OR v_prior_hash IS DISTINCT FROM v_request_hash THEN
        RAISE EXCEPTION
          'CONFLICT: idempotency key reused with different operator or parameters'
          USING ERRCODE = 'P0001';
      END IF;
      RETURN v_prior_result;
    END IF;
  END IF;

  CASE v_action
    WHEN 'DIAGNÓSTICO INICIAL COMPLETADO' THEN
      v_allowed_results := ARRAY['reacondicionado', 'reparacion', 'l3'];
      v_expected_origin := 'in_workshop';
      v_persist_diagnostics := true;
    WHEN 'REPARACIÓN COMPLETADA' THEN
      v_allowed_results := ARRAY['control_calidad', 'reacondicionado', 'l3', 'scraps'];
      v_expected_origin := 'in_qc';
      v_persist_repairs := true;
    WHEN 'REACONDICIONADO COMPLETADO' THEN
      v_allowed_results := ARRAY['control_calidad', 'reparacion', 'l3', 'scraps'];
      v_expected_origin := 'ready_to_dispatch';
    WHEN 'CONTROL DE CALIDAD COMPLETADO' THEN
      v_allowed_results := ARRAY['listo', 'rechazado_qc'];
      v_expected_origin := 'in_validation';
      IF coalesce(cardinality(v_diag_ids), 0) > 0 THEN
        v_persist_repairs := true;
      END IF;
    WHEN 'REPARACIÓN L3 COMPLETADA' THEN
      v_allowed_results := ARRAY['reparacion', 'scraps'];
      v_expected_origin := 'in_control_warehouse';
      v_persist_repairs := true;
    ELSE
      RAISE EXCEPTION 'TRANSITION_NOT_ALLOWED: Operación de Taller no reconocida: %', v_action
        USING ERRCODE = 'P0001';
  END CASE;

  IF NOT (v_result = ANY (v_allowed_results)) THEN
    RAISE EXCEPTION
      'TRANSITION_NOT_ALLOWED: Resultado "%" no permitido en %. Opciones: %.',
      v_result, v_action, array_to_string(v_allowed_results, ', ')
      USING ERRCODE = 'P0001';
  END IF;

  v_next_status := CASE v_result
    WHEN 'reacondicionado' THEN 'ready_to_dispatch'
    WHEN 'reparacion' THEN 'in_qc'
    WHEN 'control_calidad' THEN 'in_validation'
    WHEN 'l3' THEN 'in_control_warehouse'
    WHEN 'scraps' THEN 'irreparable'
    WHEN 'listo' THEN 'in_central_warehouse'
    WHEN 'rechazado_qc' THEN 'in_qc'
    ELSE 'in_workshop'
  END;

  CREATE TEMP TABLE IF NOT EXISTS _workshop_operate_targets (
    id uuid PRIMARY KEY,
    service_order_id uuid,
    from_status text
  ) ON COMMIT DROP;

  DELETE FROM _workshop_operate_targets WHERE TRUE;

  INSERT INTO _workshop_operate_targets (id, service_order_id, from_status)
  SELECT DISTINCT s.id, s.service_order_id, s.current_status::text
  FROM public.series s
  WHERE s.id = ANY (p_series_ids)
     OR (
       s.service_order_id IS NOT NULL
       AND s.service_order_id IN (
         SELECT DISTINCT s2.service_order_id
         FROM public.series s2
         WHERE s2.id = ANY (p_series_ids)
           AND s2.service_order_id IS NOT NULL
       )
       AND s.current_status IN (
         'in_workshop',
         'in_qc',
         'in_validation',
         'ready_to_dispatch',
         'in_control_warehouse',
         'irreparable',
         'in_central_warehouse'
       )
     );

  SELECT count(*)::integer INTO v_expanded FROM _workshop_operate_targets;
  IF v_expanded = 0 THEN
    RAISE EXCEPTION 'NOT_FOUND: Ninguna serie válida para operar.'
      USING ERRCODE = 'P0001';
  END IF;

  PERFORM 1
  FROM public.series s
  WHERE s.id IN (SELECT t.id FROM _workshop_operate_targets t)
  ORDER BY s.id
  FOR UPDATE;

  UPDATE _workshop_operate_targets t
  SET from_status = s.current_status::text
  FROM public.series s
  WHERE s.id = t.id;

  SELECT t.from_status, t.id
    INTO v_bad_status, v_bad_id
  FROM _workshop_operate_targets t
  WHERE t.from_status IS DISTINCT FROM v_expected_origin
  LIMIT 1;

  IF v_bad_id IS NOT NULL THEN
    RAISE EXCEPTION
      'CONFLICT: serie % en estado "%" ; se esperaba "%" para %.',
      v_bad_id, v_bad_status, v_expected_origin, v_action
      USING ERRCODE = 'P0001';
  END IF;

  IF v_action = 'DIAGNÓSTICO INICIAL COMPLETADO'
     AND v_result IN ('reacondicionado', 'reparacion', 'l3') THEN
    IF coalesce(cardinality(v_diag_ids), 0) = 0 THEN
      RAISE EXCEPTION 'TRANSITION_NOT_ALLOWED: Seleccione al menos un diagnóstico del catálogo.'
        USING ERRCODE = 'P0001';
    END IF;

    WITH diag_raw AS (
      SELECT
        d.id::text AS id,
        CASE
          WHEN d.allowed_outcomes IS NULL OR cardinality(d.allowed_outcomes) = 0
            THEN ARRAY['reparacion', 'l3']::text[]
          ELSE d.allowed_outcomes
        END AS outcomes
      FROM public.cat_diagnostics d
      WHERE d.id::text = ANY (v_diag_ids)
    ),
    classified AS (
      SELECT
        id,
        outcomes,
        (
          cardinality(outcomes) = 1
          AND outcomes = ARRAY['reacondicionado']::text[]
        ) AS reac_only
      FROM diag_raw
    ),
    missing AS (
      SELECT unnest(v_diag_ids) AS id
      EXCEPT
      SELECT id FROM diag_raw
    ),
    repair_sets AS (
      SELECT outcomes FROM classified WHERE NOT reac_only
    ),
    allowed AS (
      SELECT CASE
        WHEN EXISTS (SELECT 1 FROM missing) THEN NULL
        WHEN EXISTS (SELECT 1 FROM repair_sets) THEN (
          SELECT ARRAY(
            SELECT e
            FROM (
              SELECT unnest(outcomes) AS e
              FROM repair_sets
              GROUP BY e
              HAVING count(*) = (SELECT count(*) FROM repair_sets)
            ) x
            WHERE e <> 'reacondicionado'
          )
        )
        ELSE (
          SELECT ARRAY(
            SELECT e
            FROM (
              SELECT unnest(outcomes) AS e
              FROM classified
              GROUP BY e
              HAVING count(*) = (SELECT count(*) FROM classified)
            ) x
          )
        )
      END AS outcomes
    )
    SELECT (SELECT outcomes FROM allowed) IS NOT NULL
       AND v_result = ANY (coalesce((SELECT outcomes FROM allowed), '{}'))
      INTO v_outcome_ok;

    IF EXISTS (
      SELECT 1
      FROM unnest(v_diag_ids) AS req(id)
      WHERE NOT EXISTS (
        SELECT 1 FROM public.cat_diagnostics d WHERE d.id::text = req.id
      )
    ) THEN
      RAISE EXCEPTION 'TRANSITION_NOT_ALLOWED: Diagnóstico desconocido en catálogo.'
        USING ERRCODE = 'P0001';
    END IF;

    IF NOT coalesce(v_outcome_ok, false) THEN
      RAISE EXCEPTION
        'TRANSITION_NOT_ALLOWED: "%" no aplica a los diagnósticos seleccionados (allowed_outcomes).',
        v_result
        USING ERRCODE = 'P0001';
    END IF;
  END IF;

  IF v_persist_repairs
     AND v_action IN (
       'REPARACIÓN COMPLETADA',
       'REPARACIÓN L3 COMPLETADA',
       'CONTROL DE CALIDAD COMPLETADO'
     ) THEN
    IF v_action <> 'CONTROL DE CALIDAD COMPLETADO'
       AND coalesce(cardinality(v_diag_ids), 0) = 0 THEN
      RAISE EXCEPTION 'TRANSITION_NOT_ALLOWED: Seleccione al menos una reparación del catálogo.'
        USING ERRCODE = 'P0001';
    END IF;

    IF coalesce(cardinality(v_diag_uuids), 0) > 0 THEN
      IF EXISTS (
        SELECT 1
        FROM unnest(v_diag_uuids) AS rep(id)
        WHERE NOT EXISTS (
          SELECT 1
          FROM _workshop_operate_targets t
          JOIN public.series s ON s.id = t.id
          CROSS JOIN LATERAL unnest(coalesce(s.current_diagnostics, '{}'::uuid[])) AS diag(id)
          JOIN public.cat_diagnostic_repairs cdr
            ON cdr.diagnostic_id = diag.id
           AND cdr.repair_id = rep.id
        )
      ) THEN
        RAISE EXCEPTION
          'TRANSITION_NOT_ALLOWED: Reparación no permitida para el diagnóstico del equipo.'
          USING ERRCODE = 'P0001';
      END IF;
    END IF;
  END IF;

  IF v_action = 'DIAGNÓSTICO INICIAL COMPLETADO'
     AND v_result IN ('reacondicionado', 'reparacion') THEN
    FOR v_tgt IN SELECT t.id FROM _workshop_operate_targets t ORDER BY t.id LOOP
      v_gate_eval := public.lab_gate_evaluate_initial_diagnostic(v_tgt);
      IF coalesce((v_gate_eval->>'enforce')::boolean, false)
         AND NOT coalesce((v_gate_eval->>'allow')::boolean, true) THEN
        RAISE EXCEPTION 'LAB_GATE_BLOCKED: series % — %',
          v_tgt, coalesce(v_gate_eval->>'message', 'Gate TC-LAB')
          USING ERRCODE = 'P0001';
      END IF;
    END LOOP;
  END IF;

  SELECT ur.role::text INTO v_user_role
  FROM public.user_roles ur
  WHERE ur.user_id = v_uid
  LIMIT 1;

  UPDATE public.series s
  SET
    current_status = v_next_status::public.series_status,
    current_diagnostics = CASE
      WHEN v_persist_diagnostics THEN v_diag_uuids
      ELSE s.current_diagnostics
    END,
    current_repairs = CASE
      WHEN v_persist_repairs THEN v_diag_uuids
      ELSE s.current_repairs
    END,
    updated_at = now()
  WHERE s.id IN (SELECT t.id FROM _workshop_operate_targets t);

  GET DIAGNOSTICS v_processed = ROW_COUNT;
  IF v_processed <> v_expanded THEN
    RAISE EXCEPTION 'CONFLICT: actualización incompleta (% de %)', v_processed, v_expanded
      USING ERRCODE = 'P0001';
  END IF;

  IF v_persist_repairs AND v_action = 'CONTROL DE CALIDAD COMPLETADO'
     AND coalesce(cardinality(v_diag_ids), 0) > 0 THEN
    INSERT INTO public.erp_audit_logs (
      user_id, user_role, module, table_name, record_id, action, severity, new_values, user_agent
    )
    SELECT
      v_uid,
      coalesce(v_user_role, 'Desconocido'),
      'Taller',
      'series',
      t.id::text,
      'REPARACIÓN CORREGIDA EN QC',
      'INFO'::public.audit_severity,
      jsonb_strip_nulls(jsonb_build_object(
        'repairs', to_jsonb(v_diag_ids),
        'items', to_jsonb(v_diag_ids),
        'operator_name', p_operator_name,
        'source_action', v_action,
        'qc_result', v_result,
        'equipment_complete', true,
        'atomic_tx', true,
        'idempotency_key', p_idempotency_key
      )),
      'rpc/workshop_operate_batch_tx'
    FROM _workshop_operate_targets t;
  END IF;

  INSERT INTO public.erp_audit_logs (
    user_id, user_role, module, table_name, record_id, action, severity, new_values, user_agent
  )
  SELECT
    v_uid,
    coalesce(v_user_role, 'Desconocido'),
    'Taller',
    'series',
    t.id::text,
    v_action,
    'INFO'::public.audit_severity,
    jsonb_strip_nulls(jsonb_build_object(
      'result', v_result,
      'notes', NULLIF(v_notes, ''),
      'nextStatus', v_next_status,
      'fromStatus', t.from_status,
      'operator_name', p_operator_name,
      'diagnostics', CASE WHEN v_persist_diagnostics THEN to_jsonb(v_diag_ids) ELSE NULL END,
      'repairs', CASE WHEN v_persist_repairs THEN to_jsonb(v_diag_ids) ELSE NULL END,
      'items', CASE WHEN v_persist_repairs THEN to_jsonb(v_diag_ids) ELSE NULL END,
      'qc_repair_correction',
        CASE
          WHEN v_action = 'CONTROL DE CALIDAD COMPLETADO' AND coalesce(cardinality(v_diag_ids), 0) > 0
            THEN true
          ELSE NULL
        END,
      'equipment_complete', true,
      'requested_series', v_requested,
      'expanded_series', v_expanded,
      'atomic_tx', true,
      'idempotency_key', p_idempotency_key
    )),
    'rpc/workshop_operate_batch_tx'
  FROM _workshop_operate_targets t;

  GET DIAGNOSTICS v_audit_count = ROW_COUNT;
  IF v_audit_count <> v_expanded THEN
    RAISE EXCEPTION 'CONFLICT: auditoría incompleta (% de %)', v_audit_count, v_expanded
      USING ERRCODE = 'P0001';
  END IF;

  v_out := jsonb_build_object(
    'success', true,
    'processed', v_processed,
    'next_status', v_next_status,
    'requested_series', v_requested,
    'expanded_series', v_expanded
  );

  IF p_idempotency_key IS NOT NULL THEN
    INSERT INTO public.workshop_operate_idempotency (
      idempotency_key, operator_id, request_hash, result
    ) VALUES (
      p_idempotency_key, v_uid, v_request_hash, v_out
    );
  END IF;

  RETURN v_out;
END;
$$;

COMMENT ON FUNCTION public.workshop_operate_batch_tx(
  uuid[], text, text, text, text[], uuid, text, uuid
) IS
  '289+297: operate-batch atómico con Gate 01 Diagnóstico (TC-LAB). QA aislado.';