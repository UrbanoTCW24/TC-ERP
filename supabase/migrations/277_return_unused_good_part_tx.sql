-- =============================================================================
-- 277 — Devolución atómica de pieza BUENA no utilizada
-- - return_status: CANCELLED_UNUSED (cierra retorno PENDING de pieza reemplazada)
-- - RPC return_unused_good_part_tx: stock + ítem + IN_RETURN_GOOD en una TX
-- - Backfill seguro: RETURNED + PENDING → CANCELLED_UNUSED (sin tocar inventario)
-- =============================================================================

-- 1) Ampliar check de return_status
DO $$
BEGIN
  ALTER TABLE public.part_dispatch_items
    DROP CONSTRAINT IF EXISTS part_dispatch_items_return_status_check;
  ALTER TABLE public.part_dispatch_items
    ADD CONSTRAINT part_dispatch_items_return_status_check
    CHECK (return_status IN (
      'NOT_REQUIRED', 'PENDING', 'RECEIVED', 'EVALUATED', 'SCRAP', 'VENDOR', 'CANCELLED_UNUSED'
    ));
END $$;

ALTER TABLE public.part_dispatch_items
  ADD COLUMN IF NOT EXISTS unused_return_notes text;

-- 2) Backfill histórico inconsistente (sin movimientos ni stock)
UPDATE public.part_dispatch_items
SET return_status = 'CANCELLED_UNUSED'
WHERE unused_return_status = 'RETURNED'
  AND return_status = 'PENDING';

