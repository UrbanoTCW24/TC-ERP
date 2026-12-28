-- Rollback DSP-PERF-001 (327–331). Solo entornos aislados / prueba. No producción.

REVOKE SELECT ON TABLE public.dispatches FROM authenticated;
REVOKE SELECT ON TABLE public.dispatch_items FROM authenticated;
REVOKE SELECT ON TABLE public.series FROM authenticated;
REVOKE SELECT ON TABLE public.boxes FROM authenticated;
REVOKE SELECT ON TABLE public.brands FROM authenticated;
REVOKE SELECT ON TABLE public.models FROM authenticated;

DROP TRIGGER IF EXISTS trg_dispatches_history_group_head ON public.dispatches;
DROP FUNCTION IF EXISTS public.trg_refresh_dispatch_history_group_head();
DROP FUNCTION IF EXISTS public.refresh_dispatch_history_group_head(text);
DROP TABLE IF EXISTS public.dispatch_history_group_heads;

DROP FUNCTION IF EXISTS public.search_despacho_history_groups(text, integer, timestamptz, uuid);
DROP FUNCTION IF EXISTS public.list_despacho_history_groups_page(integer, timestamptz, uuid);
DROP FUNCTION IF EXISTS public.despacho_history_equipos_for_dispatch_ids(uuid[]);
DROP FUNCTION IF EXISTS public.despacho_history_equipos_count(uuid);

DROP INDEX IF EXISTS public.idx_dispatches_guide_key_dispatched_id_desc;
ALTER TABLE public.dispatches DROP COLUMN IF EXISTS guide_key;
DROP FUNCTION IF EXISTS public.dispatches_guide_key(text, uuid);

DROP INDEX IF EXISTS public.idx_dispatches_dispatched_at_id_desc;
DROP INDEX IF EXISTS public.idx_dispatches_guide_upper;
DROP INDEX IF EXISTS public.idx_dispatch_items_dispatch_id;
DROP INDEX IF EXISTS public.idx_dispatch_items_series_id;

DELETE FROM supabase_migrations.schema_migrations
WHERE version IN ('327', '328', '329', '330', '331', '332');

NOTIFY pgrst, 'reload schema';