-- DSP-PERF-001: estabilizar HashAggregate en listado (50k+ filas, entorno aislado/prod).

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
  PERFORM set_config('work_mem', '128MB', true);
  PERFORM set_config('jit', 'off', true);
  PERFORM set_config('max_parallel_workers_per_gather', '4', true);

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

NOTIFY pgrst, 'reload schema';