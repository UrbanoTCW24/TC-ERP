-- PX-OBS-001: route_classified_px_reception_to_inventory — public.boxes no tiene updated_at.

CREATE OR REPLACE FUNCTION public.route_classified_px_reception_to_inventory()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.source = 'px'
     AND upper(coalesce(NEW.status, '')) = 'CLASIFICADA'
     AND upper(coalesce(OLD.status, '')) IS DISTINCT FROM 'CLASIFICADA'
     AND NEW.inventory_destination = 'OBSOLETE' THEN
    UPDATE public.boxes
    SET rack_location = 'OBSOLETO'
    WHERE reception_id = NEW.id
      AND rack_location = 'BODEGA_CENTRAL';

    UPDATE public.series
    SET current_status = 'obsolete'::public.series_status,
        updated_at = now()
    WHERE current_reception_id = NEW.id
      AND current_box_id IN (
        SELECT id FROM public.boxes
        WHERE reception_id = NEW.id AND rack_location = 'OBSOLETO'
      );

    INSERT INTO public.erp_audit_logs(module, table_name, record_id, action, user_id, new_values)
    VALUES (
      'recepcion_px',
      'receptions',
      NEW.id::text,
      'INGRESO BODEGA OBSOLETO',
      NEW.received_by,
      jsonb_build_object(
        'inventory_destination', 'OBSOLETE',
        'rack_location', 'OBSOLETO',
        'series_status', 'obsolete'
      )
    );
  END IF;

  IF NEW.source = 'px'
     AND upper(coalesce(NEW.status, '')) = 'CLASIFICADA'
     AND upper(coalesce(OLD.status, '')) IS DISTINCT FROM 'CLASIFICADA'
     AND NEW.inventory_destination = 'CENTRAL' THEN
    UPDATE public.series
    SET current_status = 'in_central_warehouse'::public.series_status,
        updated_at = now()
    WHERE current_reception_id = NEW.id
      AND current_box_id IN (
        SELECT id FROM public.boxes
        WHERE reception_id = NEW.id AND rack_location = 'BODEGA_CENTRAL'
      );
  END IF;

  RETURN NEW;
END;
$$;