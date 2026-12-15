-- DSP-PERF-001: índices + listado/búsqueda historial despacho (cabeceras agrupadas, keyset).

CREATE INDEX IF NOT EXISTS idx_dispatches_dispatched_at_id_desc
  ON public.dispatches (dispatched_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_dispatches_guide_upper
  ON public.dispatches (upper(trim(guide_number)))
  WHERE guide_number IS NOT NULL AND trim(guide_number) <> '';

CREATE INDEX IF NOT EXISTS idx_dispatch_items_dispatch_id
  ON public.dispatch_items (dispatch_id);

CREATE INDEX IF NOT EXISTS idx_dispatch_items_series_id
  ON public.dispatch_items (series_id);

CREATE OR REPLACE FUNCTION public.despacho_history_equipos_count(p_dispatch_id uuid)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT count(DISTINCT coalesce(s.service_order_id::text, di.series_id::text))::integer
  FROM public.dispatch_items di
  JOIN public.series s ON s.id = di.series_id
  WHERE di.dispatch_id = p_dispatch_id;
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
    equipos_counts AS (
      SELECT
        di.dispatch_id,
        count(DISTINCT coalesce(s.service_order_id::text, di.series_id::text))::integer AS equipos_count
      FROM public.dispatch_items di
      JOIN public.series s ON s.id = di.series_id
      GROUP BY di.dispatch_id
    ),
    base AS (
      SELECT
        d.id,
        d.guide_number,
        d.dispatch_type::text AS dispatch_type,
        d.notes,
        d.dispatched_at,
        d.dispatched_by,
        b.box_code,
        coalesce(ec.equipos_count, 0) AS equipos_count,
        CASE
          WHEN nullif(trim(d.guide_number), '') IS NULL THEN 'ID:' || d.id::text
          ELSE upper(trim(d.guide_number))
        END AS gkey
      FROM public.dispatches d
      LEFT JOIN public.boxes b ON b.id = d.box_id
      LEFT JOIN equipos_counts ec ON ec.dispatch_id = d.id
    ),
    grp AS (
      SELECT
        b.gkey,
        max(b.guide_number) FILTER (
          WHERE b.guide_number IS NOT NULL AND trim(b.guide_number) <> ''
        ) AS guide_number,
        max(b.dispatched_at) AS latest_at,
        (array_agg(b.id ORDER BY b.dispatched_at DESC, b.id DESC))[1] AS primary_id,
        array_agg(b.id ORDER BY b.dispatched_at DESC, b.id DESC) AS member_ids,
        coalesce(
          array_agg(DISTINCT b.box_code) FILTER (WHERE b.box_code IS NOT NULL),
          ARRAY[]::text[]
        ) AS box_codes,
        sum(b.equipos_count)::integer AS equipos_count,
        (array_agg(b.notes ORDER BY b.dispatched_at DESC))[1] AS notes,
        (array_agg(b.dispatch_type ORDER BY b.dispatched_at DESC))[1] AS dispatch_type,
        (array_agg(b.dispatched_by ORDER BY b.dispatched_at DESC))[1] AS dispatched_by
      FROM base b
      GROUP BY b.gkey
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
    tail AS (
      SELECT latest_at, primary_id
      FROM page
      ORDER BY latest_at ASC, primary_id ASC
      LIMIT 1
    )
    SELECT jsonb_build_object(
      'items', coalesce(
        (
          SELECT jsonb_agg(
            jsonb_build_object(
              'id', p.primary_id,
              'guide_number', p.guide_number,
              'dispatch_type', p.dispatch_type,
              'notes', p.notes,
              'dispatched_at', p.latest_at,
              'latest_dispatched_at', p.latest_at,
              'dispatched_by', p.dispatched_by,
              'member_ids', to_jsonb(p.member_ids),
              'box_codes', to_jsonb(p.box_codes),
              'box_count', coalesce(array_length(p.box_codes, 1), cardinality(p.member_ids)),
              'equipos_count', p.equipos_count
            )
            ORDER BY p.latest_at DESC, p.primary_id DESC
          )
          FROM page p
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
      WHERE upper(trim(coalesce(d2.guide_number, ''))) = upper((SELECT q FROM params))
         OR upper(trim(coalesce(d2.guide_number, ''))) LIKE upper((SELECT q FROM params)) || '%'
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
    ),
    match_dispatch_ids AS (
      SELECT dispatch_id FROM serial_hits
      UNION
      SELECT dispatch_id FROM text_hits
      WHERE NOT exists (SELECT 1 FROM serial_hits LIMIT 1)
    ),
    equipos_counts AS (
      SELECT
        di.dispatch_id,
        count(DISTINCT coalesce(s.service_order_id::text, di.series_id::text))::integer AS equipos_count
      FROM public.dispatch_items di
      JOIN public.series s ON s.id = di.series_id
      WHERE di.dispatch_id IN (SELECT dispatch_id FROM match_dispatch_ids)
      GROUP BY di.dispatch_id
    ),
    base AS (
      SELECT
        d.id,
        d.guide_number,
        d.dispatch_type::text AS dispatch_type,
        d.notes,
        d.dispatched_at,
        d.dispatched_by,
        b.box_code,
        coalesce(ec.equipos_count, 0) AS equipos_count,
        CASE
          WHEN nullif(trim(d.guide_number), '') IS NULL THEN 'ID:' || d.id::text
          ELSE upper(trim(d.guide_number))
        END AS gkey
      FROM public.dispatches d
      JOIN match_dispatch_ids m ON m.dispatch_id = d.id
      LEFT JOIN public.boxes b ON b.id = d.box_id
      LEFT JOIN equipos_counts ec ON ec.dispatch_id = d.id
    ),
    grp AS (
      SELECT
        b.gkey,
        max(b.guide_number) FILTER (
          WHERE b.guide_number IS NOT NULL AND trim(b.guide_number) <> ''
        ) AS guide_number,
        max(b.dispatched_at) AS latest_at,
        (array_agg(b.id ORDER BY b.dispatched_at DESC, b.id DESC))[1] AS primary_id,
        array_agg(b.id ORDER BY b.dispatched_at DESC, b.id DESC) AS member_ids,
        coalesce(
          array_agg(DISTINCT b.box_code) FILTER (WHERE b.box_code IS NOT NULL),
          ARRAY[]::text[]
        ) AS box_codes,
        sum(b.equipos_count)::integer AS equipos_count,
        (array_agg(b.notes ORDER BY b.dispatched_at DESC))[1] AS notes,
        (array_agg(b.dispatch_type ORDER BY b.dispatched_at DESC))[1] AS dispatch_type,
        (array_agg(b.dispatched_by ORDER BY b.dispatched_at DESC))[1] AS dispatched_by
      FROM base b
      GROUP BY b.gkey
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
    tail AS (
      SELECT latest_at, primary_id
      FROM page
      ORDER BY latest_at ASC, primary_id ASC
      LIMIT 1
    )
    SELECT jsonb_build_object(
      'items', coalesce(
        (
          SELECT jsonb_agg(
            jsonb_build_object(
              'id', p.primary_id,
              'guide_number', p.guide_number,
              'dispatch_type', p.dispatch_type,
              'notes', p.notes,
              'dispatched_at', p.latest_at,
              'dispatched_by', p.dispatched_by,
              'member_ids', to_jsonb(p.member_ids),
              'box_codes', to_jsonb(p.box_codes),
              'box_count', coalesce(array_length(p.box_codes, 1), cardinality(p.member_ids)),
              'equipos_count', p.equipos_count
            )
            ORDER BY p.latest_at DESC, p.primary_id DESC
          )
          FROM page p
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

REVOKE ALL ON FUNCTION public.list_despacho_history_groups_page(integer, timestamptz, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.search_despacho_history_groups(text, integer, timestamptz, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.despacho_history_equipos_count(uuid) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.list_despacho_history_groups_page(integer, timestamptz, uuid)
  TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.search_despacho_history_groups(text, integer, timestamptz, uuid)
  TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.despacho_history_equipos_count(uuid)
  TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';