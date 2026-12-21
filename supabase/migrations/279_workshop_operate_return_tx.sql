-- =============================================================================
-- 279 — RPC atómicas Taller: operate + return (corregida)
-- - Matrices operate + manual (lista explícita)
-- - Idempotencia PK (operation, key) + payload_hash + claim FOR UPDATE
-- - Cast a public.series_status en UPDATE
-- - Rechazo de lote si falta cualquier series_id solicitado
-- - Reproceso manual NO borra current_repairs
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1) Matrices / idempotencia
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.workshop_operate_transitions (
  from_status text NOT NULL,
  action_name text NOT NULL,
  result text NOT NULL,
  to_status text NOT NULL,
  PRIMARY KEY (from_status, action_name, result)
);

CREATE TABLE IF NOT EXISTS public.workshop_manual_transitions (
  from_status text NOT NULL,
  to_status text NOT NULL,
  PRIMARY KEY (from_status, to_status),
  CONSTRAINT workshop_manual_transitions_distinct CHECK (from_status <> to_status)
);

CREATE TABLE IF NOT EXISTS public.workshop_tx_idempotency (
  operation text NOT NULL CHECK (operation IN ('operate', 'return')),
  idempotency_key text NOT NULL,
  payload_hash text NOT NULL,
  status text NOT NULL CHECK (status IN ('in_progress', 'completed')),
  response jsonb,
  actor_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (operation, idempotency_key)
);

-- Evolución segura si existía borrador previo (sin DROP TABLE).
ALTER TABLE public.workshop_tx_idempotency
  ADD COLUMN IF NOT EXISTS payload_hash text;
ALTER TABLE public.workshop_tx_idempotency
  ADD COLUMN IF NOT EXISTS status text;
ALTER TABLE public.workshop_tx_idempotency
  ADD COLUMN IF NOT EXISTS response jsonb;
ALTER TABLE public.workshop_tx_idempotency
  ADD COLUMN IF NOT EXISTS actor_id uuid;
ALTER TABLE public.workshop_tx_idempotency
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.workshop_tx_idempotency
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.workshop_tx_idempotency
  ADD COLUMN IF NOT EXISTS operation text;
ALTER TABLE public.workshop_tx_idempotency
  ADD COLUMN IF NOT EXISTS idempotency_key text;

DO $$
DECLARE
  v_pk text;
BEGIN
  SELECT string_agg(a.attname, ',' ORDER BY x.ord)
    INTO v_pk
  FROM pg_index i
  JOIN LATERAL unnest(i.indkey) WITH ORDINALITY AS x(attnum, ord) ON true
  JOIN pg_attribute a
    ON a.attrelid = i.indrelid
   AND a.attnum = x.attnum
  WHERE i.indrelid = 'public.workshop_tx_idempotency'::regclass
    AND i.indisprimary;

  IF v_pk IS DISTINCT FROM 'operation,idempotency_key' THEN
    UPDATE public.workshop_tx_idempotency
    SET operation = coalesce(nullif(operation, ''), 'operate')
    WHERE operation IS NULL OR operation = '';

    UPDATE public.workshop_tx_idempotency
    SET payload_hash = coalesce(nullif(payload_hash, ''), 'legacy')
    WHERE payload_hash IS NULL OR payload_hash = '';

    UPDATE public.workshop_tx_idempotency
    SET status = coalesce(nullif(status, ''), 'completed')
    WHERE status IS NULL OR status = '';

    ALTER TABLE public.workshop_tx_idempotency
      ALTER COLUMN operation SET NOT NULL,
      ALTER COLUMN idempotency_key SET NOT NULL,
      ALTER COLUMN payload_hash SET NOT NULL,
      ALTER COLUMN status SET NOT NULL;

    ALTER TABLE public.workshop_tx_idempotency
      DROP CONSTRAINT IF EXISTS workshop_tx_idempotency_pkey;
    ALTER TABLE public.workshop_tx_idempotency
      ADD PRIMARY KEY (operation, idempotency_key);
  END IF;
END $$;

ALTER TABLE public.workshop_operate_transitions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workshop_manual_transitions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workshop_tx_idempotency ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.workshop_operate_transitions FROM PUBLIC;
REVOKE ALL ON TABLE public.workshop_operate_transitions FROM anon;
REVOKE ALL ON TABLE public.workshop_operate_transitions FROM authenticated;
REVOKE ALL ON TABLE public.workshop_manual_transitions FROM PUBLIC;
REVOKE ALL ON TABLE public.workshop_manual_transitions FROM anon;
REVOKE ALL ON TABLE public.workshop_manual_transitions FROM authenticated;
REVOKE ALL ON TABLE public.workshop_tx_idempotency FROM PUBLIC;
REVOKE ALL ON TABLE public.workshop_tx_idempotency FROM anon;
REVOKE ALL ON TABLE public.workshop_tx_idempotency FROM authenticated;
GRANT SELECT ON TABLE public.workshop_operate_transitions TO service_role;
GRANT SELECT ON TABLE public.workshop_manual_transitions TO service_role;

