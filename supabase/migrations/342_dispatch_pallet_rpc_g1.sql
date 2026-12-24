-- TC-ERP-DSP-PALLET-001 G1 — RPC transaccionales tarima

BEGIN;

CREATE OR REPLACE FUNCTION public.dispatch_pallet_assert_bodega_role()
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM public.app_assert_any_role('admin', 'supervisor', 'bodega');
END;
$$;

CREATE OR REPLACE FUNCTION public.dispatch_pallet_assert_supervisor_role()
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM public.app_assert_any_role('admin', 'supervisor');
END;
$$;

CREATE OR REPLACE FUNCTION public.dispatch_pallet_log_event(
  p_pallet_id uuid,
  p_event_type text,
  p_actor_id uuid,
  p_payload jsonb DEFAULT '{}'::jsonb
)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  INSERT INTO public.dispatch_pallet_events (pallet_id, event_type, actor_id, payload)
  VALUES (p_pallet_id, p_event_type, p_actor_id, coalesce(p_payload, '{}'::jsonb));
$$;

CREATE OR REPLACE FUNCTION public.dispatch_pallet_idempotency_get(p_key uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT response FROM public.dispatch_pallet_rpc_idempotency WHERE idempotency_key = p_key;
$$;

CREATE OR REPLACE FUNCTION public.dispatch_pallet_idempotency_put(
  p_key uuid,
  p_rpc_name text,
  p_actor_id uuid,
  p_response jsonb
)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  INSERT INTO public.dispatch_pallet_rpc_idempotency (idempotency_key, rpc_name, actor_id, response)
  VALUES (p_key, p_rpc_name, p_actor_id, p_response)
  ON CONFLICT (idempotency_key) DO NOTHING;
$$;

CREATE OR REPLACE FUNCTION public.dispatch_pallet_open_tx(
  p_client_id uuid,
  p_destination text,
  p_operator_id uuid,
  p_capacity integer DEFAULT NULL,
  p_idempotency_key uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id uuid;
  v_code text;
  v_cached jsonb;
BEGIN
  PERFORM public.dispatch_pallet_assert_bodega_role();

  IF p_idempotency_key IS NOT NULL THEN
    v_cached := public.dispatch_pallet_idempotency_get(p_idempotency_key);
    IF v_cached IS NOT NULL THEN RETURN v_cached; END IF;
  END IF;

  IF p_client_id IS NULL OR nullif(trim(p_destination), '') IS NULL THEN
    RAISE EXCEPTION 'VALIDATION: client_id y destination son obligatorios.';
  END IF;

  v_code := public.next_dispatch_pallet_code();
  INSERT INTO public.dispatch_pallets (
    pallet_code, client_id, destination, capacity, opened_by
  ) VALUES (
    v_code, p_client_id, trim(p_destination), p_capacity, p_operator_id
  ) RETURNING id INTO v_id;

  PERFORM public.dispatch_pallet_log_event(v_id, 'OPEN', p_operator_id, jsonb_build_object('pallet_code', v_code));

  v_cached := jsonb_build_object('success', true, 'pallet_id', v_id, 'pallet_code', v_code, 'status', 'ABIERTA');

  IF p_idempotency_key IS NOT NULL THEN
    PERFORM public.dispatch_pallet_idempotency_put(p_idempotency_key, 'dispatch_pallet_open_tx', p_operator_id, v_cached);
  END IF;

  RETURN v_cached;
END;
$$;

CREATE OR REPLACE FUNCTION public.dispatch_pallet_confirm_criteria_tx(
  p_pallet_id uuid,
  p_material_sap text,
  p_valuation_bucket text,
  p_brand_id uuid,
  p_model_id uuid,
  p_operator_id uuid,
  p_client_contract_rule_id uuid DEFAULT NULL,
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
  v_bucket text := upper(trim(p_valuation_bucket));
BEGIN
  PERFORM public.dispatch_pallet_assert_bodega_role();

  IF p_idempotency_key IS NOT NULL THEN
    v_cached := public.dispatch_pallet_idempotency_get(p_idempotency_key);
    IF v_cached IS NOT NULL THEN RETURN v_cached; END IF;
  END IF;

  SELECT * INTO v_p FROM public.dispatch_pallets WHERE id = p_pallet_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  IF v_p.status <> 'ABIERTA' THEN RAISE EXCEPTION 'PALLET_NOT_OPEN'; END IF;
  IF v_p.item_count > 0 THEN RAISE EXCEPTION 'CRITERIA_LOCKED: Tarima con equipos; no puede cambiar criterios.'; END IF;

  IF v_bucket NOT IN ('VALORADO', 'NOVALORADO') THEN
    RAISE EXCEPTION 'VALIDATION: valuation_bucket inválido.';
  END IF;
  IF nullif(trim(p_material_sap), '') IS NULL OR p_brand_id IS NULL OR p_model_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION: material, marca y modelo obligatorios.';
  END IF;

  IF p_client_contract_rule_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.dispatch_client_contract_rules r
      WHERE r.id = p_client_contract_rule_id
        AND r.client_id = v_p.client_id
        AND r.brand_id = p_brand_id
        AND r.model_id = p_model_id
        AND (r.effective_to IS NULL OR r.effective_to > now())
    ) THEN
      RAISE EXCEPTION 'CONTRACT_RULE_MISMATCH';
    END IF;
  END IF;

  UPDATE public.dispatch_pallets
  SET
    material_sap = upper(trim(p_material_sap)),
    valuation_bucket = v_bucket,
    brand_id = p_brand_id,
    model_id = p_model_id,
    client_contract_rule_id = p_client_contract_rule_id,
    criteria_confirmed_at = now(),
    criteria_confirmed_by = p_operator_id,
    updated_at = now()
  WHERE id = p_pallet_id;

  PERFORM public.dispatch_pallet_log_event(p_pallet_id, 'CRITERIA_CONFIRMED', p_operator_id,
    jsonb_build_object('material_sap', upper(trim(p_material_sap)), 'valuation_bucket', v_bucket));

  v_cached := jsonb_build_object('success', true, 'pallet_id', p_pallet_id, 'criteria_confirmed', true);

  IF p_idempotency_key IS NOT NULL THEN
    PERFORM public.dispatch_pallet_idempotency_put(p_idempotency_key, 'dispatch_pallet_confirm_criteria_tx', p_operator_id, v_cached);
  END IF;
  RETURN v_cached;
END;
$$;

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

  -- Capacidad: un equipo (OS) por pistoleo, aunque reserve hermanas de serie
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

CREATE OR REPLACE FUNCTION public.dispatch_pallet_remove_tx(
  p_pallet_id uuid,
  p_series_id uuid,
  p_reason text,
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
  v_os uuid;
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

  SELECT service_order_id INTO v_os FROM public.series WHERE id = p_series_id;
  SELECT coalesce(array_agg(i.series_id), '{}') INTO v_ids
  FROM public.dispatch_pallet_items i
  WHERE i.pallet_id = p_pallet_id AND i.service_order_id = v_os AND i.removed_at IS NULL;

  IF v_ids IS NOT NULL AND array_length(v_ids, 1) IS NOT NULL THEN
    PERFORM 1 FROM public.dispatch_pallet_items
    WHERE pallet_id = p_pallet_id AND series_id = ANY (v_ids) AND removed_at IS NULL
    FOR UPDATE;
  END IF;

  FOREACH v_id IN ARRAY coalesce(v_ids, ARRAY[]::uuid[]) LOOP
    UPDATE public.dispatch_pallet_items
    SET removed_at = now(), removed_by = p_operator_id, removal_reason = nullif(trim(p_reason), '')
    WHERE pallet_id = p_pallet_id AND series_id = v_id AND removed_at IS NULL;

    UPDATE public.dispatch_logistics_reservations
    SET released_at = now(), released_by = p_operator_id, release_reason = coalesce(nullif(trim(p_reason), ''), 'removed')
    WHERE series_id = v_id AND reservation_kind = 'PALLET' AND reservation_ref_id = p_pallet_id AND released_at IS NULL;
  END LOOP;

  UPDATE public.dispatch_pallets
  SET item_count = greatest(0, item_count - 1), updated_at = now()
  WHERE id = p_pallet_id;

  PERFORM public.dispatch_pallet_log_event(p_pallet_id, 'SCAN_REMOVE', p_operator_id,
    jsonb_build_object('series_ids', v_ids, 'reason', p_reason));

  v_cached := jsonb_build_object('success', true, 'item_count', (SELECT item_count FROM public.dispatch_pallets WHERE id = p_pallet_id));

  IF p_idempotency_key IS NOT NULL THEN
    PERFORM public.dispatch_pallet_idempotency_put(p_idempotency_key, 'dispatch_pallet_remove_tx', p_operator_id, v_cached);
  END IF;
  RETURN v_cached;
END;
$$;

CREATE OR REPLACE FUNCTION public.dispatch_pallet_close_tx(
  p_pallet_id uuid,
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
  r record;
BEGIN
  PERFORM public.dispatch_pallet_assert_bodega_role();

  IF p_idempotency_key IS NOT NULL THEN
    v_cached := public.dispatch_pallet_idempotency_get(p_idempotency_key);
    IF v_cached IS NOT NULL THEN RETURN v_cached; END IF;
  END IF;

  SELECT * INTO v_p FROM public.dispatch_pallets WHERE id = p_pallet_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  IF v_p.status <> 'ABIERTA' THEN RAISE EXCEPTION 'PALLET_NOT_OPEN'; END IF;
  IF v_p.item_count < 1 THEN RAISE EXCEPTION 'EMPTY_PALLET'; END IF;

  FOR r IN
    SELECT i.id AS item_id, s.*
    FROM public.dispatch_pallet_items i
    JOIN public.series s ON s.id = i.series_id
    WHERE i.pallet_id = p_pallet_id AND i.removed_at IS NULL
    FOR UPDATE OF i
  LOOP
    UPDATE public.dispatch_pallet_items
    SET
      snapshot_material = r.material,
      snapshot_valuation = r.valuation,
      snapshot_brand_id = r.brand_id,
      snapshot_model_id = r.model_id,
      snapshot_serial_number = r.serial_number,
      snapshot_s2 = r.s2,
      snapshot_s3 = r.s3,
      snapshot_s4 = r.s4,
      snapshot_sap_status = r.sap_status,
      snapshot_taken_at = now()
    WHERE id = r.item_id;
  END LOOP;

  UPDATE public.dispatch_pallets
  SET status = 'CERRADA', closed_by = p_operator_id, closed_at = now(), updated_at = now()
  WHERE id = p_pallet_id;

  PERFORM public.dispatch_pallet_log_event(p_pallet_id, 'CLOSE', p_operator_id, '{}'::jsonb);

  v_cached := jsonb_build_object('success', true, 'status', 'CERRADA');

  IF p_idempotency_key IS NOT NULL THEN
    PERFORM public.dispatch_pallet_idempotency_put(p_idempotency_key, 'dispatch_pallet_close_tx', p_operator_id, v_cached);
  END IF;
  RETURN v_cached;
END;
$$;

CREATE OR REPLACE FUNCTION public.dispatch_pallet_check_sap_drift_tx(p_pallet_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_p public.dispatch_pallets%ROWTYPE;
  v_diff jsonb := '[]'::jsonb;
  r record;
  v_needs boolean := false;
BEGIN
  PERFORM public.dispatch_pallet_assert_bodega_role();
  SELECT * INTO v_p FROM public.dispatch_pallets WHERE id = p_pallet_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  IF v_p.status NOT IN ('CERRADA', 'VINCULADA_OUTBOUND') THEN
    RETURN jsonb_build_object('ok', true, 'revalidation_required', false);
  END IF;

  FOR r IN
    SELECT i.*, s.material, s.valuation, s.brand_id, s.model_id, s.serial_number, s.s2, s.s3, s.s4, s.sap_status
    FROM public.dispatch_pallet_items i
    JOIN public.series s ON s.id = i.series_id
  WHERE i.pallet_id = p_pallet_id AND i.removed_at IS NULL AND i.snapshot_taken_at IS NOT NULL
  LOOP
    IF r.snapshot_material IS DISTINCT FROM r.material
      OR r.snapshot_valuation IS DISTINCT FROM r.valuation
      OR r.snapshot_brand_id IS DISTINCT FROM r.brand_id
      OR r.snapshot_model_id IS DISTINCT FROM r.model_id
      OR r.snapshot_serial_number IS DISTINCT FROM r.serial_number
      OR r.snapshot_s2 IS DISTINCT FROM r.s2
      OR r.snapshot_s3 IS DISTINCT FROM r.s3
      OR r.snapshot_s4 IS DISTINCT FROM r.s4
      OR r.snapshot_sap_status IS DISTINCT FROM r.sap_status
    THEN
      v_needs := true;
      v_diff := v_diff || jsonb_build_array(jsonb_build_object('series_id', r.series_id));
    END IF;
  END LOOP;

  IF v_needs THEN
    UPDATE public.dispatch_pallets
    SET revalidation_status = 'REVALIDATION_REQUIRED', updated_at = now()
    WHERE id = p_pallet_id AND revalidation_status = 'OK';
    PERFORM public.dispatch_pallet_log_event(p_pallet_id, 'REVALIDATION_REQUIRED', NULL, v_diff);
  END IF;

  RETURN jsonb_build_object('revalidation_required', v_needs, 'diff_count', jsonb_array_length(v_diff));
END;
$$;

CREATE OR REPLACE FUNCTION public.dispatch_pallet_clear_revalidation_tx(
  p_pallet_id uuid,
  p_operator_id uuid,
  p_reason text,
  p_ack_payload jsonb DEFAULT '{}'::jsonb,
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
BEGIN
  PERFORM public.dispatch_pallet_assert_supervisor_role();

  IF p_idempotency_key IS NOT NULL THEN
    v_cached := public.dispatch_pallet_idempotency_get(p_idempotency_key);
    IF v_cached IS NOT NULL THEN RETURN v_cached; END IF;
  END IF;

  SELECT * INTO v_p FROM public.dispatch_pallets WHERE id = p_pallet_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  IF v_p.revalidation_status <> 'REVALIDATION_REQUIRED' THEN
    RAISE EXCEPTION 'REVALIDATION_NOT_REQUIRED';
  END IF;
  IF nullif(trim(p_reason), '') IS NULL THEN RAISE EXCEPTION 'REASON_REQUIRED'; END IF;

  -- BD-02: supervisor no puede violar BD-01 — rechazar si ack indica mezcla prohibida
  IF coalesce(p_ack_payload->>'allows_outbound', 'false') <> 'true' THEN
    RAISE EXCEPTION 'REVALIDATION_BLOCKED: Resolver homogeneidad antes de continuar.';
  END IF;

  UPDATE public.dispatch_pallets
  SET revalidation_status = 'CLEARED_BY_SUPERVISOR', updated_at = now()
  WHERE id = p_pallet_id;

  PERFORM public.dispatch_pallet_log_event(p_pallet_id, 'REVALIDATION_CLEARED', p_operator_id,
    jsonb_build_object('reason', p_reason, 'ack', p_ack_payload));

  v_cached := jsonb_build_object('success', true, 'revalidation_status', 'CLEARED_BY_SUPERVISOR');
  IF p_idempotency_key IS NOT NULL THEN
    PERFORM public.dispatch_pallet_idempotency_put(p_idempotency_key, 'dispatch_pallet_clear_revalidation_tx', p_operator_id, v_cached);
  END IF;
  RETURN v_cached;
END;
$$;

CREATE OR REPLACE FUNCTION public.dispatch_pallet_link_outbound_tx(
  p_pallet_id uuid,
  p_box_id uuid,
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
BEGIN
  PERFORM public.dispatch_pallet_assert_bodega_role();
  PERFORM public.dispatch_pallet_check_sap_drift_tx(p_pallet_id);

  IF p_idempotency_key IS NOT NULL THEN
    v_cached := public.dispatch_pallet_idempotency_get(p_idempotency_key);
    IF v_cached IS NOT NULL THEN RETURN v_cached; END IF;
  END IF;

  SELECT * INTO v_p FROM public.dispatch_pallets WHERE id = p_pallet_id FOR UPDATE;
  IF v_p.revalidation_status = 'REVALIDATION_REQUIRED' THEN
    RAISE EXCEPTION 'REVALIDATION_REQUIRED';
  END IF;
  IF v_p.status <> 'CERRADA' THEN RAISE EXCEPTION 'PALLET_NOT_CLOSED'; END IF;

  IF NOT EXISTS (SELECT 1 FROM public.boxes b WHERE b.id = p_box_id AND upper(trim(b.rack_location)) = 'OUTBOUND') THEN
    RAISE EXCEPTION 'INVALID_OUTBOUND_BOX';
  END IF;

  UPDATE public.dispatch_pallets
  SET status = 'VINCULADA_OUTBOUND', linked_outbound_box_id = p_box_id, updated_at = now()
  WHERE id = p_pallet_id;

  PERFORM public.dispatch_pallet_log_event(p_pallet_id, 'OUTBOUND_LINK', p_operator_id, jsonb_build_object('box_id', p_box_id));

  v_cached := jsonb_build_object('success', true, 'status', 'VINCULADA_OUTBOUND');
  IF p_idempotency_key IS NOT NULL THEN
    PERFORM public.dispatch_pallet_idempotency_put(p_idempotency_key, 'dispatch_pallet_link_outbound_tx', p_operator_id, v_cached);
  END IF;
  RETURN v_cached;
END;
$$;

CREATE OR REPLACE FUNCTION public.dispatch_pallet_unlink_outbound_tx(
  p_pallet_id uuid,
  p_operator_id uuid,
  p_reason text,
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
BEGIN
  PERFORM public.dispatch_pallet_assert_supervisor_role();

  IF p_idempotency_key IS NOT NULL THEN
    v_cached := public.dispatch_pallet_idempotency_get(p_idempotency_key);
    IF v_cached IS NOT NULL THEN RETURN v_cached; END IF;
  END IF;

  SELECT * INTO v_p FROM public.dispatch_pallets WHERE id = p_pallet_id FOR UPDATE;
  IF v_p.status <> 'VINCULADA_OUTBOUND' THEN RAISE EXCEPTION 'NOT_LINKED'; END IF;

  UPDATE public.dispatch_pallets
  SET status = 'CERRADA', linked_outbound_box_id = NULL, updated_at = now()
  WHERE id = p_pallet_id;

  PERFORM public.dispatch_pallet_log_event(p_pallet_id, 'OUTBOUND_UNLINK', p_operator_id,
    jsonb_build_object('reason', p_reason));

  v_cached := jsonb_build_object('success', true, 'status', 'CERRADA');
  IF p_idempotency_key IS NOT NULL THEN
    PERFORM public.dispatch_pallet_idempotency_put(p_idempotency_key, 'dispatch_pallet_unlink_outbound_tx', p_operator_id, v_cached);
  END IF;
  RETURN v_cached;
END;
$$;

CREATE OR REPLACE FUNCTION public.dispatch_pallet_reopen_tx(
  p_pallet_id uuid,
  p_operator_id uuid,
  p_reason text,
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
BEGIN
  PERFORM public.dispatch_pallet_assert_supervisor_role();

  IF p_idempotency_key IS NOT NULL THEN
    v_cached := public.dispatch_pallet_idempotency_get(p_idempotency_key);
    IF v_cached IS NOT NULL THEN RETURN v_cached; END IF;
  END IF;

  SELECT * INTO v_p FROM public.dispatch_pallets WHERE id = p_pallet_id FOR UPDATE;
  IF v_p.status = 'DESPACHADA' THEN RAISE EXCEPTION 'REOPEN_FORBIDDEN'; END IF;
  IF v_p.status = 'VINCULADA_OUTBOUND' THEN RAISE EXCEPTION 'UNLINK_REQUIRED'; END IF;
  IF v_p.status <> 'CERRADA' THEN RAISE EXCEPTION 'PALLET_NOT_CLOSED'; END IF;
  IF nullif(trim(p_reason), '') IS NULL THEN RAISE EXCEPTION 'REASON_REQUIRED'; END IF;

  UPDATE public.dispatch_pallets
  SET status = 'ABIERTA', closed_at = NULL, closed_by = NULL, updated_at = now()
  WHERE id = p_pallet_id;

  PERFORM public.dispatch_pallet_log_event(p_pallet_id, 'REOPEN', p_operator_id, jsonb_build_object('reason', p_reason));

  v_cached := jsonb_build_object('success', true, 'status', 'ABIERTA');
  IF p_idempotency_key IS NOT NULL THEN
    PERFORM public.dispatch_pallet_idempotency_put(p_idempotency_key, 'dispatch_pallet_reopen_tx', p_operator_id, v_cached);
  END IF;
  RETURN v_cached;
END;
$$;

CREATE OR REPLACE FUNCTION public.dispatch_pallet_cancel_tx(
  p_pallet_id uuid,
  p_operator_id uuid,
  p_reason text,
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
  v_id uuid;
BEGIN
  PERFORM public.dispatch_pallet_assert_bodega_role();

  IF p_idempotency_key IS NOT NULL THEN
    v_cached := public.dispatch_pallet_idempotency_get(p_idempotency_key);
    IF v_cached IS NOT NULL THEN RETURN v_cached; END IF;
  END IF;

  SELECT * INTO v_p FROM public.dispatch_pallets WHERE id = p_pallet_id FOR UPDATE;
  IF v_p.status = 'DESPACHADA' THEN RAISE EXCEPTION 'CANCEL_FORBIDDEN'; END IF;
  IF v_p.status = 'VINCULADA_OUTBOUND' THEN RAISE EXCEPTION 'UNLINK_REQUIRED'; END IF;
  IF v_p.status = 'CANCELADA' THEN RAISE EXCEPTION 'ALREADY_CANCELLED'; END IF;

  FOR v_id IN
    SELECT i.series_id FROM public.dispatch_pallet_items i
    WHERE i.pallet_id = p_pallet_id AND i.removed_at IS NULL
  LOOP
    UPDATE public.dispatch_logistics_reservations
    SET released_at = now(), released_by = p_operator_id, release_reason = 'cancel'
    WHERE series_id = v_id AND reservation_kind = 'PALLET' AND reservation_ref_id = p_pallet_id AND released_at IS NULL;

    UPDATE public.dispatch_pallet_items
    SET removed_at = now(), removed_by = p_operator_id, removal_reason = coalesce(nullif(trim(p_reason), ''), 'cancel')
    WHERE pallet_id = p_pallet_id AND series_id = v_id AND removed_at IS NULL;
  END LOOP;

  UPDATE public.dispatch_pallets
  SET status = 'CANCELADA', cancelled_at = now(), cancelled_by = p_operator_id, item_count = 0, updated_at = now()
  WHERE id = p_pallet_id;

  PERFORM public.dispatch_pallet_log_event(p_pallet_id, 'CANCEL', p_operator_id, jsonb_build_object('reason', p_reason));

  v_cached := jsonb_build_object('success', true, 'status', 'CANCELADA', 'pallet_code', v_p.pallet_code);
  IF p_idempotency_key IS NOT NULL THEN
    PERFORM public.dispatch_pallet_idempotency_put(p_idempotency_key, 'dispatch_pallet_cancel_tx', p_operator_id, v_cached);
  END IF;
  RETURN v_cached;
END;
$$;

CREATE OR REPLACE FUNCTION public.dispatch_pallet_dispatch_tx(
  p_pallet_id uuid,
  p_destination text,
  p_guide_number text,
  p_operator_id uuid,
  p_operator_name text DEFAULT 'Operador',
  p_dispatch_batch_id uuid DEFAULT NULL,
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
  v_series_ids uuid[];
  v_sibling_ids uuid[];
  v_all_ids uuid[];
  v_dispatch_id uuid;
  v_guide text;
BEGIN
  PERFORM public.dispatch_pallet_assert_bodega_role();
  PERFORM public.dispatch_pallet_check_sap_drift_tx(p_pallet_id);

  IF p_idempotency_key IS NOT NULL THEN
    v_cached := public.dispatch_pallet_idempotency_get(p_idempotency_key);
    IF v_cached IS NOT NULL THEN RETURN v_cached; END IF;
  END IF;

  SELECT * INTO v_p FROM public.dispatch_pallets WHERE id = p_pallet_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  IF v_p.status = 'DESPACHADA' THEN RAISE EXCEPTION 'ALREADY_DISPATCHED'; END IF;
  IF v_p.status NOT IN ('CERRADA', 'VINCULADA_OUTBOUND') THEN RAISE EXCEPTION 'PALLET_NOT_READY'; END IF;
  IF v_p.revalidation_status = 'REVALIDATION_REQUIRED' THEN RAISE EXCEPTION 'REVALIDATION_REQUIRED'; END IF;

  SELECT coalesce(array_agg(DISTINCT i.series_id ORDER BY i.series_id), '{}') INTO v_series_ids
  FROM public.dispatch_pallet_items i
  WHERE i.pallet_id = p_pallet_id AND i.removed_at IS NULL;

  IF v_series_ids IS NULL OR array_length(v_series_ids, 1) IS NULL THEN
    RAISE EXCEPTION 'EMPTY_PALLET';
  END IF;

  PERFORM 1 FROM public.series WHERE id = ANY (v_series_ids) FOR UPDATE;

  SELECT coalesce(array_agg(DISTINCT sib.id), '{}') INTO v_sibling_ids
  FROM public.series box_s
  JOIN public.series sib ON sib.service_order_id IS NOT NULL AND sib.service_order_id = box_s.service_order_id
  WHERE box_s.id = ANY (v_series_ids) AND NOT (sib.id = ANY (v_series_ids));

  IF v_sibling_ids IS NOT NULL AND array_length(v_sibling_ids, 1) IS NOT NULL THEN
    PERFORM 1 FROM public.series WHERE id = ANY (v_sibling_ids) FOR UPDATE;
  END IF;

  v_all_ids := v_series_ids || coalesce(v_sibling_ids, '{}');
  v_guide := coalesce(nullif(trim(p_guide_number), ''), nullif(trim(p_destination), ''), v_p.destination);

  UPDATE public.series
  SET current_status = 'dispatched', current_box_id = NULL, updated_at = now()
  WHERE id = ANY (v_all_ids);

  UPDATE public.service_orders so
  SET status = 'DESPACHADO'
  WHERE so.id IN (
    SELECT DISTINCT s.service_order_id FROM public.series s
    WHERE s.id = ANY (v_all_ids) AND s.service_order_id IS NOT NULL
  );

  UPDATE public.dispatch_logistics_reservations
  SET released_at = now(), released_by = p_operator_id, release_reason = 'dispatched'
  WHERE series_id = ANY (v_all_ids) AND released_at IS NULL;

  INSERT INTO public.dispatches (
    dispatch_type, guide_number, dispatched_by, notes, dispatch_batch_id, box_id
  ) VALUES (
    'unit_pallet'::public.dispatch_type,
    v_guide,
    p_operator_id,
    coalesce(nullif(trim(p_destination), ''), v_p.destination),
    p_dispatch_batch_id,
    v_p.linked_outbound_box_id
  ) RETURNING id INTO v_dispatch_id;

  INSERT INTO public.dispatch_items (dispatch_id, series_id, box_id)
  SELECT v_dispatch_id, unnest(v_series_ids), v_p.linked_outbound_box_id;

  UPDATE public.dispatch_pallets
  SET status = 'DESPACHADA', dispatch_id = v_dispatch_id, updated_at = now()
  WHERE id = p_pallet_id;

  PERFORM public.dispatch_pallet_log_event(p_pallet_id, 'DISPATCH_CONFIRMED', p_operator_id,
    jsonb_build_object('dispatch_id', v_dispatch_id, 'guide_number', v_guide));

  v_cached := jsonb_build_object(
    'success', true,
    'dispatch_id', v_dispatch_id,
    'guide_number', v_guide,
    'series_count', array_length(v_series_ids, 1)
  );

  IF p_idempotency_key IS NOT NULL THEN
    PERFORM public.dispatch_pallet_idempotency_put(p_idempotency_key, 'dispatch_pallet_dispatch_tx', p_operator_id, v_cached);
  END IF;
  RETURN v_cached;
END;
$$;

-- Grants RPC
DO $$
DECLARE
  fn text;
BEGIN
  FOREACH fn IN ARRAY ARRAY[
    'dispatch_pallet_open_tx(uuid,text,uuid,integer,uuid)',
    'dispatch_pallet_confirm_criteria_tx(uuid,text,text,uuid,uuid,uuid,uuid,uuid)',
    'dispatch_pallet_scan_add_tx(uuid,text,uuid,uuid)',
    'dispatch_pallet_remove_tx(uuid,uuid,text,uuid,uuid)',
    'dispatch_pallet_close_tx(uuid,uuid,uuid)',
    'dispatch_pallet_check_sap_drift_tx(uuid)',
    'dispatch_pallet_clear_revalidation_tx(uuid,uuid,text,jsonb,uuid)',
    'dispatch_pallet_link_outbound_tx(uuid,uuid,uuid,uuid)',
    'dispatch_pallet_unlink_outbound_tx(uuid,uuid,text,uuid)',
    'dispatch_pallet_reopen_tx(uuid,uuid,text,uuid)',
    'dispatch_pallet_cancel_tx(uuid,uuid,text,uuid)',
    'dispatch_pallet_dispatch_tx(uuid,text,text,uuid,text,uuid,uuid)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', fn);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated, service_role', fn);
  END LOOP;
END $$;

COMMIT;

NOTIFY pgrst, 'reload schema';