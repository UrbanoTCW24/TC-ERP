-- =============================================================================
-- 316 — INC-CAC-01 (G4): Generador de os_label sin truncamiento (PG 15+)
-- =============================================================================
-- Causa raíz P0:
--   os_label TEXT GENERATED ALWAYS AS ('TC-' || LPAD(os_number::text, 5, '0')) STORED
--   En PostgreSQL, LPAD(..., 5, '0') trunca os_number >= 100000 a 5 dígitos
--   ('100000' -> '10000' -> 'TC-10000'), colisionando con uq_service_orders_os_label.
--
-- Remediación compatible con PostgreSQL 15:
--   1. ALTER COLUMN os_label DROP EXPRESSION IF EXISTS (metadata-only; conserva
--      todos los valores históricos, uq_service_orders_os_label,
--      public.mv_workshop_diagnostico y public.vw_kpi_ledger sin recrearlos).
--   2. Función IMMUTABLE public.format_service_order_label(integer) sin truncamiento:
--      'TC-' || lpad(os_number::text, GREATEST(5, length(os_number::text)), '0')
--   3. Trigger BEFORE INSERT OR UPDATE en public.service_orders (invoker, sin
--      SECURITY DEFINER) que:
--      - Genera os_label automáticamente en INSERT cuando es NULL/vacío.
--      - Rechaza os_label manual que no coincida con el formato canónico de os_number.
--      - Bloquea modificaciones de os_number u os_label en UPDATE.
--   4. CHECK constraint NOT VALID complementario para reforzar nuevas filas sin
--      escanear ni alterar históricos bajo ACCESS EXCLUSIVE.
--
-- Garantías:
--   * No ejecuta setval / ALTER SEQUENCE / nextval.
--   * No renumera ni modifica OS históricas.
--   * No elimina vistas, MVs ni restricciones únicas.
-- =============================================================================

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- 1. Función pura de formateo canónico sin truncamiento
CREATE OR REPLACE FUNCTION public.format_service_order_label(p_os_number integer)
RETURNS text
LANGUAGE sql
IMMUTABLE
STRICT
PARALLEL SAFE
SET search_path = public
AS $$
  SELECT 'TC-' || lpad(
    p_os_number::text,
    GREATEST(5, length(p_os_number::text)),
    '0'
  );
$$;

COMMENT ON FUNCTION public.format_service_order_label(integer) IS
  '316 (INC-CAC-01): Formato canónico de os_label sin truncamiento (>= 5 dígitos, p. ej. TC-00001..TC-99999, TC-100000, TC-1000000).';

-- 2. Retirar expresión GENERATED STORED conservando la columna, datos históricos,
--    índices (uq_service_orders_os_label) y vistas dependientes (mv_workshop_diagnostico, vw_kpi_ledger).
DO $$
DECLARE
  v_attgenerated "char";
BEGIN
  SELECT a.attgenerated
    INTO v_attgenerated
  FROM pg_attribute a
  JOIN pg_class c ON c.oid = a.attrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relname = 'service_orders'
    AND a.attname = 'os_label'
    AND NOT a.attisdropped;

  IF v_attgenerated = 's' THEN
    EXECUTE 'ALTER TABLE public.service_orders ALTER COLUMN os_label DROP EXPRESSION';
  END IF;
END;
$$;

-- 3. Trigger de generación y protección de identidad (INVOKER, sin SECURITY DEFINER)
CREATE OR REPLACE FUNCTION public.trg_service_orders_os_label_integrity()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_expected text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.os_number IS NULL OR NEW.os_number <= 0 THEN
      RAISE EXCEPTION 'OS_NUMBER_INVALID: os_number debe ser un entero positivo.'
        USING ERRCODE = '23514',
              CONSTRAINT = 'service_orders_os_label_canonical_chk';
    END IF;

    v_expected := public.format_service_order_label(NEW.os_number);

    IF NEW.os_label IS NULL OR btrim(NEW.os_label) = '' THEN
      NEW.os_label := v_expected;
    ELSIF NEW.os_label IS DISTINCT FROM v_expected THEN
      RAISE EXCEPTION 'OS_LABEL_MISMATCH: os_label "%" no coincide con el formato canónico "%" para os_number=%.',
        NEW.os_label, v_expected, NEW.os_number
        USING ERRCODE = '23514',
              CONSTRAINT = 'service_orders_os_label_canonical_chk';
    END IF;

    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.os_number IS DISTINCT FROM OLD.os_number THEN
      RAISE EXCEPTION 'OS_NUMBER_IMMUTABLE: no está permitido modificar os_number (% -> %).',
        OLD.os_number, NEW.os_number
        USING ERRCODE = '23514',
              CONSTRAINT = 'service_orders_os_label_canonical_chk';
    END IF;

    IF NEW.os_label IS DISTINCT FROM OLD.os_label THEN
      RAISE EXCEPTION 'OS_LABEL_IMMUTABLE: no está permitido modificar os_label (% -> %).',
        OLD.os_label, NEW.os_label
        USING ERRCODE = '23514',
              CONSTRAINT = 'service_orders_os_label_canonical_chk';
    END IF;

    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_service_orders_os_label_integrity ON public.service_orders;
CREATE TRIGGER trg_service_orders_os_label_integrity
  BEFORE INSERT OR UPDATE ON public.service_orders
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_service_orders_os_label_integrity();

-- 4. CHECK constraint complementario (NOT VALID: aplica a todas las nuevas filas/updates
--    sin bloquear ni fallar por eventuales registros históricos importados previos).
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'service_orders'
      AND c.conname = 'service_orders_os_label_canonical_chk'
  ) THEN
    ALTER TABLE public.service_orders
      ADD CONSTRAINT service_orders_os_label_canonical_chk
      CHECK (
        os_number > 0
        AND os_label = ('TC-' || lpad(os_number::text, GREATEST(5, length(os_number::text)), '0'))
      ) NOT VALID;
  END IF;
END;
$$;

-- Garantizar que el índice único uq_service_orders_os_label permanezca activo
CREATE UNIQUE INDEX IF NOT EXISTS uq_service_orders_os_label
  ON public.service_orders (os_label);

NOTIFY pgrst, 'reload schema';
