-- =============================================================================
-- 356 — CAC: toda OS que pasa a DESPACHADO guarda closed_at y cierra sus ciclos
-- =============================================================================
-- Causa: el cierre de ciclos dependía solo del trigger de series (275, creado el
--   2026-10-20). Tarima (342) y devoluciones (returns.ts) marcan DESPACHADO sin
--   closed_at; y una serie 'returned' ya es terminal, así que 275 no se dispara
--   cuando pasa a 'dispatched'.
-- Solución: un único punto común, el cambio de estado de la OS. No se redefinen las
--   RPC de despacho. 275 y uniq_service_order_serial_cycles_open_serial se conservan.
-- No corrige datos históricos: ver supabase/scripts/cac_regularize_open_cycles/.
-- La salida parcial (186) no cambiaba el estado de la OS: se corrige en 357.
-- Rollback:
--   DROP TRIGGER trg_os_dispatch_set_closed_at ON public.service_orders;
--   DROP TRIGGER trg_os_dispatch_close_cycles ON public.service_orders;
--   DROP FUNCTION public.trg_os_dispatch_set_closed_at();
--   DROP FUNCTION public.trg_os_dispatch_close_cycles();
-- =============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.trg_os_dispatch_set_closed_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.closed_at := coalesce(NEW.closed_at, now());
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_os_dispatch_close_cycles()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- No cerrar el ciclo de una serie que siga activa en esta misma OS.
  UPDATE public.service_order_serial_cycles c
  SET unlinked_at = now()
  WHERE c.service_order_id = NEW.id
    AND c.unlinked_at IS NULL
    AND NOT EXISTS (
      SELECT 1
      FROM public.series s
      WHERE s.service_order_id = NEW.id
        AND upper(trim(s.serial_number)) = upper(trim(c.serial_number))
        AND NOT public.series_status_is_terminal(s.current_status::text)
    );
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.trg_os_dispatch_set_closed_at() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.trg_os_dispatch_close_cycles() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_os_dispatch_set_closed_at ON public.service_orders;
CREATE TRIGGER trg_os_dispatch_set_closed_at
  BEFORE UPDATE OF status ON public.service_orders
  FOR EACH ROW
  WHEN (upper(trim(NEW.status)) = 'DESPACHADO'
        AND upper(trim(coalesce(OLD.status, ''))) <> 'DESPACHADO')
  EXECUTE FUNCTION public.trg_os_dispatch_set_closed_at();

DROP TRIGGER IF EXISTS trg_os_dispatch_close_cycles ON public.service_orders;
CREATE TRIGGER trg_os_dispatch_close_cycles
  AFTER UPDATE OF status ON public.service_orders
  FOR EACH ROW
  WHEN (upper(trim(NEW.status)) = 'DESPACHADO'
        AND upper(trim(coalesce(OLD.status, ''))) <> 'DESPACHADO')
  EXECUTE FUNCTION public.trg_os_dispatch_close_cycles();

COMMIT;
