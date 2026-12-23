-- 302 — Idempotencia de emit_domain_event por (tipo, agregado, correlación).
-- Reintentos de classify-equipment-batch no duplican eventos de lote/serie.

DELETE FROM public.outbox_event o
USING public.domain_events d
WHERE o.domain_event_id = d.id
  AND d.id NOT IN (
    SELECT DISTINCT ON (event_type, aggregate_type, aggregate_id, COALESCE(correlation_id, ''))
      id
    FROM public.domain_events
    ORDER BY event_type, aggregate_type, aggregate_id, COALESCE(correlation_id, ''), occurred_at ASC, id ASC
  );

DELETE FROM public.domain_events d
WHERE d.id NOT IN (
  SELECT DISTINCT ON (event_type, aggregate_type, aggregate_id, COALESCE(correlation_id, ''))
    id
  FROM public.domain_events
  ORDER BY event_type, aggregate_type, aggregate_id, COALESCE(correlation_id, ''), occurred_at ASC, id ASC
);

CREATE UNIQUE INDEX IF NOT EXISTS domain_events_emit_idempotency_uidx
  ON public.domain_events (
    event_type,
    aggregate_type,
    aggregate_id,
    (COALESCE(correlation_id, ''::text))
  );

CREATE UNIQUE INDEX IF NOT EXISTS outbox_event_domain_event_id_uidx
  ON public.outbox_event (domain_event_id)
  WHERE domain_event_id IS NOT NULL;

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
  v_corr text := NULLIF(trim(p_correlation_id), '');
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
    v_corr,
    COALESCE(p_source, 'platform'),
    p_actor_label,
    COALESCE(p_payload, '{}'::jsonb),
    p_audit_log_id
  )
  ON CONFLICT (
    event_type,
    aggregate_type,
    aggregate_id,
    (COALESCE(correlation_id, ''::text))
  )
  DO NOTHING
  RETURNING id INTO v_id;

  IF v_id IS NULL THEN
    SELECT de.id INTO v_id
    FROM public.domain_events de
    WHERE de.event_type = p_event_type
      AND de.aggregate_type = p_aggregate_type
      AND de.aggregate_id = p_aggregate_id
      AND COALESCE(de.correlation_id, '') = COALESCE(v_corr, '');
  END IF;

  IF v_id IS NULL THEN
    RAISE EXCEPTION 'EMIT_DOMAIN_EVENT_FAILED: no se pudo resolver idempotencia para %/%', p_event_type, p_aggregate_id;
  END IF;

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
      'correlationId', v_corr,
      'source', COALESCE(p_source, 'platform'),
      'payload', COALESCE(p_payload, '{}'::jsonb),
      'domainEventId', v_id
    ),
    'PENDING',
    v_corr,
    v_id
  )
  ON CONFLICT DO NOTHING;

  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.emit_domain_event(text, text, text, jsonb, text, text, text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.emit_domain_event(text, text, text, jsonb, text, text, text, uuid)
  TO authenticated, service_role;

COMMENT ON FUNCTION public.emit_domain_event(text, text, text, jsonb, text, text, text, uuid) IS
  '302: insert idempotente por event_type+aggregate+correlation; outbox 1:1 por domain_event_id.';

NOTIFY pgrst, 'reload schema';