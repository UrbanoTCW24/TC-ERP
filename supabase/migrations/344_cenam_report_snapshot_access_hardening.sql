-- 344 — CENAM snapshot: lectura solo vía RPC (no SELECT directo PostgREST).
BEGIN;

REVOKE ALL ON TABLE public.cenam_report_snapshot FROM PUBLIC;
REVOKE SELECT ON TABLE public.cenam_report_snapshot FROM anon;
REVOKE SELECT ON TABLE public.cenam_report_snapshot FROM authenticated;

DROP POLICY IF EXISTS cenam_report_snapshot_select ON public.cenam_report_snapshot;

-- get_cenam_report_snapshot / refresh_cenam_report_snapshot siguen SECURITY DEFINER
-- con GRANT EXECUTE TO authenticated (243).

COMMIT;