-- TC-ERP-DSP-PALLET-001 G1 Foundation — snapshot SAP ref, close_tx update (BD-02)

ALTER TABLE public.dispatch_pallet_items
  ADD COLUMN IF NOT EXISTS snapshot_sap_validation_ref text;

COMMENT ON COLUMN public.dispatch_pallet_items.snapshot_sap_validation_ref IS
  'Referencia validación SAP al cierre (OS integration y/o sap_status unidad). Inmutable tras snapshot_taken_at.';

CREATE OR REPLACE FUNCTION public.dispatch_pallet_items_protect_snapshots()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.snapshot_taken_at IS NOT NULL THEN
    IF NEW.snapshot_material IS DISTINCT FROM OLD.snapshot_material
      OR NEW.snapshot_valuation IS DISTINCT FROM OLD.snapshot_valuation
      OR NEW.snapshot_brand_id IS DISTINCT FROM OLD.snapshot_brand_id
      OR NEW.snapshot_model_id IS DISTINCT FROM OLD.snapshot_model_id
      OR NEW.snapshot_serial_number IS DISTINCT FROM OLD.snapshot_serial_number
      OR NEW.snapshot_s2 IS DISTINCT FROM OLD.snapshot_s2
      OR NEW.snapshot_s3 IS DISTINCT FROM OLD.snapshot_s3
      OR NEW.snapshot_s4 IS DISTINCT FROM OLD.snapshot_s4
      OR NEW.snapshot_sap_status IS DISTINCT FROM OLD.snapshot_sap_status
      OR NEW.snapshot_sap_validation_ref IS DISTINCT FROM OLD.snapshot_sap_validation_ref
    THEN
      RAISE EXCEPTION 'SNAPSHOT_IMMUTABLE: No se puede alterar snapshot histórico.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.dispatch_pallet_close_tx(
  p_pallet_id uuid,
  p_operator_id uuid,
  p_idempotency_key uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_p public.dispatch_pallets%ROWTYPE;
  v_cached jsonb;
  r record;
  v_sap_ref text;
BEGIN
  PERFORM public.dispatch_pallet_assert_bodega_role();

  IF p_idempotency_key IS NOT NULL THEN
    v_cached := public.dispatch_pallet_idempotency_get(p_idempotency_key);
    IF v_cached IS NOT NULL THEN RETURN v_cached; END IF;
  END IF;

  SELECT * INTO v_p FROM public.dispatch_pallets WHERE id = p_pallet_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  IF v_p.status <> 'ABIERTA' THEN RAISE EXCEPTION 'PALLET_NOT_OPEN'; END IF;
  IF v_p.item_count < 1 THEN RAISE EXCEPTION 'EMPTY_PALLET'; END IF;

  FOR r IN
    SELECT i.id AS item_id, s.*, so.sap_integration_status AS os_sap_status
    FROM public.dispatch_pallet_items i
    JOIN public.series s ON s.id = i.series_id
    LEFT JOIN public.service_orders so ON so.id = i.service_order_id
    WHERE i.pallet_id = p_pallet_id AND i.removed_at IS NULL
    FOR UPDATE OF i
  LOOP
    v_sap_ref := coalesce(nullif(trim(r.os_sap_status), ''), nullif(trim(r.sap_status), ''), '—');
    UPDATE public.dispatch_pallet_items
    SET
      snapshot_material = r.material,
      snapshot_valuation = r.valuation,
      snapshot_brand_id = r.brand_id,
      snapshot_model_id = r.model_id,
      snapshot_serial_number = r.serial_number,
      snapshot_s2 = r.s2,
      snapshot_s3 = r.s3,
      snapshot_s4 = r.s4,
      snapshot_sap_status = r.sap_status,
      snapshot_sap_validation_ref = v_sap_ref,
      snapshot_taken_at = now()
    WHERE id = r.item_id;
  END LOOP;

  UPDATE public.dispatch_pallets
  SET status = 'CERRADA', closed_by = p_operator_id, closed_at = now(), updated_at = now()
  WHERE id = p_pallet_id;

  PERFORM public.dispatch_pallet_log_event(p_pallet_id, 'CLOSE', p_operator_id, '{}'::jsonb);

  v_cached := jsonb_build_object('success', true, 'status', 'CERRADA');

  IF p_idempotency_key IS NOT NULL THEN
    PERFORM public.dispatch_pallet_idempotency_put(p_idempotency_key, 'dispatch_pallet_close_tx', p_operator_id, v_cached);
  END IF;
  RETURN v_cached;
END;
$$;

NOTIFY pgrst, 'reload schema';