TRUNCATE public.workshop_operate_transitions;
INSERT INTO public.workshop_operate_transitions (from_status, action_name, result, to_status) VALUES
  ('in_workshop', 'DIAGNÓSTICO INICIAL COMPLETADO', 'reparacion', 'in_qc'),
  ('in_workshop', 'DIAGNÓSTICO INICIAL COMPLETADO', 'reacondicionado', 'ready_to_dispatch'),
  ('in_workshop', 'DIAGNÓSTICO INICIAL COMPLETADO', 'l3', 'in_control_warehouse'),
  ('in_qc', 'REPARACIÓN COMPLETADA', 'control_calidad', 'in_validation'),
  ('in_qc', 'REPARACIÓN COMPLETADA', 'reacondicionado', 'ready_to_dispatch'),
  ('in_qc', 'REPARACIÓN COMPLETADA', 'l3', 'in_control_warehouse'),
  ('in_qc', 'REPARACIÓN COMPLETADA', 'scraps', 'irreparable'),
  ('ready_to_dispatch', 'REACONDICIONADO COMPLETADO', 'control_calidad', 'in_validation'),
  ('ready_to_dispatch', 'REACONDICIONADO COMPLETADO', 'reparacion', 'in_qc'),
  ('ready_to_dispatch', 'REACONDICIONADO COMPLETADO', 'l3', 'in_control_warehouse'),
  ('ready_to_dispatch', 'REACONDICIONADO COMPLETADO', 'scraps', 'irreparable'),
  ('in_validation', 'CONTROL DE CALIDAD COMPLETADO', 'listo', 'in_central_warehouse'),
  ('in_validation', 'CONTROL DE CALIDAD COMPLETADO', 'rechazado_qc', 'in_qc'),
  ('in_control_warehouse', 'REPARACIÓN L3 COMPLETADA', 'reparacion', 'in_qc'),
  ('in_control_warehouse', 'REPARACIÓN L3 COMPLETADA', 'scraps', 'irreparable');

-- Lista explícita aprobada (VALUES fijos). Prohibidos p.ej. irreparable→in_validation.
TRUNCATE public.workshop_manual_transitions;
INSERT INTO public.workshop_manual_transitions (from_status, to_status) VALUES
  -- → Diagnóstico
  ('in_qc', 'in_workshop'),
  ('ready_to_dispatch', 'in_workshop'),
  ('in_validation', 'in_workshop'),
  ('in_control_warehouse', 'in_workshop'),
  ('irreparable', 'in_workshop'),
  -- → Reparación
  ('in_workshop', 'in_qc'),
  ('ready_to_dispatch', 'in_qc'),
  ('in_validation', 'in_qc'),
  ('in_control_warehouse', 'in_qc'),
  ('irreparable', 'in_qc'),
  -- → Reacondicionado
  ('in_workshop', 'ready_to_dispatch'),
  ('in_qc', 'ready_to_dispatch'),
  ('in_validation', 'ready_to_dispatch'),
  ('in_control_warehouse', 'ready_to_dispatch'),
  ('irreparable', 'ready_to_dispatch'),
  -- → QC (solo desde etapas de piso, no desde SCRAPS)
  ('in_workshop', 'in_validation'),
  ('in_qc', 'in_validation'),
  ('ready_to_dispatch', 'in_validation'),
  ('in_control_warehouse', 'in_validation'),
  -- → L3
  ('in_workshop', 'in_control_warehouse'),
  ('in_qc', 'in_control_warehouse'),
  ('ready_to_dispatch', 'in_control_warehouse'),
  ('in_validation', 'in_control_warehouse'),
  ('irreparable', 'in_control_warehouse'),
  -- → SCRAPS (no desde SCRAPS)
  ('in_workshop', 'irreparable'),
  ('in_qc', 'irreparable'),
  ('ready_to_dispatch', 'irreparable'),
  ('in_validation', 'irreparable'),
  ('in_control_warehouse', 'irreparable');

COMMENT ON TABLE public.workshop_operate_transitions IS
  '279: matriz estado+acción+resultado → estado siguiente (operate Taller).';
COMMENT ON TABLE public.workshop_manual_transitions IS
  '279: matriz origen→destino manual explícita (VALUES fijos).';

