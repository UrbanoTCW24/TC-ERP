-- 02 — APLICAR UN LOTE (ESCRIBE). Requiere autorización por entorno.
-- Antes: ejecutar 01 y archivar su resultado. Repetir 02 hasta "ciclos_cerrados = 0".
-- Solo grupo A: unlinked_at = closed_at. No borra filas ni modifica series u OS.
-- Cada OS deja una fila en erp_audit_logs con sus ciclos; 03 la usa para revertir.
SET lock_timeout = '5s';
SET statement_timeout = '120s';

WITH p AS (
  SELECT timestamptz '2026-10-20 00:00:00-06' AS corte,
         500 AS lote_os,
         'REGULARIZA-CICLOS-CAC-A'::text AS corrida
),
elegibles AS MATERIALIZED (
  SELECT c.id AS cycle_id, so.id AS os_id, so.closed_at
  FROM p
  CROSS JOIN public.service_order_serial_cycles c
  JOIN public.service_orders so ON so.id = c.service_order_id
  WHERE upper(trim(so.status)) = 'DESPACHADO'
      AND so.closed_at IS NOT NULL
      AND so.closed_at < p.corte
      AND c.unlinked_at IS NULL
      AND so.closed_at >= c.linked_at
      AND EXISTS (
        SELECT 1 FROM public.series s
        WHERE upper(trim(s.serial_number)) = upper(trim(c.serial_number))
          AND s.service_order_id = so.id
          AND public.series_status_is_terminal(s.current_status::text)
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.series s
        WHERE upper(trim(s.serial_number)) = upper(trim(c.serial_number))
          AND (s.service_order_id IS DISTINCT FROM so.id
               OR NOT public.series_status_is_terminal(s.current_status::text))
      )
),
lote AS MATERIALIZED (
  SELECT DISTINCT os_id FROM elegibles ORDER BY os_id LIMIT (SELECT lote_os FROM p)
),
cerrados AS (
  UPDATE public.service_order_serial_cycles c
  SET unlinked_at = e.closed_at
  FROM elegibles e
  JOIN lote l ON l.os_id = e.os_id
  WHERE c.id = e.cycle_id
    AND c.unlinked_at IS NULL
  RETURNING c.id, c.service_order_id, c.unlinked_at
),
auditoria AS (
  INSERT INTO public.erp_audit_logs (
    module, table_name, record_id, action, severity, old_values, new_values, observations, user_agent
  )
  SELECT 'CAC', 'service_order_serial_cycles', x.service_order_id::text,
         'REGULARIZA_CICLO', 'WARNING'::public.audit_severity,
         jsonb_build_object('unlinked_at', NULL),
         jsonb_build_object('corrida', (SELECT corrida FROM p),
                            'unlinked_at', x.unlinked_at,
                            'cycle_ids', jsonb_agg(x.id ORDER BY x.id)),
         'Cierre de ciclos históricos con la fecha de cierre de la OS',
         session_user::text
  FROM cerrados x
  GROUP BY x.service_order_id, x.unlinked_at
  RETURNING 1
)
SELECT (SELECT count(*) FROM cerrados) AS ciclos_cerrados,
       (SELECT count(*) FROM auditoria) AS ordenes_auditadas,
       (SELECT count(*) FROM elegibles) - (SELECT count(*) FROM cerrados) AS ciclos_pendientes_grupo_a;
