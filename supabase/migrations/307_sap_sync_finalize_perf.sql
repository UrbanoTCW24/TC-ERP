-- 307: sap_sync_matches_finalize — evita statement timeout en G985 grandes (~100k series).
-- Usa tablas temp indexadas, marca matches por p_session_id si los arrays vienen vacíos,
-- y extiende statement_timeout solo dentro de la función.

CREATE OR REPLACE FUNCTION public.sap_sync_matches_finalize(
  p_upload_id uuid,
  p_session_id uuid,
  p_matched_series_ids uuid[] DEFAULT '{}',
  p_matched_equipo_ids uuid[] DEFAULT '{}',
  p_reset_unmatched boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_series_unmatched int := 0;
  v_equipos_unmatched int := 0;
  v_series_matched int := 0;
  v_equipos_matched int := 0;
BEGIN
  PERFORM set_config('statement_timeout', '300s', true);

  CREATE TEMP TABLE tmp_sap_matched_series (id uuid PRIMARY KEY) ON COMMIT DROP;

  IF coalesce(cardinality(p_matched_series_ids), 0) > 0 THEN
    INSERT INTO tmp_sap_matched_series (id)
    SELECT DISTINCT unnest(p_matched_series_ids);
  ELSE
    INSERT INTO tmp_sap_matched_series (id)
    SELECT s.id
    FROM public.series s
    WHERE s.sap_validation_id = p_session_id
      AND coalesce(s.sap_status, '') = 'Validado';
  END IF;
  SELECT count(*)::int INTO v_series_matched FROM tmp_sap_matched_series;
  ANALYZE tmp_sap_matched_series;

  CREATE TEMP TABLE tmp_sap_matched_equipos (id uuid PRIMARY KEY) ON COMMIT DROP;

  IF coalesce(cardinality(p_matched_equipo_ids), 0) > 0 THEN
    INSERT INTO tmp_sap_matched_equipos (id)
    SELECT DISTINCT unnest(p_matched_equipo_ids);
  ELSE
    INSERT INTO tmp_sap_matched_equipos (id)
    SELECT DISTINCT s.service_order_id
    FROM public.series s
    INNER JOIN tmp_sap_matched_series m ON m.id = s.id
    WHERE s.service_order_id IS NOT NULL;

    -- Equipos tocados en apply_chunk (last_sap_sync de esta sesión).
    INSERT INTO tmp_sap_matched_equipos (id)
    SELECT so.id
    FROM public.service_orders so
    JOIN public.sap_validation_sessions sv ON sv.id = p_session_id
    WHERE so.last_sap_sync >= sv.fecha_fin - interval '30 seconds'
    ON CONFLICT (id) DO NOTHING;
  END IF;
  SELECT count(*)::int INTO v_equipos_matched FROM tmp_sap_matched_equipos;
  ANALYZE tmp_sap_matched_equipos;

  IF p_reset_unmatched THEN
  -- Equipos activos (sin series despachadas) no presentes en el G985.
    UPDATE public.service_orders so
    SET sap_integration_status = 'Sin Coincidencia',
        last_sap_sync = now()
    WHERE EXISTS (
      SELECT 1 FROM public.series s WHERE s.service_order_id = so.id
    )
      AND NOT EXISTS (
        SELECT 1
        FROM public.series sd
        WHERE sd.service_order_id = so.id
          AND sd.current_status::text = 'dispatched'
      )
      AND NOT EXISTS (
        SELECT 1 FROM tmp_sap_matched_equipos me WHERE me.id = so.id
      );
    GET DIAGNOSTICS v_equipos_unmatched = ROW_COUNT;

    -- Series de OS ya marcadas sin match (excluye despachadas).
    UPDATE public.series s
    SET sap_status = 'Sin Coincidencia',
        sap_validation_id = p_session_id
    WHERE s.service_order_id IS NOT NULL
      AND NOT EXISTS (
        SELECT 1
        FROM public.series sd
        WHERE sd.service_order_id = s.service_order_id
          AND sd.current_status::text = 'dispatched'
      )
      AND EXISTS (
        SELECT 1
        FROM public.service_orders so
        WHERE so.id = s.service_order_id
          AND so.sap_integration_status = 'Sin Coincidencia'
      )
      AND NOT EXISTS (
        SELECT 1 FROM tmp_sap_matched_series ms WHERE ms.id = s.id
      );
    GET DIAGNOSTICS v_series_unmatched = ROW_COUNT;

    -- Hermanas en OS matched: alinear a Validado.
    UPDATE public.series s
    SET sap_status = 'Validado',
        sap_validation_id = p_session_id
    WHERE EXISTS (
        SELECT 1 FROM tmp_sap_matched_equipos me WHERE me.id = s.service_order_id
      )
      AND NOT EXISTS (
        SELECT 1 FROM tmp_sap_matched_series ms WHERE ms.id = s.id
      )
      AND coalesce(s.sap_status, '') IS DISTINCT FROM 'Validado';

    IF p_upload_id IS NOT NULL THEN
      UPDATE public.sap_uploads
      SET no_encontrados = v_equipos_unmatched
      WHERE id = p_upload_id;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'series_unmatched', v_series_unmatched,
    'equipos_unmatched', v_equipos_unmatched,
    'series_matched', v_series_matched,
    'equipos_matched', v_equipos_matched
  );
END;
$$;

REVOKE ALL ON FUNCTION public.sap_sync_matches_finalize(uuid, uuid, uuid[], uuid[], boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sap_sync_matches_finalize(uuid, uuid, uuid[], uuid[], boolean)
  TO service_role;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'internal') THEN
    EXECUTE $fn$
      CREATE OR REPLACE FUNCTION internal.sap_sync_matches_finalize(
        p_upload_id uuid, p_session_id uuid, p_matched_series_ids uuid[],
        p_matched_equipo_ids uuid[], p_reset_unmatched boolean
      ) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = public
      AS $s$ SELECT public.sap_sync_matches_finalize(
        p_upload_id, p_session_id, p_matched_series_ids, p_matched_equipo_ids, p_reset_unmatched
      ) $s$
    $fn$;
    EXECUTE 'GRANT EXECUTE ON FUNCTION internal.sap_sync_matches_finalize(uuid, uuid, uuid[], uuid[], boolean) TO service_role';
  END IF;
END;
$$;

NOTIFY pgrst, 'reload schema';