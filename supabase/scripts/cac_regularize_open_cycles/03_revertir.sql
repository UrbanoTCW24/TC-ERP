-- 03 — REVERTIR lo cerrado por 02 (ESCRIBE). Requiere autorización por entorno.
-- Solo reabre ciclos que siguen con el valor que escribió 02 y cuya serie no tiene ya
-- otro ciclo abierto (reingresó después): así respeta el índice único.
WITH registrados AS (
  SELECT a.record_id, (a.new_values->>'unlinked_at')::timestamptz AS valor,
         j.cycle_id::uuid AS cycle_id
  FROM public.erp_audit_logs a
  CROSS JOIN LATERAL jsonb_array_elements_text(a.new_values->'cycle_ids') AS j(cycle_id)
  WHERE a.action = 'REGULARIZA_CICLO'
    AND a.new_values->>'corrida' = 'REGULARIZA-CICLOS-CAC-A'
),
reabiertos AS (
  UPDATE public.service_order_serial_cycles c
  SET unlinked_at = NULL
  FROM (SELECT DISTINCT cycle_id, valor FROM registrados) r
  WHERE c.id = r.cycle_id
    AND c.unlinked_at = r.valor
    AND NOT EXISTS (
      SELECT 1 FROM public.service_order_serial_cycles o
      WHERE upper(trim(o.serial_number)) = upper(trim(c.serial_number))
        AND o.unlinked_at IS NULL
    )
  RETURNING c.id, c.service_order_id, r.valor
),
auditoria AS (
  INSERT INTO public.erp_audit_logs (
    module, table_name, record_id, action, severity, old_values, new_values, observations, user_agent
  )
  SELECT 'CAC', 'service_order_serial_cycles', service_order_id::text,
         'REVIERTE_REGULARIZA_CICLO', 'WARNING'::public.audit_severity,
         jsonb_build_object('unlinked_at', valor),
         jsonb_build_object('unlinked_at', NULL, 'cycle_ids', jsonb_agg(id ORDER BY id)),
         'Reversión de la regularización de ciclos históricos', session_user::text
  FROM reabiertos
  GROUP BY service_order_id, valor
  RETURNING 1
)
SELECT (SELECT count(*) FROM reabiertos) AS ciclos_reabiertos,
       (SELECT count(*) FROM auditoria) AS ordenes_auditadas;
