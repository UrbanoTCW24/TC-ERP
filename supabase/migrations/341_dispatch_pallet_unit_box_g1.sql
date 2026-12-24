-- TC-ERP-DSP-PALLET-001 G1 — Tarima empaque unitario: esquema, exclusividad logística, RPC core
-- Base: main @ 99428a3. No modifica flujo G985. Feature flag en app: DSP_PALLET_UNIT_BOX_V1

-- Enum fuera de transacción (requisito PostgreSQL)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_enum e
    JOIN pg_type t ON t.oid = e.enumtypid
    WHERE t.typname = 'dispatch_type' AND e.enumlabel = 'unit_pallet'
  ) THEN
    ALTER TYPE public.dispatch_type ADD VALUE 'unit_pallet';
  END IF;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

BEGIN;

-- -----------------------------------------------------------------------------
-- Tablas
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.dispatch_client_contract_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  rule_code text NOT NULL,
  brand_id uuid NOT NULL REFERENCES public.brands(id),
  model_id uuid NOT NULL REFERENCES public.models(id),
  effective_from timestamptz NOT NULL DEFAULT now(),
  effective_to timestamptz NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (client_id, rule_code)
);

CREATE SEQUENCE IF NOT EXISTS public.dispatch_pallet_code_seq START 1;

CREATE OR REPLACE FUNCTION public.next_dispatch_pallet_code()
RETURNS text
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT 'TRM-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('public.dispatch_pallet_code_seq')::text, 5, '0');
$$;

REVOKE ALL ON FUNCTION public.next_dispatch_pallet_code() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.next_dispatch_pallet_code() TO authenticated, service_role;

CREATE TABLE IF NOT EXISTS public.dispatch_pallets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pallet_code text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'ABIERTA'
    CHECK (status IN ('ABIERTA', 'CERRADA', 'VINCULADA_OUTBOUND', 'DESPACHADA', 'CANCELADA')),
  revalidation_status text NOT NULL DEFAULT 'OK'
    CHECK (revalidation_status IN ('OK', 'REVALIDATION_REQUIRED', 'CLEARED_BY_SUPERVISOR')),
  packaging_mode text NOT NULL DEFAULT 'UNIT_PALLET'
    CHECK (packaging_mode IN ('UNIT_PALLET')),
  client_id uuid NOT NULL REFERENCES public.clients(id),
  destination text NOT NULL,
  capacity integer NULL CHECK (capacity IS NULL OR capacity > 0),
  material_sap text NULL,
  valuation_bucket text NULL CHECK (valuation_bucket IS NULL OR valuation_bucket IN ('VALORADO', 'NOVALORADO')),
  brand_id uuid NULL REFERENCES public.brands(id),
  model_id uuid NULL REFERENCES public.models(id),
  client_contract_rule_id uuid NULL REFERENCES public.dispatch_client_contract_rules(id),
  criteria_confirmed_at timestamptz NULL,
  criteria_confirmed_by uuid NULL REFERENCES public.profiles(id),
  linked_outbound_box_id uuid NULL REFERENCES public.boxes(id),
  dispatch_id uuid NULL REFERENCES public.dispatches(id),
  item_count integer NOT NULL DEFAULT 0,
  opened_by uuid NULL REFERENCES public.profiles(id),
  opened_at timestamptz NOT NULL DEFAULT now(),
  closed_by uuid NULL REFERENCES public.profiles(id),
  closed_at timestamptz NULL,
  cancelled_at timestamptz NULL,
  cancelled_by uuid NULL REFERENCES public.profiles(id),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_dispatch_pallets_status_created
  ON public.dispatch_pallets (status, created_at DESC);

CREATE TABLE IF NOT EXISTS public.dispatch_pallet_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pallet_id uuid NOT NULL REFERENCES public.dispatch_pallets(id) ON DELETE RESTRICT,
  series_id uuid NOT NULL REFERENCES public.series(id) ON DELETE RESTRICT,
  service_order_id uuid NOT NULL REFERENCES public.service_orders(id) ON DELETE RESTRICT,
  scanned_token text NOT NULL,
  scanned_match_field text NOT NULL,
  snapshot_material text NULL,
  snapshot_valuation text NULL,
  snapshot_brand_id uuid NULL,
  snapshot_model_id uuid NULL,
  snapshot_serial_number text NULL,
  snapshot_s2 text NULL,
  snapshot_s3 text NULL,
  snapshot_s4 text NULL,
  snapshot_sap_status text NULL,
  snapshot_taken_at timestamptz NULL,
  added_by uuid NULL REFERENCES public.profiles(id),
  added_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz NULL,
  removed_by uuid NULL REFERENCES public.profiles(id),
  removal_reason text NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_dispatch_pallet_items_series_active
  ON public.dispatch_pallet_items (series_id)
  WHERE removed_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_dispatch_pallet_items_pallet_active
  ON public.dispatch_pallet_items (pallet_id)
  WHERE removed_at IS NULL;

