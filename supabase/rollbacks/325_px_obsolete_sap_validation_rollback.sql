-- Rollback manual PX-OBS-001 (325): restaurar cuerpos previos desde migraciones 229, 119, 319, 300.
-- No ejecutar en producción sin ventana aprobada.
-- Orden: reaplicar definiciones de:
--   - capture_px_equipment_tx (229_px_capture_block_serial_other_guide.sql)
--   - finalize_px_reception_batch_tx (119_reingreso_dispatched_series.sql)
--   - sap_job_finalize_etl (319_sap_job_finalize_etl_statement_timeout.sql)
--   - trg_px_equipment_promote_prediag_guard (300_px_bodega_requires_prediag.sql)
-- Luego:
DROP TABLE IF EXISTS public.sap_g985_serial_inventory CASCADE;
ALTER TABLE public.px_reception_equipment
  DROP COLUMN IF EXISTS sap_validated_at,
  DROP COLUMN IF EXISTS sap_snapshot_job_id;