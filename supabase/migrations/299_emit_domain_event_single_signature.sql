-- 299 — PostgREST exige firma única de emit_domain_event (ambigüedad text vs uuid en p_correlation_id).
-- Mantiene la firma canónica de 050: (text,text,text,jsonb,text,text,text,uuid).

DO $$
DECLARE
  r record;
  v_canonical text := 'text, text, text, jsonb, text, text, text, uuid';
BEGIN
  FOR r IN
    SELECT p.oid,
      pg_catalog.pg_get_function_identity_arguments(p.oid) AS args
    FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'emit_domain_event'
  LOOP
  IF lower(trim(r.args)) <> lower(v_canonical) THEN
      EXECUTE format('DROP FUNCTION IF EXISTS public.emit_domain_event(%s)', r.args);
    END IF;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.emit_domain_event(
  p_event_type text,
  p_aggregate_type text,
  p_aggregate_id text,
  p_payload jsonb DEFAULT '{}'::jsonb,
  p_correlation_id text DEFAULT NULL,
  p_source text DEFAULT 'platform',
  p_actor_label text DEFAULT NULL,
  p_audit_log_id uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id uuid;
BEGIN
  INSERT INTO public.domain_events (
    event_type,
    aggregate_type,
    aggregate_id,
    correlation_id,
    source,
    actor_label,
    payload,
    audit_log_id
  ) VALUES (
    p_event_type,
    p_aggregate_type,
    p_aggregate_id,
    NULLIF(trim(p_correlation_id), ''),
    COALESCE(p_source, 'platform'),
    p_actor_label,
    COALESCE(p_payload, '{}'::jsonb),
    p_audit_log_id
  )
  RETURNING id INTO v_id;

  INSERT INTO public.outbox_event (
    event_name,
    payload,
    status,
    correlation_id,
    domain_event_id
  ) VALUES (
    p_event_type,
    jsonb_build_object(
      'eventName', p_event_type,
      'aggregateType', p_aggregate_type,
      'aggregateId', p_aggregate_id,
      'correlationId', NULLIF(trim(p_correlation_id), ''),
      'source', COALESCE(p_source, 'platform'),
      'payload', COALESCE(p_payload, '{}'::jsonb),
      'domainEventId', v_id
    ),
    'PENDING',
    NULLIF(trim(p_correlation_id), ''),
    v_id
  );

  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.emit_domain_event(text, text, text, jsonb, text, text, text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.emit_domain_event(text, text, text, jsonb, text, text, text, uuid)
  TO authenticated, service_role;

COMMENT ON FUNCTION public.emit_domain_event(text, text, text, jsonb, text, text, text, uuid) IS
  'Firma única (299). p_correlation_id siempre text; los UUID deben enviarse como texto.';