-- =============================================================================
-- CAC-PERF P0 — series_active_service_order: predicados para índices parciales
-- =============================================================================
-- Producción (gpvocfptmsskgfpacadl): 351 reinstaló cuerpo 318 (SQL + CTE) y perdió
-- el plan indexado de 322. EXPLAIN sin predicados explícitos ~62171 cost;
-- con serial_normalized / main_serial_normalized IS NOT NULL AND <> '' ~3.04
-- (idx_series_serial_normalized_active_lookup, idx_so_main_serial_normalized_open).
-- Preserva contrato, orden serie→main_serial, permisos 322, OFFSET 0 anti-seqscan.
-- Rollback: re-aplicar 351 (no recomendado en prod con timeout 57014).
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
  IF v_key IS NULL OR v_key = '' THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT so.id, so.os_label, so.status, hit.st
  FROM (
    SELECT s.service_order_id, s.current_status::text AS st
    FROM public.series s
    WHERE s.serial_normalized IS NOT NULL
      AND s.serial_normalized <> ''
      AND s.serial_normalized = v_key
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
    WHERE so2.main_serial_normalized IS NOT NULL
      AND so2.main_serial_normalized <> ''
      AND so2.main_serial_normalized = v_key
    OFFSET 0
  ) so
  WHERE NOT public.service_order_status_is_closed(so.status)
  LIMIT 1;
END;
$$;

REVOKE ALL ON FUNCTION public.series_active_service_order(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.series_active_service_order(text) TO authenticated, service_role;

COMMENT ON FUNCTION public.series_active_service_order(text) IS
  '352 CAC-PERF: predicados explícitos + OFFSET 0 para idx_series_serial_normalized_active_lookup e idx_so_main_serial_normalized_open.';

NOTIFY pgrst, 'reload schema';