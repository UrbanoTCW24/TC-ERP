-- =============================================================================
-- P0-01 — Taller / QC: restaurar comportamiento certificado 306
-- =============================================================================
-- Causa: migración 305 (aplicada después de 306 en prod) reintrodujo OLD.in_validation
-- en trg_series_cac_ingreso_requires_prediag, bloqueando in_validation → in_central_warehouse.
-- Referencia: 306_qc_listo_sin_prediag_cac.sql
-- Series ejemplo: 230886302839, 230852774157 (PX, REC-800212)
-- Rollback: re-aplicar cuerpo 305 solo si se desea revertir (no recomendado).
-- =============================================================================

CREATE OR REPLACE FUNCTION public.trg_series_cac_ingreso_requires_prediag()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  v_sn text;
BEGIN
  IF TG_OP <> 'UPDATE' OR NEW.service_order_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF lower(coalesce(NEW.current_status::text, '')) = 'in_central_warehouse'
     AND lower(coalesce(OLD.current_status::text, '')) IN (
       'recepcionado_bodega_general',
       'pendiente_ingreso_bodega'
     ) THEN
    IF NOT public.service_order_has_operator_prediag(NEW.service_order_id) THEN
      v_sn := coalesce(trim(NEW.serial_number), NEW.id::text);
      RAISE EXCEPTION
        'PREDIAG_REQUIRED_CAC: Serie %: complete el prediagnóstico en Backoffice → Pre-diagnóstico antes de ingresar a Bodega.',
        v_sn;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.trg_series_cac_ingreso_requires_prediag() IS
  '349 P0-01: restaura 306 — prediag obligatorio ingreso CAC/PX→Bodega; excluye salida QC (in_validation).';

NOTIFY pgrst, 'reload schema';