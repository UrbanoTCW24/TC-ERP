-- Rollback orientativo: restaurar capture 325 + eliminar RPC 347 (aplicar solo en QA con ventana acordada).
DROP FUNCTION IF EXISTS public.sap_g985_px_obsolete_scan_preflight(text);
DROP FUNCTION IF EXISTS public.sap_g985_lookup_serial_for_px_obsolete(text);
DROP FUNCTION IF EXISTS public.sap_g985_published_inventory_is_ready();
-- Re-aplicar cuerpos de 335 (sap_g985_lookup_serial) y 325 (capture_px_equipment_tx) desde repo si se revierte.