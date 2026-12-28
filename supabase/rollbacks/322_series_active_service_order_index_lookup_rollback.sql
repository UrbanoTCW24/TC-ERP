-- Rollback 322 → restaurar series_active_service_order tal como quedó en 318.
-- No es una migración. No colocar este archivo en supabase/migrations.
-- Respaldo verificado en gpvocfptmsskgfpacadl el 2026-12-08, antes de aplicar 322:
--   owner postgres, language sql, volatile s (STABLE), security definer,
--   proconfig search_path=public, args p_serial text,
--   result TABLE(service_order_id uuid, os_label text, status text, series_status text),
--   EXECUTE: authenticated, service_role (postgres como owner). anon sin EXECUTE.

CREATE OR REPLACE FUNCTION public.series_active_service_order(p_serial text)
RETURNS TABLE (
  service_order_id uuid,
  os_label text,
  status text,
  series_status text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH sn AS (
    SELECT public.normalize_equipment_serial(p_serial) AS serial
    WHERE public.is_valid_equipment_serial(p_serial)
  )
  SELECT
    so.id,
    so.os_label,
    so.status,
    s.current_status::text
  FROM sn
  JOIN public.series s
    ON s.serial_normalized = sn.serial
   AND s.service_order_id IS NOT NULL
  JOIN public.service_orders so ON so.id = s.service_order_id
  WHERE NOT public.service_order_status_is_closed(so.status)
    AND NOT public.series_status_is_terminal(s.current_status::text)

  UNION ALL

  SELECT
    so.id,
    so.os_label,
    so.status,
    NULL::text
  FROM sn
  JOIN public.service_orders so
    ON so.main_serial_normalized = sn.serial
  WHERE NOT public.service_order_status_is_closed(so.status)
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.series_active_service_order(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.series_active_service_order(text) TO authenticated, service_role;

COMMENT ON FUNCTION public.series_active_service_order(text) IS
  '318 (CAC-PERF-02): Lookup indexado por series.serial_normalized y service_orders.main_serial_normalized (sin Seq Scan).';

NOTIFY pgrst, 'reload schema';
