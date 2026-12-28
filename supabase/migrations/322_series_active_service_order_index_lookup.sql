-- =============================================================================
-- 322 — Lookup de OS activa por índice (serie nueva deja de escanear series)
-- =============================================================================
-- Causa medida en producción (gpvocfptmsskgfpacadl, 2026-12-08):
--   series_active_service_order (migración 318) usa un CTE `sn` en las dos
--   ramas del UNION ALL. PostgreSQL no lo inlinea. El filtro
--   NOT series_status_is_terminal() se estima como casi selectivo y el
--   planificador elige Seq Scan + Hash Join:
--     series         208408 filas / 2233 ms
--     service_orders  76080 filas /  835 ms
--   Miss de equipo nuevo: 3083 ms por llamada.
--   La misma igualdad, sin poder mezclar el filtro de estado con el scan,
--   usa idx_series_serial_normalized_active_lookup e
--   idx_so_main_serial_normalized_open: 4.3 ms en producción y 0.39 ms
--   en el banco aislado con ~220k series.
--
-- classify_equipment_batch_tx llama esta función por cada serie del lote,
-- en el preflight y otra vez en validated_write. Por eso 1 equipo tardó
-- 33.78 s en producción y 111.5 s en el banco aislado (4 series).
--
-- OFFSET 0 impide que el filtro de estado baje al Seq Scan. El contrato,
-- el orden (serie antes que main_serial), los permisos, los advisory locks,
-- los eventos y el statement_timeout no cambian.
-- Rollback: supabase/rollbacks/322_series_active_service_order_index_lookup_rollback.sql
-- =============================================================================

CREATE OR REPLACE FUNCTION public.series_active_service_order(p_serial text)
RETURNS TABLE (
  service_order_id uuid,
  os_label text,
  status text,
  series_status text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_key text;
BEGIN
  IF NOT public.is_valid_equipment_serial(p_serial) THEN
    RETURN;
  END IF;

  v_key := public.normalize_equipment_serial(p_serial);

  RETURN QUERY
  SELECT so.id, so.os_label, so.status, hit.st
  FROM (
    SELECT s.service_order_id, s.current_status::text AS st
    FROM public.series s
    WHERE s.serial_normalized = v_key
      AND s.service_order_id IS NOT NULL
    OFFSET 0
  ) hit
  JOIN public.service_orders so ON so.id = hit.service_order_id
  WHERE NOT public.service_order_status_is_closed(so.status)
    AND NOT public.series_status_is_terminal(hit.st)

  UNION ALL

  SELECT so.id, so.os_label, so.status, NULL::text
  FROM (
    SELECT so2.id, so2.os_label, so2.status
    FROM public.service_orders so2
    WHERE so2.main_serial_normalized = v_key
    OFFSET 0
  ) so
  WHERE NOT public.service_order_status_is_closed(so.status)
  LIMIT 1;
END;
$$;

REVOKE ALL ON FUNCTION public.series_active_service_order(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.series_active_service_order(text) TO authenticated, service_role;

COMMENT ON FUNCTION public.series_active_service_order(text) IS
  '322: Lookup indexado. OFFSET 0 evita el Seq Scan que provocaba el filtro de estado sobre el CTE de 318.';

NOTIFY pgrst, 'reload schema';
