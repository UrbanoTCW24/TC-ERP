-- 295: RPC transaccional QA — actualización atómica política TC-LAB (Fase 1.4)
-- **SOLO entorno aislado/staging hasta aprobación explícita. No aplicar en prod sin gate.**
-- Sustituye garantía de atomicidad basada en compensación JS.

-- ---------------------------------------------------------------------------
-- Helpers RBAC (lectura RLS + validación actor en RPC)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.app_lab_gate_policy_can_read()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.app_is_admin()
    OR public.app_has_role('admin'::public.app_role)
    OR public.app_has_role('supervisor'::public.app_role)
    OR public.app_has_role('gerencia'::public.app_role);
$$;

CREATE OR REPLACE FUNCTION public.app_lab_gate_policy_can_audit_read()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.app_is_admin()
    OR public.app_has_role('admin'::public.app_role)
    OR public.app_has_role('supervisor'::public.app_role);
$$;

CREATE OR REPLACE FUNCTION public.app_user_has_operational_role(
  p_user_id uuid,
  p_role public.app_role
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.user_roles ur
    WHERE ur.user_id = p_user_id
      AND ur.role = p_role
  );
$$;

CREATE OR REPLACE FUNCTION public.app_user_is_admin(p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.user_roles ur
    INNER JOIN public.hr_positions hp ON hp.id = ur.role_id
    WHERE ur.user_id = p_user_id
      AND hp.name = 'GERENTE GENERAL'
  );
$$;