-- 3) RPC atómica
CREATE OR REPLACE FUNCTION public.return_unused_good_part_tx(
  p_dispatch_item_id uuid,
  p_notes text DEFAULT NULL,
  p_actor_name text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_item public.part_dispatch_items%ROWTYPE;
  v_dispatch public.part_dispatches%ROWTYPE;
  v_inv public.parts_inventory%ROWTYPE;
  v_source text;
  v_qty integer;
  v_next_new numeric;
  v_next_rec numeric;
  v_reserved_new numeric;
  v_reserved_rec numeric;
  v_new_return_status text;
  v_cancelled_pending boolean := false;
  v_motivo text;
  v_notes text;
  v_actor uuid := auth.uid();
  v_movement_id uuid;
BEGIN
  -- AuthZ: taller + bodega + supervisión (service_role pasa en app_assert_any_role)
  PERFORM public.app_assert_any_role(
    'admin'::public.app_role,
    'supervisor'::public.app_role,
    'tecnico'::public.app_role,
    'qc'::public.app_role,
    'bodega'::public.app_role
  );

  IF p_dispatch_item_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION: dispatch_item_id requerido'
      USING ERRCODE = '22023';
  END IF;

  SELECT *
    INTO v_item
  FROM public.part_dispatch_items
  WHERE id = p_dispatch_item_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Ítem de despacho no encontrado'
      USING ERRCODE = 'P0002';
  END IF;

  -- Idempotencia: ya devuelta → éxito sin tocar stock
  IF v_item.unused_return_status = 'RETURNED' THEN
    SELECT *
      INTO v_dispatch
    FROM public.part_dispatches
    WHERE id = v_item.dispatch_id;

    RETURN jsonb_build_object(
      'id', v_item.id,
      'qty', v_item.qty,
      'sourceType', coalesce(v_item.source_type, 'NEW'),
      'alreadyReturned', true,
      'returnStatus', v_item.return_status,
      'unusedReturnStatus', v_item.unused_return_status,
      'serviceOrderId', v_dispatch.service_order_id,
      'seriesId', v_dispatch.series_id,
      'dispatchId', v_dispatch.id,
      'dispatchNumber', v_dispatch.dispatch_number
    );
  END IF;

  IF v_item.receipt_status = 'NOT_RECEIVED' THEN
    RAISE EXCEPTION 'NOT_RECEIVED: No se puede devolver una pieza marcada como no recibida'
      USING ERRCODE = '22023';
  END IF;

  v_qty := coalesce(v_item.qty, 0);
  IF v_qty <= 0 THEN
    RAISE EXCEPTION 'VALIDATION: Cantidad inválida para devolver'
      USING ERRCODE = '22023';
  END IF;

  v_source := CASE
    WHEN upper(coalesce(v_item.source_type, 'NEW')) = 'RECOVERED' THEN 'RECOVERED'
    ELSE 'NEW'
  END;

  SELECT *
    INTO v_dispatch
  FROM public.part_dispatches
  WHERE id = v_item.dispatch_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Despacho no encontrado'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_item.return_status = 'PENDING' THEN
    v_new_return_status := 'CANCELLED_UNUSED';
    v_cancelled_pending := true;
  ELSE
    v_new_return_status := v_item.return_status;
  END IF;

  v_motivo := nullif(trim(coalesce(p_notes, '')), '');
  IF v_motivo IS NULL THEN
    v_motivo := 'La pieza no solucionó la falla';
  END IF;

  v_notes := format(
    'Devolución pieza buena sin usar · %s' || E'\n' || 'Motivo: %s%s',
    coalesce(v_dispatch.dispatch_number, v_item.id::text),
    v_motivo,
    CASE
      WHEN v_cancelled_pending THEN
        E'\n' || 'Retorno cancelado: Pieza nueva/recuperada devuelta sin utilizar; no hubo sustitución definitiva'
      ELSE ''
    END
  );

  -- Reclamar el ítem ANTES de tocar stock (evita doble incremento)
  UPDATE public.part_dispatch_items
  SET
    unused_return_status = 'RETURNED',
    unused_return_at = now(),
    unused_return_by = v_actor,
    unused_return_by_name = nullif(trim(coalesce(p_actor_name, '')), ''),
    unused_return_notes = v_motivo,
    return_status = v_new_return_status,
    receipt_status = 'RECEIVED',
    receipt_confirmed_at = coalesce(receipt_confirmed_at, now()),
    receipt_confirmed_by = coalesce(receipt_confirmed_by, v_actor),
    receipt_confirmed_by_name = coalesce(
      nullif(trim(receipt_confirmed_by_name), ''),
      nullif(trim(coalesce(p_actor_name, '')), '')
    )
  WHERE id = v_item.id
    AND unused_return_status = 'NONE';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'CONFLICT: No se pudo marcar la devolución'
      USING ERRCODE = '40001';
  END IF;

  -- Inventario (crear fila si falta) + lock
  INSERT INTO public.parts_inventory (catalog_id, qty_on_hand, qty_reserved, qty_new_on_hand, qty_recovered_on_hand)
  VALUES (v_item.catalog_id, 0, 0, 0, 0)
  ON CONFLICT (catalog_id) DO NOTHING;

  SELECT *
    INTO v_inv
  FROM public.parts_inventory
  WHERE catalog_id = v_item.catalog_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Inventario no encontrado'
      USING ERRCODE = 'P0002';
  END IF;

  v_next_new := coalesce(v_inv.qty_new_on_hand, v_inv.qty_on_hand, 0);
  v_next_rec := coalesce(v_inv.qty_recovered_on_hand, 0);
  IF v_source = 'NEW' THEN
    v_next_new := v_next_new + v_qty;
  ELSE
    v_next_rec := v_next_rec + v_qty;
  END IF;
  v_reserved_new := coalesce(v_inv.qty_new_reserved, v_inv.qty_reserved, 0);
  v_reserved_rec := coalesce(v_inv.qty_recovered_reserved, 0);

  UPDATE public.parts_inventory
  SET
    qty_on_hand = v_next_new + v_next_rec,
    qty_new_on_hand = v_next_new,
    qty_recovered_on_hand = v_next_rec,
    qty_reserved = v_reserved_new + v_reserved_rec,
    qty_new_reserved = v_reserved_new,
    qty_recovered_reserved = v_reserved_rec,
    updated_at = now()
  WHERE id = v_inv.id;

  INSERT INTO public.part_movements (
    catalog_id,
    movement_type,
    qty,
    source_type,
    unit_cost,
    service_order_id,
    series_id,
    ref_type,
    ref_id,
    notes,
    created_by
  ) VALUES (
    v_item.catalog_id,
    'IN_RETURN_GOOD',
    v_qty,
    v_source,
    coalesce(v_item.unit_cost, 0),
    v_dispatch.service_order_id,
    v_dispatch.series_id,
    'part_dispatch_item',
    v_item.id,
    v_notes,
    v_actor
  )
  RETURNING id INTO v_movement_id;

  RETURN jsonb_build_object(
    'id', v_item.id,
    'qty', v_qty,
    'sourceType', v_source,
    'alreadyReturned', false,
    'returnStatus', v_new_return_status,
    'unusedReturnStatus', 'RETURNED',
    'cancelledPendingReturn', v_cancelled_pending,
    'qtyOnHand', v_next_new + v_next_rec,
    'qtyNewOnHand', v_next_new,
    'qtyRecoveredOnHand', v_next_rec,
    'movementId', v_movement_id,
    'serviceOrderId', v_dispatch.service_order_id,
    'seriesId', v_dispatch.series_id,
    'dispatchId', v_dispatch.id,
    'dispatchNumber', v_dispatch.dispatch_number,
    'motivo', v_motivo
  );
END;
$$;

COMMENT ON FUNCTION public.return_unused_good_part_tx(uuid, text, text) IS
  '277: devolución atómica de pieza buena no usada (IN_RETURN_GOOD). Idempotente. Cancela retorno PENDING como CANCELLED_UNUSED.';

REVOKE ALL ON FUNCTION public.return_unused_good_part_tx(uuid, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.return_unused_good_part_tx(uuid, text, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.return_unused_good_part_tx(uuid, text, text)
  TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
