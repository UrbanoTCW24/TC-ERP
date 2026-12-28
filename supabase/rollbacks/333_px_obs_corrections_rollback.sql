-- Rollback 333_px_obs_corrections.sql (restaura definiciones previas de 300/108/325/326/20261023)
-- Ejecutar solo en entorno aislado con ventana aprobada.

DROP TRIGGER IF EXISTS trg_receptions_px_destination_guard ON public.receptions;
DROP FUNCTION IF EXISTS public.trg_receptions_px_destination_guard();

-- Restaurar px_reception_prediag_readiness (300_px_bodega_requires_prediag.sql)
\i supabase/migrations/300_px_bodega_requires_prediag.sql

-- Restaurar finalize_px_reception_prep_one_box_tx (108_rpc_assert_px_reception.sql — función completa)
-- Reaplicar manualmente la definición de 108 si \i no está disponible en su herramienta.

-- Restaurar sap_g985_publish (325) y set_px / replace catalog (326) reaplicando esos archivos.

NOTIFY pgrst, 'reload schema';