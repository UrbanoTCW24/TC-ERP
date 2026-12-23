-- =============================================================================
-- TC-ERP — INC-CAC-01 — G1 Diagnóstico Productivo READ ONLY
-- =============================================================================
-- Uso: Ejecutar en Supabase SQL Editor (producción).
-- Garantías:
--   * Transacción estrictamente READ ONLY (BEGIN TRANSACTION READ ONLY ... ROLLBACK).
--   * Sin nextval, setval, ALTER SEQUENCE, DDL, DML ni RPC operativos.
--   * Sin creación de funciones auxiliares ni exposición de credenciales.
-- =============================================================================

BEGIN TRANSACTION READ ONLY;

-- 1. Versión de PostgreSQL (relevante para soporte DDL en columnas GENERATED)
SELECT '01_pg_version' AS section, version() AS pg_version;

-- 2. Constraints de public.service_orders (PK, UNIQUE, CHECK, FK, EXCLUSION)
SELECT
  '02_pg_constraint' AS section,
  c.conname AS constraint_name,
  c.contype AS constraint_type,
  c.condeferrable,
  c.condeferred,
  pg_get_constraintdef(c.oid) AS constraint_def
FROM pg_constraint c
JOIN pg_class t ON t.oid = c.conrelid
JOIN pg_namespace n ON n.oid = t.relnamespace
WHERE n.nspname = 'public'
  AND t.relname = 'service_orders'
ORDER BY c.contype, c.conname;

-- 3. Índices (incluye índices únicos, parciales y sus predicados)
SELECT
  '03_pg_index_defs' AS section,
  i.relname AS index_name,
  ix.indisunique AS is_unique,
  ix.indisprimary AS is_primary,
  ix.indisvalid AS is_valid,
  ix.indisready AS is_ready,
  pg_get_expr(ix.indpred, ix.indrelid) AS partial_predicate,
  pg_get_indexdef(ix.indexrelid) AS index_def
FROM pg_index ix
JOIN pg_class t ON t.oid = ix.indrelid
JOIN pg_class i ON i.oid = ix.indexrelid
JOIN pg_namespace n ON n.oid = t.relnamespace
WHERE n.nspname = 'public'
  AND t.relname = 'service_orders'
ORDER BY ix.indisunique DESC, i.relname;

-- 4. Triggers en public.service_orders
SELECT
  '04_triggers' AS section,
  tg.tgname AS trigger_name,
  tg.tgenabled AS enabled_mode,
  pg_get_triggerdef(tg.oid) AS trigger_def
FROM pg_trigger tg
JOIN pg_class t ON t.oid = tg.tgrelid
JOIN pg_namespace n ON n.oid = t.relnamespace
WHERE n.nspname = 'public'
  AND t.relname = 'service_orders'
  AND NOT tg.tgisinternal
ORDER BY tg.tgname;

-- 5. Columnas, defaults y expresiones GENERATED (os_number, os_label, etc.)
SELECT
  '05_columns_defaults_generated' AS section,
  a.attnum,
  a.attname AS column_name,
  pg_catalog.format_type(a.atttypid, a.atttypmod) AS data_type,
  a.attnotnull AS not_null,
  a.attgenerated AS generated_kind,
  pg_get_expr(ad.adbin, ad.adrelid) AS default_or_generated_expr
FROM pg_attribute a
JOIN pg_class t ON t.oid = a.attrelid
JOIN pg_namespace n ON n.oid = t.relnamespace
LEFT JOIN pg_attrdef ad ON ad.adrelid = a.attrelid AND ad.adnum = a.attnum
WHERE n.nspname = 'public'
  AND t.relname = 'service_orders'
  AND a.attnum > 0
  AND NOT a.attisdropped
ORDER BY a.attnum;

-- 6. Secuencias asociadas a service_orders / os_number y último valor visible (sin nextval)
SELECT
  '06_sequences' AS section,
  s.schemaname,
  s.sequencename,
  s.data_type,
  s.start_value,
  s.min_value,
  s.max_value,
  s.increment_by,
  s.cycle,
  s.cache_size,
  s.last_value,
  pg_get_serial_sequence('public.service_orders', 'os_number') AS serial_seq_for_os_number
FROM pg_sequences s
WHERE s.schemaname = 'public'
  AND (
    s.sequencename ILIKE '%service_order%'
    OR s.sequencename ILIKE '%os_number%'
    OR s.sequencename ILIKE '%os_label%'
  )
ORDER BY s.sequencename;

