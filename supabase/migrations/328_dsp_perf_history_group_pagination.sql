-- DSP-PERF-001: columna guide_key + listado sin escaneo global de dispatch_items.

CREATE OR REPLACE FUNCTION public.dispatches_guide_key(p_guide text, p_id uuid)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = public
AS $$
  SELECT CASE
    WHEN nullif(btrim(coalesce(p_guide, '')), '') IS NULL THEN 'ID:' || p_id::text
    ELSE upper(btrim(p_guide))
  END;
$$;

ALTER TABLE public.dispatches
  ADD COLUMN IF NOT EXISTS guide_key text GENERATED ALWAYS AS (
    public.dispatches_guide_key(guide_number, id)
  ) STORED;

CREATE INDEX IF NOT EXISTS idx_dispatches_guide_key_dispatched_id_desc
  ON public.dispatches (guide_key, dispatched_at DESC, id DESC);

COMMENT ON COLUMN public.dispatches.guide_key IS
  'DSP-PERF-001: clave de agrupación de historial (conduce o ID único).';

CREATE OR REPLACE FUNCTION public.despacho_history_equipos_for_dispatch_ids(p_ids uuid[])
RETURNS TABLE (dispatch_id uuid, equipos_count integer)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT
    di.dispatch_id,
    count(DISTINCT coalesce(s.service_order_id::text, di.series_id::text))::integer AS equipos_count
  FROM public.dispatch_items di
  JOIN public.series s ON s.id = di.series_id
  WHERE di.dispatch_id = ANY (coalesce(p_ids, ARRAY[]::uuid[]))
  GROUP BY di.dispatch_id;
$$;

