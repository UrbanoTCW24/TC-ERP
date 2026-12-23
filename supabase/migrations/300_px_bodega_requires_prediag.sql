-- PX: ningún equipo activo puede pasar a Bodega Central / promoverse sin pre-diagnóstico guardado.

CREATE OR REPLACE FUNCTION public.px_count_active_equipment_missing_prediag(
  p_reception_id uuid,
  p_box_id uuid DEFAULT NULL
)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
  SELECT count(*)::integer
  FROM public.px_reception_equipment e
  WHERE e.reception_id = p_reception_id
    AND e.capture_status = 'active'
    AND (p_box_id IS NULL OR e.box_id = p_box_id)
    AND NOT EXISTS (
      SELECT 1
      FROM public.px_equipment_prediagnosticos p
      WHERE p.equipment_id = e.id
    );
$$;

CREATE OR REPLACE FUNCTION public.px_reception_prediag_readiness(p_reception_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  v_missing integer;
  v_sample text[];
BEGIN
  v_missing := public.px_count_active_equipment_missing_prediag(p_reception_id, NULL);

  IF v_missing > 0 THEN
  SELECT coalesce(array_agg(s.main_serial ORDER BY s.captured_at, s.id), ARRAY[]::text[])
  INTO v_sample
  FROM (
    SELECT e.main_serial, e.captured_at, e.id
    FROM public.px_reception_equipment e
    WHERE e.reception_id = p_reception_id
      AND e.capture_status = 'active'
      AND NOT EXISTS (
        SELECT 1 FROM public.px_equipment_prediagnosticos p WHERE p.equipment_id = e.id
      )
    ORDER BY e.captured_at, e.id
    LIMIT 5
  ) s;
  ELSE
    v_sample := ARRAY[]::text[];
  END IF;

  RETURN jsonb_build_object(
    'missing_count', v_missing,
    'sample_serials', to_jsonb(v_sample),
    'ok', v_missing = 0
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_px_box_to_bodega_prediag_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  v_missing integer;
  v_label text;
BEGIN
  IF upper(coalesce(NEW.rack_location, 'PX_CAPTURA')) = 'BODEGA_CENTRAL'
     AND upper(coalesce(OLD.rack_location, 'PX_CAPTURA')) IS DISTINCT FROM 'BODEGA_CENTRAL' THEN
    v_missing := public.px_count_active_equipment_missing_prediag(NEW.reception_id, NEW.id);
    IF v_missing > 0 THEN
      v_label := coalesce(NEW.box_code, OLD.box_code, 'caja');
      RAISE EXCEPTION
        'PREDIAG_REQUIRED: % tiene % equipo(s) sin pre-diagnóstico. Complete el pre-diagnóstico en la caja antes de enviar a Bodega.',
        v_label, v_missing;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS px_box_bodega_requires_prediag ON public.boxes;
CREATE TRIGGER px_box_bodega_requires_prediag
  BEFORE UPDATE OF rack_location, box_code ON public.boxes
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_px_box_to_bodega_prediag_guard();

CREATE OR REPLACE FUNCTION public.trg_px_equipment_promote_prediag_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
BEGIN
  IF NEW.capture_status = 'promoted'
     AND coalesce(OLD.capture_status, '') = 'active' THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.px_equipment_prediagnosticos p WHERE p.equipment_id = NEW.id
    ) THEN
      RAISE EXCEPTION
        'PREDIAG_REQUIRED: El equipo % no tiene pre-diagnóstico guardado.',
        coalesce(NEW.main_serial, NEW.id::text);
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS px_equipment_promote_requires_prediag ON public.px_reception_equipment;
CREATE TRIGGER px_equipment_promote_requires_prediag
  BEFORE UPDATE OF capture_status ON public.px_reception_equipment
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_px_equipment_promote_prediag_guard();

REVOKE ALL ON FUNCTION public.px_count_active_equipment_missing_prediag(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.px_reception_prediag_readiness(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.px_count_active_equipment_missing_prediag(uuid, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.px_reception_prediag_readiness(uuid) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';