-- ---------------------------------------------------------------------------
-- 2) Helpers
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.workshop_canonicalize_status(p_status text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN trim(coalesce(p_status, '')) = 'in_refurbish' THEN 'ready_to_dispatch'
    ELSE trim(coalesce(p_status, ''))
  END;
$$;

CREATE OR REPLACE FUNCTION public.workshop_resolve_operate_next(
  p_from_status text,
  p_action_name text,
  p_result text
)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_from text := public.workshop_canonicalize_status(p_from_status);
  v_action text := trim(coalesce(p_action_name, ''));
  v_result text := trim(coalesce(p_result, ''));
  v_to text;
  v_expected text;
BEGIN
  SELECT t.from_status INTO v_expected
  FROM public.workshop_operate_transitions t
  WHERE t.action_name = v_action
  LIMIT 1;

  IF v_expected IS NULL THEN
    RAISE EXCEPTION 'VALIDATION: Acción de Taller no reconocida: %', v_action
      USING ERRCODE = '22023';
  END IF;

  IF v_from <> v_expected THEN
    RAISE EXCEPTION
      'VALIDATION: No se puede ejecutar "%" desde el estado "%". Se espera "%".',
      v_action, v_from, v_expected
      USING ERRCODE = '22023';
  END IF;

  SELECT t.to_status INTO v_to
  FROM public.workshop_operate_transitions t
  WHERE t.from_status = v_from
    AND t.action_name = v_action
    AND t.result = v_result;

  IF v_to IS NULL THEN
    RAISE EXCEPTION
      'VALIDATION: Transición no permitida: % + % + resultado "%".',
      v_from, v_action, v_result
      USING ERRCODE = '22023';
  END IF;

  RETURN v_to;
END;
$$;

CREATE OR REPLACE FUNCTION public.workshop_resolve_actor_id(p_actor_id uuid)
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_jwt_role text := coalesce(auth.jwt() ->> 'role', '');
BEGIN
  IF v_uid IS NOT NULL THEN
    IF p_actor_id IS NOT NULL AND p_actor_id <> v_uid THEN
      RAISE EXCEPTION 'FORBIDDEN: actor mismatch'
        USING ERRCODE = '42501';
    END IF;
    RETURN v_uid;
  END IF;

  IF v_jwt_role = 'service_role' THEN
    IF p_actor_id IS NULL THEN
      RAISE EXCEPTION 'FORBIDDEN: p_actor_id required under service_role'
        USING ERRCODE = '42501';
    END IF;
    RETURN p_actor_id;
  END IF;

  RAISE EXCEPTION 'FORBIDDEN: authentication required'
    USING ERRCODE = '42501';
END;
$$;

/**
 * Claim idempotency row BEFORE side effects.
 * - Same key + same hash + completed → returns cached response
 * - Same key + different hash → raises
 * - Else locks in_progress row and returns NULL (caller proceeds)
 */
CREATE OR REPLACE FUNCTION public.workshop_claim_idempotency(
  p_operation text,
  p_idempotency_key text,
  p_payload_hash text,
  p_actor_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.workshop_tx_idempotency%ROWTYPE;
BEGIN
  IF p_idempotency_key IS NULL OR length(trim(p_idempotency_key)) = 0 THEN
    RETURN NULL;
  END IF;

  INSERT INTO public.workshop_tx_idempotency (
    operation, idempotency_key, payload_hash, status, actor_id
  ) VALUES (
    p_operation, trim(p_idempotency_key), p_payload_hash, 'in_progress', p_actor_id
  )
  ON CONFLICT (operation, idempotency_key) DO NOTHING;

  SELECT * INTO v_row
  FROM public.workshop_tx_idempotency
  WHERE operation = p_operation
    AND idempotency_key = trim(p_idempotency_key)
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'IDEMPOTENCY: no se pudo reclamar la clave'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_row.payload_hash IS DISTINCT FROM p_payload_hash THEN
    RAISE EXCEPTION 'IDEMPOTENCY: key reused with different payload'
      USING ERRCODE = '22023';
  END IF;

  IF v_row.status = 'completed' AND v_row.response IS NOT NULL THEN
    RETURN v_row.response;
  END IF;

  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.workshop_complete_idempotency(
  p_operation text,
  p_idempotency_key text,
  p_response jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_idempotency_key IS NULL OR length(trim(p_idempotency_key)) = 0 THEN
    RETURN;
  END IF;

  UPDATE public.workshop_tx_idempotency
  SET
    status = 'completed',
    response = p_response,
    updated_at = now()
  WHERE operation = p_operation
    AND idempotency_key = trim(p_idempotency_key);
END;
$$;

CREATE OR REPLACE FUNCTION public.workshop_assert_requested_series_exist(p_series_ids uuid[])
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_missing integer;
BEGIN
  SELECT count(*)::integer INTO v_missing
  FROM unnest(p_series_ids) AS x(id)
  WHERE NOT EXISTS (SELECT 1 FROM public.series s WHERE s.id = x.id);

  IF coalesce(v_missing, 0) > 0 THEN
    RAISE EXCEPTION
      'NOT_FOUND: uno o más series_ids no existen (% faltantes). Lote rechazado.',
      v_missing
      USING ERRCODE = 'P0002';
  END IF;
END;
$$;

-- Helpers internos: solo service_role (la app invoca RPC vía service_role).
REVOKE ALL ON FUNCTION public.workshop_canonicalize_status(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.workshop_canonicalize_status(text) FROM anon;
REVOKE ALL ON FUNCTION public.workshop_canonicalize_status(text) FROM authenticated;
REVOKE ALL ON FUNCTION public.workshop_resolve_operate_next(text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.workshop_resolve_operate_next(text, text, text) FROM anon;
REVOKE ALL ON FUNCTION public.workshop_resolve_operate_next(text, text, text) FROM authenticated;
REVOKE ALL ON FUNCTION public.workshop_resolve_actor_id(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.workshop_resolve_actor_id(uuid) FROM anon;
REVOKE ALL ON FUNCTION public.workshop_resolve_actor_id(uuid) FROM authenticated;
REVOKE ALL ON FUNCTION public.workshop_claim_idempotency(text, text, text, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.workshop_claim_idempotency(text, text, text, uuid) FROM anon;
REVOKE ALL ON FUNCTION public.workshop_claim_idempotency(text, text, text, uuid) FROM authenticated;
REVOKE ALL ON FUNCTION public.workshop_complete_idempotency(text, text, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.workshop_complete_idempotency(text, text, jsonb) FROM anon;
REVOKE ALL ON FUNCTION public.workshop_complete_idempotency(text, text, jsonb) FROM authenticated;
REVOKE ALL ON FUNCTION public.workshop_assert_requested_series_exist(uuid[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.workshop_assert_requested_series_exist(uuid[]) FROM anon;
REVOKE ALL ON FUNCTION public.workshop_assert_requested_series_exist(uuid[]) FROM authenticated;

GRANT EXECUTE ON FUNCTION public.workshop_canonicalize_status(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.workshop_resolve_operate_next(text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.workshop_resolve_actor_id(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.workshop_claim_idempotency(text, text, text, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.workshop_complete_idempotency(text, text, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.workshop_assert_requested_series_exist(uuid[]) TO service_role;

-- ---------------------------------------------------------------------------
-- 3) operate TX
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.workshop_operate_series_batch_tx(
  p_series_ids uuid[],
  p_action_name text,
  p_result text,
  p_notes text DEFAULT '',
  p_selected_ids uuid[] DEFAULT '{}'::uuid[],
  p_actor_id uuid DEFAULT NULL,
  p_actor_role text DEFAULT NULL,
  p_actor_name text DEFAULT NULL,
  p_idempotency_key text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor uuid;
  v_action text := trim(coalesce(p_action_name, ''));
  v_result text := trim(coalesce(p_result, ''));
  v_notes text := coalesce(p_notes, '');
  v_selected uuid[] := coalesce(p_selected_ids, '{}'::uuid[]);
  v_ids uuid[];
  v_os_ids uuid[];
  v_orphan_ids uuid[];
  v_target_ids uuid[];
  v_statuses text[];
  v_from text;
  v_to text;
  v_updated integer := 0;
  v_audit_count integer := 0;
  v_expected integer;
  v_os_count integer;
  v_has_diag boolean;
  v_idempo text := nullif(trim(coalesce(p_idempotency_key, '')), '');
  v_hash text;
  v_cached jsonb;
  v_payload jsonb;
  v_persist_diag boolean;
  v_persist_repairs boolean;
  r record;
BEGIN
  PERFORM public.app_assert_any_role(
    'admin'::public.app_role,
    'supervisor'::public.app_role,
    'tecnico'::public.app_role,
    'qc'::public.app_role
  );

  v_actor := public.workshop_resolve_actor_id(p_actor_id);

  IF v_idempo IS NULL THEN
    RAISE EXCEPTION 'VALIDATION: idempotency_key requerido'
      USING ERRCODE = '22023';
  END IF;

  v_ids := ARRAY(
    SELECT DISTINCT x
    FROM unnest(coalesce(p_series_ids, '{}'::uuid[])) AS x
    WHERE x IS NOT NULL
    ORDER BY x
  );

  IF coalesce(cardinality(v_ids), 0) = 0 THEN
    RAISE EXCEPTION 'VALIDATION: series_ids requerido'
      USING ERRCODE = '22023';
  END IF;

  IF cardinality(v_ids) > 120 THEN
    RAISE EXCEPTION 'VALIDATION: lote demasiado grande (máx. 120 series)'
      USING ERRCODE = '22023';
  END IF;

  v_hash := md5(
    jsonb_build_object(
      'series_ids', to_jsonb(v_ids),
      'action', v_action,
      'result', v_result,
      'notes', v_notes,
      'selected', to_jsonb(
        ARRAY(SELECT DISTINCT u FROM unnest(v_selected) AS u ORDER BY u)
      )
    )::text
  );

  v_cached := public.workshop_claim_idempotency('operate', v_idempo, v_hash, v_actor);
  IF v_cached IS NOT NULL THEN
    RETURN v_cached;
  END IF;

  PERFORM public.workshop_assert_requested_series_exist(v_ids);

  SELECT
    coalesce(array_agg(DISTINCT s.service_order_id) FILTER (WHERE s.service_order_id IS NOT NULL), '{}'::uuid[]),
    coalesce(array_agg(s.id) FILTER (WHERE s.service_order_id IS NULL), '{}'::uuid[])
  INTO v_os_ids, v_orphan_ids
  FROM public.series s
  WHERE s.id = ANY (v_ids);

  DROP TABLE IF EXISTS _ws_operate_targets;
  CREATE TEMP TABLE _ws_operate_targets (
    id uuid PRIMARY KEY,
    service_order_id uuid,
    current_status text NOT NULL,
    current_diagnostics uuid[],
    current_repairs uuid[]
  ) ON COMMIT DROP;

  INSERT INTO _ws_operate_targets (id, service_order_id, current_status, current_diagnostics, current_repairs)
  SELECT
    s.id,
    s.service_order_id,
    public.workshop_canonicalize_status(s.current_status::text),
    s.current_diagnostics,
    s.current_repairs
  FROM public.series s
  WHERE (
      s.id = ANY (v_orphan_ids)
      OR (s.service_order_id IS NOT NULL AND s.service_order_id = ANY (v_os_ids))
    )
    AND public.workshop_canonicalize_status(s.current_status::text) IN (
      'in_workshop',
      'in_qc',
      'in_validation',
      'ready_to_dispatch',
      'in_control_warehouse',
      'irreparable',
      'in_central_warehouse'
    )
  FOR UPDATE OF s;

  SELECT coalesce(array_agg(id ORDER BY id), '{}'::uuid[]) INTO v_target_ids FROM _ws_operate_targets;
  v_expected := coalesce(cardinality(v_target_ids), 0);

  IF v_expected = 0 THEN
    RAISE EXCEPTION 'CONFLICT: cero series actualizables (0 filas)'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT array_agg(DISTINCT current_status) INTO v_statuses FROM _ws_operate_targets;
  IF coalesce(cardinality(v_statuses), 0) > 1 THEN
    RAISE EXCEPTION
      'VALIDATION: La OS está dispersa entre etapas (%). Unifique el equipo antes de operar.',
      array_to_string(v_statuses, ', ')
      USING ERRCODE = '22023';
  END IF;

  v_from := v_statuses[1];
  v_to := public.workshop_resolve_operate_next(v_from, v_action, v_result);

  -- Soft idempotency only without key (with key, claim already returned cached)
  IF v_idempo IS NULL AND (
    SELECT bool_and(current_status = v_to) FROM _ws_operate_targets
  ) THEN
    v_payload := jsonb_build_object(
      'processed', v_expected,
      'serviceOrders', (
        SELECT count(DISTINCT service_order_id) FROM _ws_operate_targets WHERE service_order_id IS NOT NULL
      ) + (
        SELECT count(*) FROM _ws_operate_targets WHERE service_order_id IS NULL
      ),
      'seriesIds', to_jsonb(v_target_ids),
      'fromStatus', v_from,
      'toStatus', v_to,
      'alreadyProcessed', true
    );
    RETURN v_payload;
  END IF;

  IF v_action <> 'DIAGNÓSTICO INICIAL COMPLETADO' THEN
    FOR r IN
      SELECT DISTINCT coalesce(service_order_id::text, 'orphan:' || id::text) AS os_key
      FROM _ws_operate_targets
    LOOP
      SELECT EXISTS (
        SELECT 1
        FROM _ws_operate_targets t
        WHERE coalesce(t.service_order_id::text, 'orphan:' || t.id::text) = r.os_key
          AND (
            coalesce(cardinality(t.current_diagnostics), 0) > 0
            OR EXISTS (
              SELECT 1
              FROM public.erp_audit_logs a
              WHERE a.record_id = t.id::text
                AND a.action = 'DIAGNÓSTICO INICIAL COMPLETADO'
            )
          )
      ) INTO v_has_diag;

      IF NOT v_has_diag AND v_from = 'in_workshop' THEN
        RAISE EXCEPTION
          'VALIDATION: El equipo no tiene Diagnóstico Inicial completado. No puede avanzar a la siguiente etapa.'
          USING ERRCODE = '22023';
      END IF;
    END LOOP;
  END IF;

  v_persist_diag := (v_action = 'DIAGNÓSTICO INICIAL COMPLETADO');
  v_persist_repairs := (
    v_action IN ('REPARACIÓN COMPLETADA', 'REPARACIÓN L3 COMPLETADA')
    OR (v_action = 'CONTROL DE CALIDAD COMPLETADO' AND coalesce(cardinality(v_selected), 0) > 0)
  );

  IF v_persist_repairs
     AND v_action IN ('REPARACIÓN COMPLETADA', 'REPARACIÓN L3 COMPLETADA')
     AND coalesce(cardinality(v_selected), 0) = 0 THEN
    RAISE EXCEPTION 'VALIDATION: Seleccione al menos una reparación del catálogo.'
      USING ERRCODE = '22023';
  END IF;

  UPDATE public.series s
  SET
    current_status = v_to::public.series_status,
    current_diagnostics = CASE
      WHEN v_persist_diag THEN v_selected
      ELSE s.current_diagnostics
    END,
    current_repairs = CASE
      WHEN v_persist_repairs THEN v_selected
      ELSE s.current_repairs
    END,
    updated_at = now()
  WHERE s.id IN (SELECT id FROM _ws_operate_targets);

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated = 0 THEN
    RAISE EXCEPTION 'CONFLICT: cero series actualizadas (0 filas)'
      USING ERRCODE = 'P0001';
  END IF;
  IF v_updated <> v_expected THEN
    RAISE EXCEPTION 'CONFLICT: se actualizaron % de % series', v_updated, v_expected
      USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.erp_audit_logs (
    user_id, user_role, module, table_name, record_id, action, severity, new_values, user_agent
  )
  SELECT
    v_actor,
    coalesce(nullif(trim(p_actor_role), ''), 'Desconocido'),
    'Taller',
    'series',
    t.id::text,
    left(v_action, 50),
    'INFO'::public.audit_severity,
    jsonb_strip_nulls(jsonb_build_object(
      'result', v_result,
      'notes', v_notes,
      'nextStatus', v_to,
      'fromStatus', v_from,
      'operator_name', p_actor_name,
      'diagnostics', CASE WHEN v_persist_diag THEN to_jsonb(v_selected) ELSE NULL END,
      'repairs', CASE WHEN v_persist_repairs THEN to_jsonb(v_selected) ELSE NULL END,
      'items', CASE WHEN v_persist_repairs THEN to_jsonb(v_selected) ELSE NULL END,
      'qc_repair_correction', CASE
        WHEN v_action = 'CONTROL DE CALIDAD COMPLETADO' AND cardinality(v_selected) > 0 THEN true
        ELSE NULL
      END,
      'equipment_complete', true,
      'requested_series', cardinality(v_ids),
      'expanded_series', v_expected,
      'atomic_tx', true
    )),
    'rpc/workshop_operate_series_batch_tx'
  FROM _ws_operate_targets t;

  GET DIAGNOSTICS v_audit_count = ROW_COUNT;
  IF v_audit_count <> v_expected THEN
    RAISE EXCEPTION 'CONFLICT: auditoría incompleta (% de %)', v_audit_count, v_expected
      USING ERRCODE = 'P0001';
  END IF;

  IF v_action = 'CONTROL DE CALIDAD COMPLETADO' AND coalesce(cardinality(v_selected), 0) > 0 THEN
    INSERT INTO public.erp_audit_logs (
      user_id, user_role, module, table_name, record_id, action, severity, new_values, user_agent
    )
    SELECT
      v_actor,
      coalesce(nullif(trim(p_actor_role), ''), 'Desconocido'),
      'Taller',
      'series',
      t.id::text,
      'REPARACIÓN CORREGIDA EN QC',
      'INFO'::public.audit_severity,
      jsonb_build_object(
        'repairs', to_jsonb(v_selected),
        'items', to_jsonb(v_selected),
        'operator_name', p_actor_name,
        'source_action', v_action,
        'qc_result', v_result,
        'equipment_complete', true,
        'atomic_tx', true
      ),
      'rpc/workshop_operate_series_batch_tx'
    FROM _ws_operate_targets t;
  END IF;

  SELECT
    (
      SELECT count(DISTINCT service_order_id)
      FROM _ws_operate_targets WHERE service_order_id IS NOT NULL
    ) + (
      SELECT count(*) FROM _ws_operate_targets WHERE service_order_id IS NULL
    )
  INTO v_os_count;

  v_payload := jsonb_build_object(
    'processed', v_updated,
    'serviceOrders', v_os_count,
    'seriesIds', to_jsonb(v_target_ids),
    'fromStatus', v_from,
    'toStatus', v_to,
    'alreadyProcessed', false
  );

  PERFORM public.workshop_complete_idempotency('operate', v_idempo, v_payload);
  RETURN v_payload;
END;
$$;

-- ---------------------------------------------------------------------------
-- 4) return / reproceso manual TX
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.workshop_return_series_batch_tx(
  p_series_ids uuid[],
  p_target_status text,
  p_reason text,
  p_action_label text DEFAULT NULL,
  p_clear_box_id boolean DEFAULT false,
  p_actor_id uuid DEFAULT NULL,
  p_actor_role text DEFAULT NULL,
  p_actor_name text DEFAULT NULL,
  p_idempotency_key text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor uuid;
  v_reason text := trim(coalesce(p_reason, ''));
  v_target text := public.workshop_canonicalize_status(p_target_status);
  v_label text;
  v_ids uuid[];
  v_os_ids uuid[];
  v_orphan_ids uuid[];
  v_target_ids uuid[];
  v_statuses text[];
  v_from text;
  v_updated integer := 0;
  v_audit_count integer := 0;
  v_expected integer;
  v_os_count integer;
  v_idempo text := nullif(trim(coalesce(p_idempotency_key, '')), '');
  v_hash text;
  v_cached jsonb;
  v_payload jsonb;
  v_edge_ok boolean;
BEGIN
  PERFORM public.app_assert_any_role(
    'admin'::public.app_role,
    'supervisor'::public.app_role,
    'tecnico'::public.app_role,
    'qc'::public.app_role
  );

  v_actor := public.workshop_resolve_actor_id(p_actor_id);

  IF v_idempo IS NULL THEN
    RAISE EXCEPTION 'VALIDATION: idempotency_key requerido'
      USING ERRCODE = '22023';
  END IF;

  IF length(v_reason) < 8 THEN
    RAISE EXCEPTION 'VALIDATION: El motivo del movimiento es obligatorio (mín. 8 caracteres).'
      USING ERRCODE = '22023';
  END IF;

  v_ids := ARRAY(
    SELECT DISTINCT x
    FROM unnest(coalesce(p_series_ids, '{}'::uuid[])) AS x
    WHERE x IS NOT NULL
    ORDER BY x
  );

  IF coalesce(cardinality(v_ids), 0) = 0 THEN
    RAISE EXCEPTION 'VALIDATION: series_ids requerido'
      USING ERRCODE = '22023';
  END IF;

  IF cardinality(v_ids) > 120 THEN
    RAISE EXCEPTION 'VALIDATION: lote demasiado grande (máx. 120 series)'
      USING ERRCODE = '22023';
  END IF;

  v_hash := md5(
    jsonb_build_object(
      'series_ids', to_jsonb(v_ids),
      'target', v_target,
      'reason', v_reason,
      'clear_box_id', coalesce(p_clear_box_id, false),
      'action_label', coalesce(nullif(trim(p_action_label), ''), '')
    )::text
  );

  v_cached := public.workshop_claim_idempotency('return', v_idempo, v_hash, v_actor);
  IF v_cached IS NOT NULL THEN
    RETURN v_cached;
  END IF;

  PERFORM public.workshop_assert_requested_series_exist(v_ids);

  SELECT EXISTS (
    SELECT 1 FROM public.workshop_manual_transitions m WHERE m.to_status = v_target
  ) INTO v_edge_ok;

  IF NOT coalesce(v_edge_ok, false) THEN
    RAISE EXCEPTION 'VALIDATION: Destino de reproceso no permitido: %', v_target
      USING ERRCODE = '22023';
  END IF;

  SELECT
    coalesce(array_agg(DISTINCT s.service_order_id) FILTER (WHERE s.service_order_id IS NOT NULL), '{}'::uuid[]),
    coalesce(array_agg(s.id) FILTER (WHERE s.service_order_id IS NULL), '{}'::uuid[])
  INTO v_os_ids, v_orphan_ids
  FROM public.series s
  WHERE s.id = ANY (v_ids);

  DROP TABLE IF EXISTS _ws_return_targets;
  CREATE TEMP TABLE _ws_return_targets (
    id uuid PRIMARY KEY,
    service_order_id uuid,
    current_status text NOT NULL,
    current_repairs uuid[],
    current_box_id uuid
  ) ON COMMIT DROP;

  INSERT INTO _ws_return_targets (id, service_order_id, current_status, current_repairs, current_box_id)
  SELECT
    s.id,
    s.service_order_id,
    public.workshop_canonicalize_status(s.current_status::text),
    s.current_repairs,
    s.current_box_id
  FROM public.series s
  WHERE (
      s.id = ANY (v_orphan_ids)
      OR (s.service_order_id IS NOT NULL AND s.service_order_id = ANY (v_os_ids))
    )
    AND public.workshop_canonicalize_status(s.current_status::text) IN (
      'in_workshop',
      'in_qc',
      'in_validation',
      'ready_to_dispatch',
      'in_control_warehouse',
      'irreparable',
      'in_central_warehouse'
    )
  FOR UPDATE OF s;

  SELECT coalesce(array_agg(id ORDER BY id), '{}'::uuid[]) INTO v_target_ids FROM _ws_return_targets;
  v_expected := coalesce(cardinality(v_target_ids), 0);

  IF v_expected = 0 THEN
    RAISE EXCEPTION 'CONFLICT: cero series actualizables (0 filas)'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT array_agg(DISTINCT current_status) INTO v_statuses FROM _ws_return_targets;
  IF coalesce(cardinality(v_statuses), 0) > 1 THEN
    RAISE EXCEPTION
      'VALIDATION: La OS está dispersa entre etapas (%). Unifique el equipo antes de operar.',
      array_to_string(v_statuses, ', ')
      USING ERRCODE = '22023';
  END IF;

  v_from := v_statuses[1];

  IF v_from = v_target THEN
    v_payload := jsonb_build_object(
      'processed', v_expected,
      'serviceOrders', (
        SELECT count(DISTINCT service_order_id) FROM _ws_return_targets WHERE service_order_id IS NOT NULL
      ) + (
        SELECT count(*) FROM _ws_return_targets WHERE service_order_id IS NULL
      ),
      'seriesIds', to_jsonb(v_target_ids),
      'fromStatus', v_from,
      'toStatus', v_target,
      'alreadyProcessed', true,
      'preservedRepairs', true
    );
    PERFORM public.workshop_complete_idempotency('return', v_idempo, v_payload);
    RETURN v_payload;
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.workshop_manual_transitions m
    WHERE m.from_status = v_from
      AND m.to_status = v_target
  ) INTO v_edge_ok;

  IF NOT coalesce(v_edge_ok, false) THEN
    RAISE EXCEPTION 'VALIDATION: Movimiento manual no permitido: % → %', v_from, v_target
      USING ERRCODE = '22023';
  END IF;

  v_label := coalesce(
    nullif(trim(p_action_label), ''),
    CASE v_target
      WHEN 'in_workshop' THEN 'TRASLADO A DIAGNÓSTICO'
      WHEN 'in_qc' THEN 'TRASLADO A REPARACIÓN'
      WHEN 'ready_to_dispatch' THEN 'TRASLADO A REACONDICIONADO'
      WHEN 'in_validation' THEN 'TRASLADO A CONTROL DE CALIDAD'
      WHEN 'in_control_warehouse' THEN 'TRASLADO A L3'
      WHEN 'irreparable' THEN 'TRASLADO A SCRAPS'
      ELSE 'TRASLADO DE ETAPA'
    END
  );

  UPDATE public.series s
  SET
    current_status = v_target::public.series_status,
    current_box_id = CASE WHEN coalesce(p_clear_box_id, false) THEN NULL ELSE s.current_box_id END,
    updated_at = now()
  WHERE s.id IN (SELECT id FROM _ws_return_targets);

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated = 0 THEN
    RAISE EXCEPTION 'CONFLICT: cero series actualizadas (0 filas)'
      USING ERRCODE = 'P0001';
  END IF;
  IF v_updated <> v_expected THEN
    RAISE EXCEPTION 'CONFLICT: se actualizaron % de % series', v_updated, v_expected
      USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.erp_audit_logs (
    user_id, user_role, module, table_name, record_id, action, severity, new_values, user_agent
  )
  SELECT
    v_actor,
    coalesce(nullif(trim(p_actor_role), ''), 'Desconocido'),
    'Taller',
    'series',
    t.id::text,
    left(v_label, 50),
    'INFO'::public.audit_severity,
    jsonb_build_object(
      'status', v_target,
      'fromStatus', v_from,
      'reason', v_reason,
      'operator_name', p_actor_name,
      'equipment_complete', true,
      'requested_series', cardinality(v_ids),
      'expanded_series', v_expected,
      'clear_box_id', coalesce(p_clear_box_id, false),
      'clear_current_repairs', false,
      'preserved_repairs', to_jsonb(t.current_repairs),
      'manual_reprocess', true,
      'atomic_tx', true
    ),
    'rpc/workshop_return_series_batch_tx'
  FROM _ws_return_targets t;

  GET DIAGNOSTICS v_audit_count = ROW_COUNT;
  IF v_audit_count <> v_expected THEN
    RAISE EXCEPTION 'CONFLICT: auditoría incompleta (% de %)', v_audit_count, v_expected
      USING ERRCODE = 'P0001';
  END IF;

  SELECT
    (
      SELECT count(DISTINCT service_order_id)
      FROM _ws_return_targets WHERE service_order_id IS NOT NULL
    ) + (
      SELECT count(*) FROM _ws_return_targets WHERE service_order_id IS NULL
    )
  INTO v_os_count;

  v_payload := jsonb_build_object(
    'processed', v_updated,
    'serviceOrders', v_os_count,
    'seriesIds', to_jsonb(v_target_ids),
    'fromStatus', v_from,
    'toStatus', v_target,
    'alreadyProcessed', false,
    'preservedRepairs', true
  );

  PERFORM public.workshop_complete_idempotency('return', v_idempo, v_payload);
  RETURN v_payload;
END;
$$;

COMMENT ON FUNCTION public.workshop_operate_series_batch_tx(uuid[], text, text, text, uuid[], uuid, text, text, text) IS
  '279: operate Taller atómico. Claim idempotencia antes de efectos. Cast series_status.';
COMMENT ON FUNCTION public.workshop_return_series_batch_tx(uuid[], text, text, text, boolean, uuid, text, text, text) IS
  '279: return/reproceso atómico. Conserva current_repairs. Matriz manual explícita.';

-- RPCs principales: solo service_role (Next.js las llama server-side).
REVOKE ALL ON FUNCTION public.workshop_operate_series_batch_tx(uuid[], text, text, text, uuid[], uuid, text, text, text)
  FROM PUBLIC;
REVOKE ALL ON FUNCTION public.workshop_operate_series_batch_tx(uuid[], text, text, text, uuid[], uuid, text, text, text)
  FROM anon;
REVOKE ALL ON FUNCTION public.workshop_operate_series_batch_tx(uuid[], text, text, text, uuid[], uuid, text, text, text)
  FROM authenticated;
REVOKE ALL ON FUNCTION public.workshop_return_series_batch_tx(uuid[], text, text, text, boolean, uuid, text, text, text)
  FROM PUBLIC;
REVOKE ALL ON FUNCTION public.workshop_return_series_batch_tx(uuid[], text, text, text, boolean, uuid, text, text, text)
  FROM anon;
REVOKE ALL ON FUNCTION public.workshop_return_series_batch_tx(uuid[], text, text, text, boolean, uuid, text, text, text)
  FROM authenticated;

GRANT EXECUTE ON FUNCTION public.workshop_operate_series_batch_tx(uuid[], text, text, text, uuid[], uuid, text, text, text)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.workshop_return_series_batch_tx(uuid[], text, text, text, boolean, uuid, text, text, text)
  TO service_role;

NOTIFY pgrst, 'reload schema';