CREATE TABLE IF NOT EXISTS public.dispatch_pallet_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pallet_id uuid NOT NULL REFERENCES public.dispatch_pallets(id) ON DELETE CASCADE,
  event_type text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  actor_id uuid NULL REFERENCES public.profiles(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_dispatch_pallet_events_pallet
  ON public.dispatch_pallet_events (pallet_id, created_at DESC);

-- Reserva logística compartida (P0 exclusividad tarima vs OB / legacy UPDATE)
CREATE TABLE IF NOT EXISTS public.dispatch_logistics_reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  series_id uuid NOT NULL REFERENCES public.series(id) ON DELETE RESTRICT,
  service_order_id uuid NULL REFERENCES public.service_orders(id) ON DELETE SET NULL,
  reservation_kind text NOT NULL CHECK (reservation_kind IN ('PALLET', 'OUTBOUND_BOX')),
  reservation_ref_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  released_at timestamptz NULL,
  released_by uuid NULL REFERENCES public.profiles(id),
  release_reason text NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_dispatch_logistics_reservations_series_active
  ON public.dispatch_logistics_reservations (series_id)
  WHERE released_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_dispatch_logistics_reservations_ref
  ON public.dispatch_logistics_reservations (reservation_kind, reservation_ref_id)
  WHERE released_at IS NULL;

CREATE TABLE IF NOT EXISTS public.dispatch_pallet_rpc_idempotency (
  idempotency_key uuid PRIMARY KEY,
  rpc_name text NOT NULL,
  actor_id uuid NULL,
  request_hash text NULL,
  response jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- -----------------------------------------------------------------------------
-- RLS
-- -----------------------------------------------------------------------------
ALTER TABLE public.dispatch_pallets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dispatch_pallet_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dispatch_pallet_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dispatch_client_contract_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dispatch_logistics_reservations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS dispatch_pallets_read ON public.dispatch_pallets;
CREATE POLICY dispatch_pallets_read ON public.dispatch_pallets
  FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS dispatch_pallet_items_read ON public.dispatch_pallet_items;
CREATE POLICY dispatch_pallet_items_read ON public.dispatch_pallet_items
  FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS dispatch_pallet_events_read ON public.dispatch_pallet_events;
CREATE POLICY dispatch_pallet_events_read ON public.dispatch_pallet_events
  FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS dispatch_client_contract_rules_read ON public.dispatch_client_contract_rules;
CREATE POLICY dispatch_client_contract_rules_read ON public.dispatch_client_contract_rules
  FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS dispatch_logistics_reservations_read ON public.dispatch_logistics_reservations;
CREATE POLICY dispatch_logistics_reservations_read ON public.dispatch_logistics_reservations
  FOR SELECT TO authenticated USING (true);

-- Escrituras solo vía RPC SECURITY DEFINER (sin políticas INSERT/UPDATE para authenticated)

GRANT SELECT ON public.dispatch_pallets TO authenticated;
GRANT SELECT ON public.dispatch_pallet_items TO authenticated;
GRANT SELECT ON public.dispatch_pallet_events TO authenticated;
GRANT SELECT ON public.dispatch_client_contract_rules TO authenticated;
GRANT SELECT ON public.dispatch_logistics_reservations TO authenticated;

-- -----------------------------------------------------------------------------
-- Helpers: normalización, valoración, elegibilidad Equipo Listo (SSOT SQL)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.dispatch_pallet_normalize_token(p_token text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT upper(trim(both from coalesce(p_token, '')));
$$;

CREATE OR REPLACE FUNCTION public.dispatch_pallet_classify_valuation_bucket(p_valuation text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN coalesce(trim(p_valuation), '') = '' THEN NULL
    WHEN p_valuation ~* 'novalorad|no\s*valorad' THEN 'NOVALORADO'
    WHEN p_valuation ~* 'valorado' THEN 'VALORADO'
    ELSE NULL
  END;
$$;

CREATE OR REPLACE FUNCTION public.series_has_workshop_audit_for_listo(p_series_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.erp_audit_logs al
    WHERE al.record_id = p_series_id::text
      AND al.action IN (
        'INGRESO A TALLER',
        'DIAGNÓSTICO INICIAL COMPLETADO',
        'REPARACIÓN COMPLETADA',
        'REPARACIÓN L3 COMPLETADA',
        'CONTROL DE CALIDAD COMPLETADO',
        'REACONDICIONADO COMPLETADO',
        'TRASLADO MASIVO A TALLER'
      )
  );
$$;

CREATE OR REPLACE FUNCTION public.series_is_equipo_listo_eligible(p_series_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.series s
    WHERE s.id = p_series_id
      AND s.current_status::text = 'in_central_warehouse'
      AND s.service_order_id IS NOT NULL
      AND coalesce(s.current_box_id::text, '') = ''
      AND public.series_has_workshop_audit_for_listo(s.id)
      AND NOT EXISTS (
        SELECT 1
        FROM public.dispatch_logistics_reservations r
        WHERE r.series_id = s.id AND r.released_at IS NULL
      )
  );
$$;

CREATE OR REPLACE FUNCTION public.series_os_has_active_pallet_hold(p_service_order_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.dispatch_logistics_reservations r
    INNER JOIN public.series s ON s.id = r.series_id
    WHERE r.released_at IS NULL
      AND r.reservation_kind = 'PALLET'
      AND s.service_order_id = p_service_order_id
  );
$$;

REVOKE ALL ON FUNCTION public.series_is_equipo_listo_eligible(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.series_is_equipo_listo_eligible(uuid) TO authenticated, service_role;

-- Paridad listado Equipo Listo: excluir OS con reserva tarima activa
CREATE OR REPLACE FUNCTION public.workshop_list_listo_os_page(
  p_cursor timestamptz DEFAULT NULL,
  p_limit integer DEFAULT 50,
  p_cursor_id uuid DEFAULT NULL
)
RETURNS TABLE(service_order_id uuid, sort_ts timestamptz)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT
    s.service_order_id,
    max(s.updated_at) AS sort_ts
  FROM public.series s
  WHERE s.current_status::text = 'in_central_warehouse'
    AND s.service_order_id IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public.erp_audit_logs al
      WHERE al.record_id = s.id::text
        AND al.action IN (
          'INGRESO A TALLER',
          'DIAGNÓSTICO INICIAL COMPLETADO',
          'REPARACIÓN COMPLETADA',
          'REPARACIÓN L3 COMPLETADA',
          'CONTROL DE CALIDAD COMPLETADO',
          'REACONDICIONADO COMPLETADO',
          'TRASLADO MASIVO A TALLER'
        )
    )
    AND NOT public.series_os_has_active_pallet_hold(s.service_order_id)
  GROUP BY s.service_order_id
  HAVING (
    p_cursor IS NULL
    OR max(s.updated_at) < p_cursor
    OR (
      p_cursor_id IS NOT NULL
      AND max(s.updated_at) = p_cursor
      AND s.service_order_id < p_cursor_id
    )
  )
  ORDER BY max(s.updated_at) DESC, s.service_order_id DESC
  LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 50), 500));
$$;

-- -----------------------------------------------------------------------------
-- S1–S4 resolución canónica
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.series_resolve_scan_token(p_token text)
RETURNS TABLE (
  series_id uuid,
  service_order_id uuid,
  match_field text,
  is_ambiguous boolean
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  v_norm text := public.dispatch_pallet_normalize_token(p_token);
  v_cnt integer;
  v_os_cnt integer;
  v_pick uuid;
  v_os uuid;
  v_field text;
BEGIN
  IF length(v_norm) < 3 THEN
    RETURN;
  END IF;

  SELECT count(DISTINCT s.id), count(DISTINCT s.service_order_id)
  INTO v_cnt, v_os_cnt
  FROM public.series s
  WHERE upper(trim(s.serial_number)) = v_norm
     OR upper(trim(coalesce(s.s2, ''))) = v_norm
     OR upper(trim(coalesce(s.s3, ''))) = v_norm
     OR upper(trim(coalesce(s.s4, ''))) = v_norm;

  IF v_cnt = 0 THEN
    RETURN;
  END IF;

  IF v_os_cnt > 1 THEN
    RETURN QUERY SELECT NULL::uuid, NULL::uuid, NULL::text, true;
    RETURN;
  END IF;

  SELECT
    s.id,
    s.service_order_id,
    CASE
      WHEN upper(trim(s.serial_number)) = v_norm THEN 'serial_number'
      WHEN upper(trim(coalesce(s.s2, ''))) = v_norm THEN 's2'
      WHEN upper(trim(coalesce(s.s3, ''))) = v_norm THEN 's3'
      ELSE 's4'
    END
  INTO v_pick, v_os, v_field
  FROM public.series s
  WHERE upper(trim(s.serial_number)) = v_norm
     OR upper(trim(coalesce(s.s2, ''))) = v_norm
     OR upper(trim(coalesce(s.s3, ''))) = v_norm
     OR upper(trim(coalesce(s.s4, ''))) = v_norm
  ORDER BY
    CASE WHEN upper(trim(s.serial_number)) = v_norm THEN 0 ELSE 1 END,
    s.created_at ASC
  LIMIT 1;

  RETURN QUERY SELECT v_pick, v_os, v_field, false;
END;
$$;

REVOKE ALL ON FUNCTION public.series_resolve_scan_token(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.series_resolve_scan_token(text) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- Exclusividad: bloquear legacy current_box_id si hay reserva tarima
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.series_guard_dispatch_logistics_exclusivity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  v_rack text;
BEGIN
  IF NEW.current_box_id IS NOT DISTINCT FROM OLD.current_box_id THEN
    RETURN NEW;
  END IF;

  IF NEW.current_box_id IS NOT NULL THEN
    IF EXISTS (
      SELECT 1 FROM public.dispatch_logistics_reservations r
      WHERE r.series_id = NEW.id
        AND r.released_at IS NULL
        AND r.reservation_kind = 'PALLET'
    ) THEN
      RAISE EXCEPTION 'LOGISTICS_RESERVED_PALLET: Serie reservada en tarima; libere antes de asignar a Outbound.';
    END IF;

    SELECT upper(trim(coalesce(b.rack_location, ''))) INTO v_rack
    FROM public.boxes b WHERE b.id = NEW.current_box_id;

    IF v_rack IN ('OUTBOUND', 'DESPACHO', 'SALIDA') OR v_rack LIKE 'SALIDA%' THEN
      IF EXISTS (
        SELECT 1 FROM public.dispatch_logistics_reservations r
        WHERE r.series_id = NEW.id AND r.released_at IS NULL
      ) THEN
        RAISE EXCEPTION 'LOGISTICS_RESERVED: Reserva logística activa.';
      END IF;
      IF NOT EXISTS (
        SELECT 1 FROM public.dispatch_logistics_reservations r
        WHERE r.series_id = NEW.id AND r.released_at IS NULL
      ) THEN
        INSERT INTO public.dispatch_logistics_reservations (series_id, service_order_id, reservation_kind, reservation_ref_id)
        VALUES (NEW.id, NEW.service_order_id, 'OUTBOUND_BOX', NEW.current_box_id);
      END IF;
    END IF;
  END IF;

  IF OLD.current_box_id IS NOT NULL AND NEW.current_box_id IS NULL THEN
    UPDATE public.dispatch_logistics_reservations
    SET released_at = now(), release_reason = 'series_current_box_cleared'
    WHERE series_id = NEW.id
      AND reservation_kind = 'OUTBOUND_BOX'
      AND reservation_ref_id = OLD.current_box_id
      AND released_at IS NULL;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_series_guard_dispatch_logistics_exclusivity ON public.series;
CREATE TRIGGER trg_series_guard_dispatch_logistics_exclusivity
  BEFORE UPDATE OF current_box_id ON public.series
  FOR EACH ROW
  EXECUTE FUNCTION public.series_guard_dispatch_logistics_exclusivity();

-- Snapshot inmutable post-cierre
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
    THEN
      RAISE EXCEPTION 'SNAPSHOT_IMMUTABLE: No se puede alterar snapshot histórico.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_dispatch_pallet_items_protect_snapshots ON public.dispatch_pallet_items;
CREATE TRIGGER trg_dispatch_pallet_items_protect_snapshots
  BEFORE UPDATE ON public.dispatch_pallet_items
  FOR EACH ROW
  EXECUTE FUNCTION public.dispatch_pallet_items_protect_snapshots();

COMMIT;

NOTIFY pgrst, 'reload schema';