-- =============================================================================
-- 355 — Bajas de repuestos: cierre de PostgREST, auditoría y revisión atómica
-- =============================================================================
-- Causa: 231 y 232 crearon políticas FOR ALL TO authenticated USING (true). Con los
--   grants por defecto de Supabase, cualquier sesión podía aprobar bajas o alterar
--   catálogo y stock por PostgREST, sin pasar por la API.
-- Alcance: la app escribe estas tablas solo con service_role; la lectura
--   authenticated de las tablas de 231 no cambia. Sustituye a 232: sirve tanto si
--   232 ya está aplicada (QA) como si no. No modifica filas existentes.
-- Requiere: 034, 231, 233 y 20260904232533 (app_is_box_deletion_manager).
-- Rollback (conserva las solicitudes; NO hacer DROP TABLE):
--   DROP TRIGGER trg_part_deletion_requests_audit ON public.part_deletion_requests;
--   DROP FUNCTION public.trg_part_deletion_requests_audit();
--   DROP FUNCTION public.part_deletion_review_tx(uuid, text, uuid, text);
--   No reabrir las políticas de escritura: la app no las necesita.
-- =============================================================================

BEGIN;

-- 0) Prerrequisitos: abortar completo antes que dejar un cierre a medias
DO $$
BEGIN
  IF to_regprocedure('public.app_is_box_deletion_manager(uuid)') IS NULL THEN
    RAISE EXCEPTION '355: falta public.app_is_box_deletion_manager(uuid) (20260904232533)';
  END IF;
  IF to_regclass('public.erp_audit_logs') IS NULL THEN
    RAISE EXCEPTION '355: falta public.erp_audit_logs (034)';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'parts_inventory'
      AND column_name = 'qty_recovered_on_hand'
  ) OR NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'part_movements'
      AND column_name = 'source_type'
  ) THEN
    RAISE EXCEPTION '355: falta el desglose nuevo/recuperado (231 y 233)';
  END IF;
END $$;

-- 1) Tabla (misma definición que 232, por si el entorno no la tiene)
CREATE TABLE IF NOT EXISTS public.part_deletion_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  catalog_id uuid NOT NULL REFERENCES public.parts_catalog(id),
  sku text,
  part_name text,
  qty_on_hand integer NOT NULL DEFAULT 0,
  reason text NOT NULL,
  observations text,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
  requested_by uuid REFERENCES auth.users(id),
  requested_at timestamptz NOT NULL DEFAULT now(),
  reviewed_by uuid REFERENCES auth.users(id),
  reviewed_at timestamptz,
  review_notes text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS part_deletion_requests_one_pending
  ON public.part_deletion_requests (catalog_id)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS part_deletion_requests_status_idx
  ON public.part_deletion_requests (status, requested_at DESC);

COMMENT ON TABLE public.part_deletion_requests IS
  'Eliminación de piezas con stock: requiere aprobación en /autorizaciones. Acceso solo por API (service_role).';

-- 2) Solicitudes: sin acceso directo. RLS activa y sin políticas = denegado.
ALTER TABLE public.part_deletion_requests ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS part_deletion_requests_read ON public.part_deletion_requests;
DROP POLICY IF EXISTS part_deletion_requests_write ON public.part_deletion_requests;
REVOKE ALL ON public.part_deletion_requests FROM PUBLIC, anon, authenticated;
-- Sin DELETE: las solicitudes son evidencia; se cancelan con status = 'cancelled'.
REVOKE ALL ON public.part_deletion_requests FROM service_role;
GRANT SELECT, INSERT, UPDATE ON public.part_deletion_requests TO service_role;

-- 3) Tablas de 231: se retira la escritura directa; se conserva la lectura
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'parts_catalog', 'part_catalog_models', 'parts_inventory', 'part_movements',
    'part_requests', 'part_request_items', 'part_reservations',
    'part_dispatches', 'part_dispatch_items', 'part_returns',
    'purchase_orders', 'purchase_order_items', 'purchase_receipts', 'purchase_receipt_items'
  ]
  LOOP
    IF to_regclass(format('public.%I', t)) IS NULL THEN
      RAISE EXCEPTION '355: falta public.% (231)', t;
    END IF;
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', 'parts_' || t || '_write', t);
    EXECUTE format(
      'REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.%I FROM PUBLIC, anon, authenticated', t
    );
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO service_role', t);
  END LOOP;
END $$;

