-- CAC: ingreso físico a Bodega (scan) exige pre-diagnóstico por OS en `prediagnosticos` (no confundir con PX).

CREATE OR REPLACE FUNCTION public.service_order_has_operator_prediag(p_service_order_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.prediagnosticos p
    WHERE p.service_order_id = p_service_order_id
      AND coalesce(p.observaciones, '') NOT LIKE '[BACKFILL]%'
      AND trim(coalesce(p.dictamen, '')) <> ''
      AND trim(coalesce(p.clase_carcasa, '')) <> ''
  );
$$;

CREATE OR REPLACE FUNCTION public.trg_series_cac_ingreso_requires_prediag()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  v_os_label text;
BEGIN
  IF TG_OP <> 'UPDATE' OR NEW.service_order_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF lower(coalesce(NEW.current_status::text, '')) = 'in_central_warehouse'
     AND lower(coalesce(OLD.current_status::text, '')) IN (
       'recepcionado_bodega_general',
       'pendiente_ingreso_bodega',
       'in_validation'
     ) THEN
    IF NOT public.service_order_has_operator_prediag(NEW.service_order_id) THEN
      SELECT coalesce(so.os_label, so.main_serial, NEW.service_order_id::text)
      INTO v_os_label
      FROM public.service_orders so
      WHERE so.id = NEW.service_order_id;

      RAISE EXCEPTION
        'PREDIAG_REQUIRED_CAC: La OS % no tiene pre-diagnóstico operador en Backoffice. Regístrelo en Historial CAC → Pre-diagnóstico antes de ingresar a Bodega.',
        v_os_label;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS series_cac_ingreso_requires_prediag ON public.series;
CREATE TRIGGER series_cac_ingreso_requires_prediag
  BEFORE UPDATE OF current_status, current_box_id ON public.series
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_series_cac_ingreso_requires_prediag();

REVOKE ALL ON FUNCTION public.service_order_has_operator_prediag(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.service_order_has_operator_prediag(uuid) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';