CREATE OR REPLACE FUNCTION public.app_user_can_write_lab_gate_policy(p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.app_user_is_admin(p_user_id)
    OR public.app_user_has_operational_role(p_user_id, 'admin'::public.app_role);
$$;

REVOKE ALL ON FUNCTION public.app_lab_gate_policy_can_read() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_lab_gate_policy_can_read() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.app_lab_gate_policy_can_audit_read() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_lab_gate_policy_can_audit_read() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.app_user_has_operational_role(uuid, public.app_role) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_user_has_operational_role(uuid, public.app_role) TO service_role;

REVOKE ALL ON FUNCTION public.app_user_is_admin(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_user_is_admin(uuid) TO service_role;

REVOKE ALL ON FUNCTION public.app_user_can_write_lab_gate_policy(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_user_can_write_lab_gate_policy(uuid) TO service_role;

-- ---------------------------------------------------------------------------
-- RLS: alinear PostgREST con RBAC API (sustituye SELECT abierto authenticated)
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS lab_gate_settings_read_authenticated ON public.lab_gate_settings;
CREATE POLICY lab_gate_settings_read_rbac ON public.lab_gate_settings
  FOR SELECT TO authenticated
  USING (public.app_lab_gate_policy_can_read());

DROP POLICY IF EXISTS lab_gate_technology_policies_read ON public.lab_gate_technology_policies;
CREATE POLICY lab_gate_technology_policies_read_rbac ON public.lab_gate_technology_policies
  FOR SELECT TO authenticated
  USING (public.app_lab_gate_policy_can_read());

DROP POLICY IF EXISTS lab_gate_operation_policies_read ON public.lab_gate_operation_policies;
CREATE POLICY lab_gate_operation_policies_read_rbac ON public.lab_gate_operation_policies
  FOR SELECT TO authenticated
  USING (public.app_lab_gate_policy_can_read());

DROP POLICY IF EXISTS lab_gate_policy_audit_read ON public.lab_gate_policy_audit;
CREATE POLICY lab_gate_policy_audit_read_rbac ON public.lab_gate_policy_audit
  FOR SELECT TO authenticated
  USING (public.app_lab_gate_policy_can_audit_read());

-- Sin INSERT/UPDATE/DELETE para authenticated en tablas lab_gate_* (escritura vía RPC + service_role).

-- ---------------------------------------------------------------------------
-- RPC atómica
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_update_lab_gate_policy_tx(
  p_expected_version integer,
  p_actor_id uuid,
  p_actor_name text,
  p_general_obligation_enabled boolean,
  p_enforcement_mode text,
  p_effective_from date,
  p_change_reason text,
  p_technologies jsonb,
  p_operations jsonb
)
RETURNS TABLE (ok boolean, new_version integer, error_code text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_current public.lab_gate_settings%ROWTYPE;
  v_new_version integer;
  v_new_id uuid;
  v_tx_gate boolean;
  v_tech record;
  v_op record;
  v_tech_count integer;
  v_op_count integer;
  v_active_count integer;
  v_snapshot jsonb;
  v_min_effective date := '2026-11-29'::date;
BEGIN
  IF p_actor_id IS NULL OR NOT public.app_user_can_write_lab_gate_policy(p_actor_id) THEN
    RETURN QUERY SELECT false, NULL::integer, 'FORBIDDEN'::text;
    RETURN;
  END IF;

  IF p_change_reason IS NULL OR length(trim(p_change_reason)) < 3 THEN
    RETURN QUERY SELECT false, NULL::integer, 'CHANGE_REASON_INVALID'::text;
    RETURN;
  END IF;

  IF p_enforcement_mode NOT IN ('informational', 'mandatory') THEN
    RETURN QUERY SELECT false, NULL::integer, 'ENFORCEMENT_MODE_INVALID'::text;
    RETURN;
  END IF;

  IF p_effective_from < v_min_effective THEN
    RETURN QUERY SELECT false, NULL::integer, 'EFFECTIVE_FROM_BEFORE_MINIMUM'::text;
    RETURN;
  END IF;

  SELECT count(*)::integer INTO v_tech_count
  FROM jsonb_array_elements(p_technologies) AS e;
  IF v_tech_count IS DISTINCT FROM 3 THEN
    RETURN QUERY SELECT false, NULL::integer, 'TECHNOLOGY_COUNT_INVALID'::text;
    RETURN;
  END IF;

  FOR v_tech IN
    SELECT e->>'technology_id' AS technology_id, (e->>'enabled')::boolean AS enabled
    FROM jsonb_array_elements(p_technologies) AS e
  LOOP
    IF v_tech.technology_id NOT IN (
      '301ed19a-1bf6-4745-bdfe-fe8b97b625b2',
      'cdb3b1eb-3cac-43f8-aadb-288f24d02fd7',
      '5a9cf06e-182e-4d77-9b34-c58c8a5f4e2f'
    ) THEN
      RETURN QUERY SELECT false, NULL::integer, 'TECHNOLOGY_NOT_ALLOWED'::text;
      RETURN;
    END IF;
  END LOOP;

  FOR v_op IN
    SELECT e->>'operation_code' AS operation_code, (e->>'block_when_mandatory')::boolean AS block_when_mandatory
    FROM jsonb_array_elements(p_operations) AS e
  LOOP
    IF v_op.operation_code NOT IN (
      'GATE:INITIAL_DIAGNOSTIC',
      'GATE:QUALITY_CONTROL',
      'GATE:DISPATCH',
      'WORKSHOP:REPARACIÓN COMPLETADA',
      'WORKSHOP:REACONDICIONADO COMPLETADO',
      'WORKSHOP:CONTROL DE CALIDAD COMPLETADO'
    ) THEN
      RETURN QUERY SELECT false, NULL::integer, 'OPERATION_NOT_ALLOWED'::text;
      RETURN;
    END IF;
  END LOOP;

  PERFORM pg_advisory_xact_lock(hashtext('lab_gate_policy_update'));

  SELECT * INTO v_current
  FROM public.lab_gate_settings
  WHERE is_active = true
  ORDER BY version DESC
  LIMIT 1
  FOR UPDATE;

  IF v_current.id IS NULL THEN
    IF p_expected_version IS NOT NULL AND p_expected_version <> 1 THEN
      RETURN QUERY SELECT false, NULL::integer, 'VERSION_CONFLICT'::text;
      RETURN;
    END IF;
    v_new_version := 1;
    v_tx_gate := false;
  ELSE
    IF p_expected_version IS NULL OR p_expected_version <> v_current.version THEN
      RETURN QUERY SELECT false, NULL::integer, 'VERSION_CONFLICT'::text;
      RETURN;
    END IF;
    v_new_version := v_current.version + 1;
  v_tx_gate := v_current.transactional_gate_authorized;
    UPDATE public.lab_gate_settings SET is_active = false WHERE id = v_current.id;
  END IF;

  v_snapshot := jsonb_build_object(
    'general_obligation_enabled', p_general_obligation_enabled,
    'enforcement_mode', p_enforcement_mode,
    'effective_from', p_effective_from::text,
    'transactional_gate_authorized', v_tx_gate,
    'technologies', p_technologies,
    'operations', p_operations
  );

  INSERT INTO public.lab_gate_settings (
    version, is_active, general_obligation_enabled, enforcement_mode,
    effective_from, transactional_gate_authorized, created_by, created_by_name, change_reason
  ) VALUES (
    v_new_version, true, p_general_obligation_enabled, p_enforcement_mode,
    p_effective_from, v_tx_gate, p_actor_id, p_actor_name, p_change_reason
  ) RETURNING id INTO v_new_id;

  INSERT INTO public.lab_gate_technology_policies (settings_id, technology_id, enabled)
  SELECT v_new_id, (e->>'technology_id')::uuid, (e->>'enabled')::boolean
  FROM jsonb_array_elements(p_technologies) AS e;

  INSERT INTO public.lab_gate_operation_policies (settings_id, operation_code, block_when_mandatory)
  SELECT v_new_id, e->>'operation_code', (e->>'block_when_mandatory')::boolean
  FROM jsonb_array_elements(p_operations) AS e;

  INSERT INTO public.lab_gate_policy_audit (
    settings_id, version, actor_id, actor_name, action, change_reason,
    previous_snapshot, new_snapshot
  ) VALUES (
    v_new_id, v_new_version, p_actor_id, p_actor_name, 'UPDATE', p_change_reason,
    CASE WHEN v_current.id IS NULL THEN NULL ELSE to_jsonb(v_current) END,
    v_snapshot
  );

  SELECT count(*)::integer INTO v_active_count
  FROM public.lab_gate_settings
  WHERE is_active = true;

  IF v_active_count <> 1 THEN
    RAISE EXCEPTION 'ACTIVE_VERSION_COUNT_INVALID: expected 1, got %', v_active_count
      USING ERRCODE = 'P0001';
  END IF;

  RETURN QUERY SELECT true, v_new_version, NULL::text;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_update_lab_gate_policy_tx(
  integer, uuid, text, boolean, text, date, text, jsonb, jsonb
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_update_lab_gate_policy_tx(
  integer, uuid, text, boolean, text, date, text, jsonb, jsonb
) TO service_role;

NOTIFY pgrst, 'reload schema';