-- 4) Auditoría de cada alta y cambio de estado
CREATE OR REPLACE FUNCTION public.trg_part_deletion_requests_audit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NEW;
  END IF;

  INSERT INTO public.erp_audit_logs (
    user_id, module, table_name, record_id, action, severity,
    old_values, new_values, observations, user_agent
  ) VALUES (
    CASE WHEN TG_OP = 'INSERT' THEN NEW.requested_by
         ELSE coalesce(NEW.reviewed_by, OLD.reviewed_by) END,
    'Repuestos',
    'part_deletion_requests',
    NEW.id::text,
    'BAJA_PIEZA_' || upper(NEW.status),
    (CASE WHEN NEW.status = 'approved' THEN 'CRITICAL' ELSE 'INFO' END)::public.audit_severity,
    CASE WHEN TG_OP = 'UPDATE' THEN jsonb_build_object('status', OLD.status) END,
    jsonb_build_object(
      'status', NEW.status,
      'catalog_id', NEW.catalog_id,
      'sku', NEW.sku,
      'qty_on_hand', NEW.qty_on_hand,
      'requested_by', NEW.requested_by,
      'reviewed_by', NEW.reviewed_by
    ),
    coalesce(NEW.review_notes, NEW.reason),
    'trg_part_deletion_requests_audit'
  );
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.trg_part_deletion_requests_audit() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_part_deletion_requests_audit ON public.part_deletion_requests;
CREATE TRIGGER trg_part_deletion_requests_audit
  AFTER INSERT OR UPDATE OF status ON public.part_deletion_requests
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_part_deletion_requests_audit();

-- 5) Revisión atómica. La API llama con service_role (auth.uid() es NULL), por eso el
--    revisor llega como parámetro ya autenticado y solo service_role puede ejecutarla.
CREATE OR REPLACE FUNCTION public.part_deletion_review_tx(
  p_request_id uuid,
  p_decision text,
  p_reviewer_id uuid,
  p_review_notes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_req public.part_deletion_requests%ROWTYPE;
  v_inv public.parts_inventory%ROWTYPE;
  v_status text;
BEGIN
  v_status := CASE p_decision WHEN 'approve' THEN 'approved' WHEN 'reject' THEN 'rejected' END;
  IF v_status IS NULL THEN
    RAISE EXCEPTION 'INVALID_DECISION: Use approve o reject.';
  END IF;
  IF p_reviewer_id IS NULL
     OR public.app_is_box_deletion_manager(p_reviewer_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'FORBIDDEN: Solo el gerente autorizado puede resolver bajas de piezas.';
  END IF;

  SELECT * INTO v_req
  FROM public.part_deletion_requests
  WHERE id = p_request_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'REQUEST_NOT_FOUND: Solicitud no encontrada.';
  END IF;
  IF v_req.status <> 'pending' THEN
    RAISE EXCEPTION 'NOT_PENDING: La solicitud ya fue resuelta (%).', v_req.status;
  END IF;

  IF v_status = 'approved' THEN
    IF v_req.requested_by = p_reviewer_id THEN
      RAISE EXCEPTION 'SELF_APPROVAL: No puede aprobar su propia solicitud.';
    END IF;

    SELECT * INTO v_inv
    FROM public.parts_inventory
    WHERE catalog_id = v_req.catalog_id
    FOR UPDATE;

    IF FOUND THEN
      IF v_inv.qty_reserved > 0 THEN
        RAISE EXCEPTION 'HAS_RESERVATIONS: No se puede aprobar: hay cantidad reservada.';
      END IF;

      UPDATE public.parts_inventory
      SET qty_on_hand = 0,
          qty_new_on_hand = 0,
          qty_recovered_on_hand = 0,
          updated_at = now()
      WHERE id = v_inv.id;

      INSERT INTO public.part_movements (
        catalog_id, movement_type, qty, source_type, ref_type, ref_id, notes, created_by
      )
      SELECT v_req.catalog_id, 'OUT_ADJUST', m.qty, m.source_type,
             'part_deletion', v_req.id, 'Eliminación aprobada: ' || v_req.reason, p_reviewer_id
      FROM (VALUES
        ('NEW', v_inv.qty_new_on_hand),
        ('RECOVERED', v_inv.qty_recovered_on_hand)
      ) AS m(source_type, qty)
      WHERE m.qty > 0;
    END IF;

    UPDATE public.parts_catalog
    SET active = false, updated_at = now()
    WHERE id = v_req.catalog_id;
  END IF;

  UPDATE public.part_deletion_requests
  SET status = v_status,
      reviewed_by = p_reviewer_id,
      reviewed_at = now(),
      review_notes = nullif(trim(coalesce(p_review_notes, '')), '')
  WHERE id = v_req.id;

  RETURN jsonb_build_object('status', v_status, 'catalog_id', v_req.catalog_id);
END;
$$;

REVOKE ALL ON FUNCTION public.part_deletion_review_tx(uuid, text, uuid, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.part_deletion_review_tx(uuid, text, uuid, text) TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