-- 7. Dependencias de secuencias de service_orders
SELECT
  '07_sequence_dependencies' AS section,
  seq_ns.nspname || '.' || seq.relname AS sequence_fqn,
  tbl_ns.nspname || '.' || tbl.relname AS owner_table,
  att.attname AS owner_column,
  d.deptype
FROM pg_depend d
JOIN pg_class seq ON seq.oid = d.objid AND seq.relkind = 'S'
JOIN pg_namespace seq_ns ON seq_ns.oid = seq.relnamespace
JOIN pg_class tbl ON tbl.oid = d.refobjid
JOIN pg_namespace tbl_ns ON tbl_ns.oid = tbl.relnamespace
LEFT JOIN pg_attribute att ON att.attrelid = d.refobjid AND att.attnum = d.refobjsubid
WHERE tbl_ns.nspname = 'public'
  AND tbl.relname = 'service_orders'
ORDER BY sequence_fqn;

-- 8. Valores máximos registrados de os_number y os_label + verificación borde 99999 / 10000
SELECT
  '08_max_os_values' AS section,
  count(*) AS total_service_orders,
  min(os_number) AS min_os_number,
  max(os_number) AS max_os_number,
  max(created_at) AS max_created_at,
  count(*) FILTER (WHERE os_number >= 100000) AS count_os_number_ge_100000,
  count(*) FILTER (WHERE os_label = 'TC-99999') AS count_tc_99999,
  count(*) FILTER (WHERE os_label = 'TC-10000') AS count_tc_10000,
  count(*) FILTER (WHERE os_label = 'TC-100000') AS count_tc_100000
FROM public.service_orders;

-- 9. Últimas 10 OS creadas y filas existentes en el rango colisionado TC-10000..TC-10005
SELECT
  '09_latest_os' AS section,
  id,
  os_number,
  os_label,
  main_serial,
  status,
  closed_at,
  created_at
FROM public.service_orders
ORDER BY created_at DESC
LIMIT 10;

SELECT
  '09b_tc_10000_collision_targets' AS section,
  id,
  os_number,
  os_label,
  main_serial,
  status,
  created_at
FROM public.service_orders
WHERE os_label IN ('TC-10000', 'TC-10001', 'TC-10002', 'TC-10003', 'TC-10004', 'TC-10005')
ORDER BY os_label;

-- 10. Distribución de estados en service_orders vs service_order_status_is_closed()
SELECT
  '10_status_vs_closed_fn' AS section,
  so.status,
  public.service_order_status_is_closed(so.status) AS is_closed_fn,
  count(*) AS total_rows,
  count(*) FILTER (WHERE so.closed_at IS NULL) AS closed_at_null_rows,
  count(*) FILTER (WHERE so.closed_at IS NOT NULL) AS closed_at_not_null_rows
FROM public.service_orders so
GROUP BY so.status, public.service_order_status_is_closed(so.status)
ORDER BY total_rows DESC, so.status;

-- 11. Funciones efectivas de clasificación, normalización y estados cerrados
SELECT
  '11_function_defs' AS section,
  p.proname AS function_name,
  pg_get_function_identity_arguments(p.oid) AS identity_args,
  p.prosecdef AS security_definer,
  p.proconfig AS config,
  md5(pg_get_functiondef(p.oid)) AS def_md5,
  pg_get_functiondef(p.oid) AS function_def
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
    'classify_equipment_batch_tx',
    'classify_equipment_batch_tx_validated_write',
    'classify_equipment_batch_tx_emit_cac_events',
    'normalize_serial',
    'normalize_equipment_serial',
    'is_valid_equipment_serial',
    'service_order_status_is_closed',
    'series_status_is_terminal',
    'series_active_service_order'
  )
ORDER BY p.proname, identity_args;

-- 12. Vistas y vistas materializadas dependientes de public.service_orders (especialmente os_label / os_number)
SELECT DISTINCT
  '12_dependent_views' AS section,
  dep_ns.nspname || '.' || dep_cls.relname AS dependent_object,
  CASE dep_cls.relkind
    WHEN 'v' THEN 'VIEW'
    WHEN 'm' THEN 'MATERIALIZED VIEW'
    ELSE dep_cls.relkind::text
  END AS object_kind,
  att.attname AS referenced_column
