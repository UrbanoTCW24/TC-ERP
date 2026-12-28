-- =============================================================================
-- P0-02 — KPI: PK compuesta kpi_event_ledger (recupera 256)
-- =============================================================================
-- Síntoma: PostgreSQL 42P10 — ON CONFLICT (audit_id, proceso, metrica, dimension_key)
-- con PK solo sobre audit_id.
-- Idempotente: si la PK ya es compuesta (4 cols), no-op.
-- Rollback: docs/incidents/PRODUCTION-HOTFIX-2026-12.md
-- =============================================================================

DO $$
DECLARE
  v_pk_cols smallint;
  v_dup_groups bigint;
BEGIN
  SELECT count(*)::smallint
  INTO v_pk_cols
  FROM pg_constraint c
  JOIN pg_class t ON t.oid = c.conrelid
  JOIN pg_namespace n ON n.oid = t.relnamespace
  JOIN unnest(c.conkey) AS u(attnum) ON true
  WHERE n.nspname = 'public'
    AND t.relname = 'kpi_event_ledger'
    AND c.contype = 'p'
    AND c.conname = 'kpi_event_ledger_pkey';

  IF coalesce(v_pk_cols, 0) = 4 THEN
    RAISE NOTICE 'P0-02: kpi_event_ledger_pkey ya es compuesta; skip.';
  ELSIF coalesce(v_pk_cols, 0) = 1 THEN
    SELECT count(*) INTO v_dup_groups
    FROM (
      SELECT audit_id, proceso, metrica, dimension_key
      FROM public.kpi_event_ledger
      GROUP BY 1, 2, 3, 4
      HAVING count(*) > 1
    ) d;

    IF v_dup_groups > 0 THEN
      RAISE EXCEPTION
        'P0-02: % grupos duplicados en kpi_event_ledger; reconciliar antes de PK compuesta',
        v_dup_groups;
    END IF;

    ALTER TABLE public.kpi_event_ledger
      DROP CONSTRAINT kpi_event_ledger_pkey;

    ALTER TABLE public.kpi_event_ledger
      ADD CONSTRAINT kpi_event_ledger_pkey
      PRIMARY KEY (audit_id, proceso, metrica, dimension_key);
  ELSIF coalesce(v_pk_cols, 0) = 0 THEN
    RAISE EXCEPTION 'P0-02: kpi_event_ledger sin PK esperada';
  ELSE
    RAISE EXCEPTION 'P0-02: kpi_event_ledger_pkey inesperada (% columnas)', v_pk_cols;
  END IF;
END $$;

COMMENT ON CONSTRAINT kpi_event_ledger_pkey ON public.kpi_event_ledger IS
  '350 P0-02: un audit_id puede emitir N métricas; upsert audit_id,proceso,metrica,dimension_key.';

NOTIFY pgrst, 'reload schema';