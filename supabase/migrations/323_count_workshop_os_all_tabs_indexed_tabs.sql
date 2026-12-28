-- =============================================================================
-- 323 — Conteos de Taller: pestañas por índice y Listo sin cambiar la regla 257
-- =============================================================================
-- No modifica la 322 ni recepción.
-- La 321 no está en producción. Su archivo ya no reemplaza esta función,
-- para que un db push posterior no la pise. Orden efectivo:
--   1. No aplicar el cuerpo original de 321.
--   2. Aplicar solo 323.
--   3. 322 permanece como está.
--
-- Medido en gpvocfptmsskgfpacadl (solo lectura, mismo snapshot que la
-- función productiva): 564.9 ms, 76 887 bloques en caché, 30 bloques
-- temporales. La función actual tardó 2701.8 ms y 1 271 684 bloques.
-- Las ocho pestañas fueron idénticas.
--
-- Listo conserva las siete acciones, record_id = series.id::text,
-- current_status in_central_warehouse y COUNT DISTINCT service_order_id.
-- No es el conteo crudo de ese estado.
-- Rollback: supabase/rollbacks/323_count_workshop_os_all_tabs_indexed_tabs_rollback.sql
-- =============================================================================

CREATE OR REPLACE FUNCTION public.count_workshop_os_all_tabs()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH status_counts AS (
    SELECT
      s.current_status::text AS st,
      count(DISTINCT s.service_order_id) AS cnt
    FROM public.series s
    WHERE s.service_order_id IS NOT NULL
      AND s.current_status IN (
        'in_workshop'::public.series_status,
        'in_qc'::public.series_status,
        'waiting_parts'::public.series_status,
        'in_validation'::public.series_status,
        'ready_to_dispatch'::public.series_status,
        'in_control_warehouse'::public.series_status
      )
    GROUP BY s.current_status
  ),
  scraps_cnt AS (
    SELECT count(DISTINCT s.service_order_id) AS cnt
    FROM public.series s
    WHERE s.current_status = 'irreparable'::public.series_status
      AND s.service_order_id IS NOT NULL
      AND s.current_box_id IS NULL
      AND NOT public.series_os_has_scrap_box(s.service_order_id)
  ),
  listo_cnt AS (
    SELECT count(DISTINCT s.service_order_id)::integer AS cnt
    FROM public.series s
    WHERE s.current_status = 'in_central_warehouse'::public.series_status
      AND s.service_order_id IS NOT NULL
      AND EXISTS (
        SELECT 1
        FROM public.erp_audit_logs al
        WHERE al.record_id = s.id::text
          AND al.action IN (
            'INGRESO A TALLER',
            'DIAGNÓSTICO INICIAL COMPLETADO',
            'REPARACIÓN COMPLETADA',
            'REPARACIÓN L3 COMPLETADA',
            'CONTROL DE CALIDAD COMPLETADO',
            'REACONDICIONADO COMPLETADO',
            'TRASLADO MASIVO A TALLER'
          )
      )
  )
  SELECT jsonb_build_object(
    'diagnostico',     coalesce((SELECT cnt FROM status_counts WHERE st = 'in_workshop'), 0),
    'reparacion',      coalesce((SELECT cnt FROM status_counts WHERE st = 'in_qc'), 0),
    'esperando_partes',coalesce((SELECT cnt FROM status_counts WHERE st = 'waiting_parts'), 0),
    'qc',              coalesce((SELECT cnt FROM status_counts WHERE st = 'in_validation'), 0),
    'reacondicionado', coalesce((SELECT cnt FROM status_counts WHERE st = 'ready_to_dispatch'), 0),
    'l3',              coalesce((SELECT cnt FROM status_counts WHERE st = 'in_control_warehouse'), 0),
    'scraps',          coalesce((SELECT cnt FROM scraps_cnt), 0),
    'listo',           coalesce((SELECT cnt FROM listo_cnt), 0)
  );
$$;

REVOKE ALL ON FUNCTION public.count_workshop_os_all_tabs() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.count_workshop_os_all_tabs() TO authenticated, service_role;

COMMENT ON FUNCTION public.count_workshop_os_all_tabs() IS
  '323: seis pestañas por idx_series_status_so. Listo conserva la regla 257 (auditoría sobre la serie en bodega central).';

NOTIFY pgrst, 'reload schema';
