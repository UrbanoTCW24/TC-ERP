-- 01 — SIMULACIÓN (solo lectura). Ciclos abiertos de OS DESPACHADO por destino.
-- El corte es la fecha desde la que existe el trigger 275. Confirme la instalación
-- real en cada entorno y use el mismo valor en 02_aplicar_lote.sql.
-- 'posterior al corte' debe ser 0: si no, hay otra causa y NO se debe aplicar 02.
WITH p AS (SELECT timestamptz '2026-10-20 00:00:00-06' AS corte),
abiertos AS (
  SELECT so.id AS os_id, so.os_label, so.closed_at, c.id AS cycle_id,
    (so.closed_at >= p.corte) AS posterior,
    (upper(trim(so.status)) = 'DESPACHADO'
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
      )) AS grupo_a
  FROM p
  CROSS JOIN public.service_order_serial_cycles c
  JOIN public.service_orders so ON so.id = c.service_order_id
  WHERE c.unlinked_at IS NULL
    AND upper(trim(so.status)) = 'DESPACHADO'
)
SELECT CASE WHEN grupo_a THEN 'A. se cerrará con 02'
            WHEN posterior THEN 'posterior al corte: investigar'
            ELSE 'revisión manual' END AS destino,
       count(*) AS ciclos,
       count(DISTINCT os_id) AS ordenes,
       min(closed_at) AS primer_cierre,
       max(closed_at) AS ultimo_cierre,
       (array_agg(DISTINCT os_label))[1:5] AS ejemplos
FROM abiertos
GROUP BY 1
ORDER BY 1;
