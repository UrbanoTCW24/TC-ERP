-- P0-03 — Solo lectura (prod/QA). Guía 420963771-1 — 6 equipos no procesados en UI.
-- RPC: classify_equipment_batch_tx → classify_equipment_batch_tx_validated_write (317, 318).
-- No ejecutar UPDATE/DELETE. Registrar error exacto de RPC en erp_audit / respuesta JSON errors[].

-- 1) Recepción y transferencia SAP
SELECT r.id AS reception_id,
       r.guide_number,
       r.status AS reception_status,
       st.id AS sap_transfer_id,
       st.status AS transfer_status,
       st.expected_units,
       st.received_units
FROM public.receptions r
LEFT JOIN public.sap_transfers st ON st.reception_id = r.id
WHERE r.guide_number ILIKE '%420963771%'
   OR r.guide_number = '420963771-1';

-- 2) OS / series vinculadas a la recepción (conteo vs 39 recibidas / 6 pendientes UI)
SELECT so.id,
       so.os_label,
       so.status,
       s.serial_number,
       s.current_status
FROM public.service_orders so
JOIN public.receptions r ON r.id = so.reception_id
LEFT JOIN public.series s ON s.service_order_id = so.id
WHERE r.guide_number ILIKE '%420963771%'
ORDER BY so.created_at, s.serial_number;

-- 3) Bandeja CAC / unidades pendientes de clasificar (si existe vista/tabla tray)
SELECT ctu.*
FROM public.cac_tray_units ctu
JOIN public.service_orders so ON so.id = ctu.service_order_id
JOIN public.receptions r ON r.id = so.reception_id
WHERE r.guide_number ILIKE '%420963771%'
ORDER BY ctu.updated_at DESC NULLS LAST
LIMIT 200;

-- 4) Eventos de dominio recientes classify
SELECT created_at, event_type, entity_id, payload->>'mainSerial' AS main_serial, correlation_id
FROM public.domain_events
WHERE event_type IN ('equipment.classified', 'equipment.batch_classified')
  AND payload->>'receptionId' IN (
    SELECT id::text FROM public.receptions WHERE guide_number ILIKE '%420963771%'
  )
ORDER BY created_at DESC
LIMIT 50;