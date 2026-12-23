-- 298: Adaptador mínimo 279 (prod) — solo QA. No aplicar en prod sin autorización.
-- Reutiliza lab_gate_evaluate_initial_diagnostic (297) para lotes diagnóstico.

CREATE OR REPLACE FUNCTION public.lab_gate_normalize_serial(p_raw text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT NULLIF(
    upper(
      regexp_replace(
        regexp_replace(trim(coalesce(p_raw, '')), '^[\uFEFF\+]+', '', 'g'),
        '\s+',
        '',
        'g'
      )
    ),
    ''
  );
$$;

CREATE OR REPLACE FUNCTION public.lab_gate_assert_diagnostic_workshop_batch(
  p_action_name text,
  p_result text,
  p_series_ids uuid[]
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_action text := trim(coalesce(p_action_name, ''));
  v_result text := trim(coalesce(p_result, ''));
  v_eval jsonb;
  v_sid uuid;
BEGIN
  IF v_action <> 'DIAGNÓSTICO INICIAL COMPLETADO'
     OR v_result NOT IN ('reacondicionado', 'reparacion') THEN
    RETURN;
  END IF;

  IF p_series_ids IS NULL OR coalesce(cardinality(p_series_ids), 0) = 0 THEN
    RETURN;
  END IF;

  FOREACH v_sid IN ARRAY p_series_ids LOOP
    v_eval := public.lab_gate_evaluate_initial_diagnostic(v_sid);
    IF coalesce((v_eval->>'enforce')::boolean, false)
       AND NOT coalesce((v_eval->>'allow')::boolean, true) THEN
      RAISE EXCEPTION 'LAB_GATE_BLOCKED: series % — %',
        v_sid, coalesce(v_eval->>'message', 'Gate TC-LAB')
        USING ERRCODE = 'P0001';
    END IF;
  END LOOP;
END;
$$;

COMMENT ON FUNCTION public.lab_gate_assert_diagnostic_workshop_batch(text, text, uuid[]) IS
  'Hook para workshop_operate_series_batch_tx (279 prod). Invocar antes de UPDATE series en diagnóstico→Reac/Rep.';

REVOKE ALL ON FUNCTION public.lab_gate_assert_diagnostic_workshop_batch(text, text, uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lab_gate_assert_diagnostic_workshop_batch(text, text, uuid[]) TO authenticated;