CREATE OR REPLACE FUNCTION public.list_despacho_history_groups_page(
  p_limit integer DEFAULT 25,
  p_cursor_at timestamptz DEFAULT NULL,
  p_cursor_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  PERFORM public.app_assert_any_role('admin', 'supervisor', 'bodega');

  RETURN (
    WITH params AS (
      SELECT least(greatest(coalesce(p_limit, 25), 1), 100) AS lim
    ),
    grp AS (
      SELECT
        d.guide_key,
        max(d.guide_number) FILTER (
          WHERE d.guide_number IS NOT NULL AND trim(d.guide_number) <> ''
        ) AS guide_number,
        max(d.dispatched_at) AS latest_at,
        (array_agg(d.id ORDER BY d.dispatched_at DESC, d.id DESC))[1] AS primary_id
      FROM public.dispatches d
      GROUP BY d.guide_key
    ),
    filtered AS (
      SELECT g.*
      FROM grp g
      WHERE
        p_cursor_at IS NULL
        OR p_cursor_id IS NULL
        OR (g.latest_at, g.primary_id) < (p_cursor_at, p_cursor_id)
      ORDER BY g.latest_at DESC, g.primary_id DESC
      LIMIT (SELECT lim + 1 FROM params)
    ),
    page AS (
      SELECT * FROM filtered LIMIT (SELECT lim FROM params)
    ),
    members AS (
      SELECT
        d.id,
        d.guide_key,
        d.guide_number,
        d.dispatch_type::text AS dispatch_type,
        d.notes,
        d.dispatched_at,
        d.dispatched_by,
        b.box_code
      FROM public.dispatches d
      INNER JOIN page p ON p.guide_key = d.guide_key
      LEFT JOIN public.boxes b ON b.id = d.box_id
    ),
    member_ids_flat AS (
      SELECT coalesce(array_agg(DISTINCT m.id), ARRAY[]::uuid[]) AS ids FROM members m
    ),
    equipos_counts AS (
      SELECT * FROM public.despacho_history_equipos_for_dispatch_ids(
        (SELECT ids FROM member_ids_flat)
      )
    ),
    grp_out AS (
      SELECT
        pg.guide_key,
        pg.guide_number,
        pg.latest_at,
        pg.primary_id,
        array_agg(m.id ORDER BY m.dispatched_at DESC, m.id DESC) AS member_ids,
        coalesce(
          array_agg(DISTINCT m.box_code) FILTER (WHERE m.box_code IS NOT NULL),
          ARRAY[]::text[]
        ) AS box_codes,
        sum(coalesce(ec.equipos_count, 0))::integer AS equipos_count,
        (array_agg(m.notes ORDER BY m.dispatched_at DESC))[1] AS notes,
        (array_agg(m.dispatch_type ORDER BY m.dispatched_at DESC))[1] AS dispatch_type,
        (array_agg(m.dispatched_by ORDER BY m.dispatched_at DESC))[1] AS dispatched_by
      FROM page pg
      INNER JOIN members m ON m.guide_key = pg.guide_key
      LEFT JOIN equipos_counts ec ON ec.dispatch_id = m.id
      GROUP BY pg.guide_key, pg.guide_number, pg.latest_at, pg.primary_id
    ),
    tail AS (
      SELECT latest_at, primary_id FROM page ORDER BY latest_at ASC, primary_id ASC LIMIT 1
    )
    SELECT jsonb_build_object(
      'items', coalesce(
        (
          SELECT jsonb_agg(
            jsonb_build_object(
              'id', g.primary_id,
              'guide_number', g.guide_number,
              'dispatch_type', g.dispatch_type,
              'notes', g.notes,
              'dispatched_at', g.latest_at,
              'latest_dispatched_at', g.latest_at,
              'dispatched_by', g.dispatched_by,
              'member_ids', to_jsonb(g.member_ids),
              'box_codes', to_jsonb(g.box_codes),
              'box_count', coalesce(array_length(g.box_codes, 1), cardinality(g.member_ids)),
              'equipos_count', g.equipos_count
            )
            ORDER BY g.latest_at DESC, g.primary_id DESC
          )
          FROM grp_out g
        ),
        '[]'::jsonb
      ),
      'has_more', (SELECT count(*) > (SELECT lim FROM params) FROM filtered),
      'next_cursor', (
        SELECT CASE
          WHEN tail.latest_at IS NULL THEN NULL::jsonb
          ELSE jsonb_build_object('at', tail.latest_at, 'id', tail.primary_id)
        END
        FROM tail
      ),
      'limit', (SELECT lim FROM params)
    )
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.search_despacho_history_groups(
  p_query text,
  p_limit integer DEFAULT 50,
  p_cursor_at timestamptz DEFAULT NULL,
  p_cursor_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_raw text := trim(coalesce(p_query, ''));
  v_norm text;
  v_lim integer := least(greatest(coalesce(p_limit, 50), 1), 100);
BEGIN
  PERFORM public.app_assert_any_role('admin', 'supervisor', 'bodega');

  IF length(v_raw) < 1 THEN
    RETURN jsonb_build_object(
      'items', '[]'::jsonb,
      'has_more', false,
      'next_cursor', null,
      'limit', v_lim,
      'search', v_raw
    );
  END IF;

  IF public.is_valid_equipment_serial(v_raw) THEN
    v_norm := public.normalize_equipment_serial(v_raw);
  END IF;

  RETURN (
    WITH params AS (
      SELECT v_lim AS lim, v_raw AS q, v_norm AS norm
    ),
    serial_hits AS (
      SELECT DISTINCT di.dispatch_id
      FROM public.dispatch_items di
      JOIN public.series s ON s.id = di.series_id
      WHERE (SELECT norm FROM params) IS NOT NULL
        AND (
          s.serial_normalized = (SELECT norm FROM params)
          OR coalesce(s.s2, '') = (SELECT norm FROM params)
          OR coalesce(s.s3, '') = (SELECT norm FROM params)
          OR coalesce(s.s4, '') = (SELECT norm FROM params)
        )
    ),
    text_hits AS (
      SELECT DISTINCT d2.id AS dispatch_id
      FROM public.dispatches d2
      LEFT JOIN public.boxes b ON b.id = d2.box_id
      LEFT JOIN public.cat_brands br ON br.id = b.brand_id
      LEFT JOIN public.cat_models mo ON mo.id = b.model_id
      LEFT JOIN public.profiles pr ON pr.id = d2.dispatched_by
      WHERE NOT exists (SELECT 1 FROM serial_hits LIMIT 1)
        AND (
          d2.guide_key = upper((SELECT q FROM params))
          OR d2.guide_key LIKE upper((SELECT q FROM params)) || '%'
          OR upper(trim(coalesce(b.box_code, ''))) LIKE upper((SELECT q FROM params)) || '%'
          OR upper(coalesce(d2.notes, '')) LIKE '%' || upper((SELECT q FROM params)) || '%'
          OR upper(coalesce(br.name, '')) LIKE upper((SELECT q FROM params)) || '%'
          OR upper(coalesce(mo.name, '')) LIKE upper((SELECT q FROM params)) || '%'
          OR upper(coalesce(d2.dispatch_type::text, '')) LIKE '%' || upper((SELECT q FROM params)) || '%'
          OR upper(coalesce(pr.full_name, '')) LIKE '%' || upper((SELECT q FROM params)) || '%'
          OR exists (
            SELECT 1
            FROM public.dispatch_items di
            JOIN public.series sx ON sx.id = di.series_id
            JOIN public.service_orders so ON so.id = sx.service_order_id
            WHERE di.dispatch_id = d2.id
              AND upper(coalesce(so.os_label, '')) LIKE '%' || upper((SELECT q FROM params)) || '%'
          )
        )
    ),
    match_dispatch_ids AS (
      SELECT dispatch_id FROM serial_hits
      UNION
      SELECT dispatch_id FROM text_hits
    ),
    match_keys AS (
      SELECT DISTINCT d.guide_key
      FROM public.dispatches d
      WHERE d.id IN (SELECT dispatch_id FROM match_dispatch_ids)
    ),
    grp AS (
      SELECT
        d.guide_key,
        max(d.guide_number) FILTER (
          WHERE d.guide_number IS NOT NULL AND trim(d.guide_number) <> ''
        ) AS guide_number,
        max(d.dispatched_at) AS latest_at,
        (array_agg(d.id ORDER BY d.dispatched_at DESC, d.id DESC))[1] AS primary_id
      FROM public.dispatches d
      WHERE d.guide_key IN (SELECT guide_key FROM match_keys)
      GROUP BY d.guide_key
    ),
    filtered AS (
      SELECT g.*
      FROM grp g
      WHERE
        p_cursor_at IS NULL
        OR p_cursor_id IS NULL
        OR (g.latest_at, g.primary_id) < (p_cursor_at, p_cursor_id)
      ORDER BY g.latest_at DESC, g.primary_id DESC
      LIMIT (SELECT lim + 1 FROM params)
    ),
    page AS (
      SELECT * FROM filtered LIMIT (SELECT lim FROM params)
    ),
    members AS (
      SELECT
        d.id,
        d.guide_key,
        d.guide_number,
        d.dispatch_type::text AS dispatch_type,
        d.notes,
        d.dispatched_at,
        d.dispatched_by,
        b.box_code
      FROM public.dispatches d
      INNER JOIN page p ON p.guide_key = d.guide_key
      LEFT JOIN public.boxes b ON b.id = d.box_id
    ),
    member_ids_flat AS (
      SELECT coalesce(array_agg(DISTINCT m.id), ARRAY[]::uuid[]) AS ids FROM members m
    ),
    equipos_counts AS (
      SELECT * FROM public.despacho_history_equipos_for_dispatch_ids(
        (SELECT ids FROM member_ids_flat)
      )
    ),
    grp_out AS (
      SELECT
        pg.guide_key,
        pg.guide_number,
        pg.latest_at,
        pg.primary_id,
        array_agg(m.id ORDER BY m.dispatched_at DESC, m.id DESC) AS member_ids,
        coalesce(
          array_agg(DISTINCT m.box_code) FILTER (WHERE m.box_code IS NOT NULL),
          ARRAY[]::text[]
        ) AS box_codes,
        sum(coalesce(ec.equipos_count, 0))::integer AS equipos_count,
        (array_agg(m.notes ORDER BY m.dispatched_at DESC))[1] AS notes,
        (array_agg(m.dispatch_type ORDER BY m.dispatched_at DESC))[1] AS dispatch_type,
        (array_agg(m.dispatched_by ORDER BY m.dispatched_at DESC))[1] AS dispatched_by
      FROM page pg
      INNER JOIN members m ON m.guide_key = pg.guide_key
      LEFT JOIN equipos_counts ec ON ec.dispatch_id = m.id
      GROUP BY pg.guide_key, pg.guide_number, pg.latest_at, pg.primary_id
    ),
    tail AS (
      SELECT latest_at, primary_id FROM page ORDER BY latest_at ASC, primary_id ASC LIMIT 1
    )
    SELECT jsonb_build_object(
      'items', coalesce(
        (
          SELECT jsonb_agg(
            jsonb_build_object(
              'id', g.primary_id,
              'guide_number', g.guide_number,
              'dispatch_type', g.dispatch_type,
              'notes', g.notes,
              'dispatched_at', g.latest_at,
              'dispatched_by', g.dispatched_by,
              'member_ids', to_jsonb(g.member_ids),
              'box_codes', to_jsonb(g.box_codes),
              'box_count', coalesce(array_length(g.box_codes, 1), cardinality(g.member_ids)),
              'equipos_count', g.equipos_count
            )
            ORDER BY g.latest_at DESC, g.primary_id DESC
          )
          FROM grp_out g
        ),
        '[]'::jsonb
      ),
      'has_more', (SELECT count(*) > (SELECT lim FROM params) FROM filtered),
      'next_cursor', (
        SELECT CASE
          WHEN tail.latest_at IS NULL THEN NULL::jsonb
          ELSE jsonb_build_object('at', tail.latest_at, 'id', tail.primary_id)
        END
        FROM tail
      ),
      'limit', (SELECT lim FROM params),
      'search', (SELECT q FROM params)
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.despacho_history_equipos_for_dispatch_ids(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.despacho_history_equipos_for_dispatch_ids(uuid[])
  TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';