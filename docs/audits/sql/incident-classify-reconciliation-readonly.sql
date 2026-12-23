-- Conciliación CAC — solo lectura (NO ejecutar en prod sin ventana)
-- Requiere evento canónico por OS (SQL) y por serie (TS) sin sustituir por eventos de lote.
--
-- Fuentes verificadas en código:
--   SQL classify_equipment_batch_tx → equipment.classified / service_order / os_id
--   SQL cierre de lote            → equipment.batch_classified / reception (NO sustituye OS/serie)
--   TS auditClassifiedSeries      → cac.series.classified / series / series_id
--   TS auditClassifyBatchCompleted→ cac.classify.batch_completed / reception (NO sustituye serie)

-- Parámetros de ventana (ajustar antes de prod)
-- :window_from, :window_to

-- 1) Total de huecos
WITH classified AS (
  SELECT
    s.id   AS series_id,
    s.serial_number,
    so.id  AS os_id,
    so.reception_id,
    so.created_at
  FROM public.service_orders so
  JOIN public.series s ON s.service_order_id = so.id
    AND upper(trim(s.serial_number)) = upper(trim(so.main_serial))
  WHERE so.reception_id IS NOT NULL
    AND so.created_at >= timestamptz '2026-12-01 00:00:00-06'
    AND so.created_at <  timestamptz '2026-12-02 00:00:00-06'
),
os_event AS (
  SELECT aggregate_id::uuid AS os_id
  FROM public.domain_events
  WHERE event_type = 'equipment.classified'
    AND aggregate_type = 'service_order'
    AND occurred_at >= timestamptz '2026-12-01 00:00:00-06'
),
series_event AS (
  SELECT aggregate_id::uuid AS series_id
  FROM public.domain_events
  WHERE event_type = 'cac.series.classified'
    AND aggregate_type = 'series'
    AND occurred_at >= timestamptz '2026-12-01 00:00:00-06'
),
gaps AS (
  SELECT
    c.*,
    (oe.os_id IS NULL)     AS missing_os_event,
    (se.series_id IS NULL) AS missing_series_event
  FROM classified c
  LEFT JOIN os_event oe ON oe.os_id = c.os_id
  LEFT JOIN series_event se ON se.series_id = c.series_id
  WHERE oe.os_id IS NULL OR se.series_id IS NULL
)
SELECT
  count(*)::bigint AS gap_rows,
  count(*) FILTER (WHERE missing_os_event)::bigint AS missing_equipment_classified,
  count(*) FILTER (WHERE missing_series_event)::bigint AS missing_cac_series_classified
FROM gaps;

-- 2) Detalle paginable (page_size / offset)
-- SELECT serial_number, os_id, series_id, reception_id, created_at,
--        missing_os_event, missing_series_event
-- FROM gaps
-- ORDER BY created_at DESC
-- LIMIT 50 OFFSET 0;