FROM pg_depend d
JOIN pg_rewrite rw ON rw.oid = d.objid
JOIN pg_class dep_cls ON dep_cls.oid = rw.ev_class
JOIN pg_namespace dep_ns ON dep_ns.oid = dep_cls.relnamespace
JOIN pg_class ref_cls ON ref_cls.oid = d.refobjid
JOIN pg_namespace ref_ns ON ref_ns.oid = ref_cls.relnamespace
LEFT JOIN pg_attribute att ON att.attrelid = d.refobjid AND att.attnum = d.refobjsubid
WHERE ref_ns.nspname = 'public'
  AND ref_cls.relname = 'service_orders'
  AND dep_cls.oid <> ref_cls.oid
ORDER BY dependent_object, referenced_column;

-- 13. Identidad e historial de las dos series afectadas (ZTEATV45503069491 y 48575443AC394CA8)
WITH targets AS (
  SELECT unnest(ARRAY['ZTEATV45503069491', '48575443AC394CA8']) AS sn
),
matched_os AS (
  SELECT DISTINCT so.id
  FROM public.service_orders so
  JOIN targets t ON public.normalize_equipment_serial(so.main_serial) = t.sn
  UNION
  SELECT DISTINCT s.service_order_id
  FROM public.series s
  JOIN targets t ON public.normalize_equipment_serial(s.serial_number) = t.sn
  WHERE s.service_order_id IS NOT NULL
)
SELECT
  '13a_target_service_orders' AS section,
  so.id,
  so.os_number,
  so.os_label,
  so.main_serial,
  so.status,
  public.service_order_status_is_closed(so.status) AS is_closed_fn,
  so.closed_at,
  so.reentry_count,
  so.reception_id,
  so.reception_guide_id,
  so.sap_transfer_id,
  to_jsonb(so)->>'series_id' AS series_id,
  so.created_at
FROM public.service_orders so
JOIN matched_os m ON m.id = so.id
ORDER BY so.main_serial, so.created_at;

WITH targets AS (
  SELECT unnest(ARRAY['ZTEATV45503069491', '48575443AC394CA8']) AS sn
),
matched_os AS (
  SELECT DISTINCT so.id
  FROM public.service_orders so
  JOIN targets t ON public.normalize_equipment_serial(so.main_serial) = t.sn
  UNION
  SELECT DISTINCT s.service_order_id
  FROM public.series s
  JOIN targets t ON public.normalize_equipment_serial(s.serial_number) = t.sn
  WHERE s.service_order_id IS NOT NULL
)
SELECT
  '13b_target_series_s1_s4' AS section,
  s.id,
  s.serial_number,
  s.service_order_id,
  s.current_status,
  to_jsonb(s)->>'reception_id' AS reception_id,
  s.created_at
FROM public.series s
WHERE s.service_order_id IN (SELECT id FROM matched_os)
   OR public.normalize_equipment_serial(s.serial_number) IN (SELECT sn FROM targets)
ORDER BY s.service_order_id, s.serial_number;

WITH targets AS (
  SELECT unnest(ARRAY['ZTEATV45503069491', '48575443AC394CA8']) AS sn
),
matched_os AS (
  SELECT DISTINCT so.id, so.reception_id, so.reception_guide_id, so.sap_transfer_id
  FROM public.service_orders so
  JOIN targets t ON public.normalize_equipment_serial(so.main_serial) = t.sn
  UNION
  SELECT DISTINCT so.id, so.reception_id, so.reception_guide_id, so.sap_transfer_id
  FROM public.series s
  JOIN public.service_orders so ON so.id = s.service_order_id
  JOIN targets t ON public.normalize_equipment_serial(s.serial_number) = t.sn
)
SELECT
  '13c_target_receptions_guides_sap' AS section,
  m.id AS service_order_id,
  r.id AS reception_id,
  to_jsonb(r)->>'status' AS reception_status,
  r.created_at AS reception_created_at,
  rg.id AS reception_guide_id,
  to_jsonb(rg)->>'guide_number' AS guide_number,
  to_jsonb(rg)->>'status' AS guide_status,
  st.id AS sap_transfer_id,
  to_jsonb(st)->>'sap_document_number' AS sap_document_number,
  coalesce(to_jsonb(st)->>'status', to_jsonb(st)->>'document_status') AS sap_status
FROM matched_os m
LEFT JOIN public.receptions r ON r.id = m.reception_id
LEFT JOIN public.reception_guides rg ON rg.id = m.reception_guide_id
LEFT JOIN public.sap_transfer_documents st ON st.id = m.sap_transfer_id
ORDER BY r.created_at;

-- 14. Historial de migraciones aplicadas (>= 270)
SELECT
  '14_schema_migrations' AS section,
  version,
  name
FROM supabase_migrations.schema_migrations
WHERE version >= '270'
ORDER BY version;

ROLLBACK;
