-- 306: Pre-diagnóstico CAC solo en ingreso físico a Bodega Central (recepción),
-- no al completar Control de Calidad (Taller in_validation → in_central_warehouse = Equipo listo).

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
  '306: prediag obligatorio al pistoleo CAC → Bodega Central; excluye salida de QC (in_validation).';

NOTIFY pgrst, 'reload schema';