-- =============================================================================
-- CUTOVER MÍNIMO (REVISIÓN) — workshop_operate_batch_tx (289)
-- Incidente: 2a29ed04-7a56-44bf-890a-1dc97608f7b1
-- Proyecto: gpvocfptmsskgfpacadl
--
-- IMPORTANTE — Supabase SQL Editor / Dashboard:
--   No soporta comandos psql (\echo, \i, etc.). Este archivo es 100% SQL.
--
-- Objetivo: exponer RPC `workshop_operate_batch_tx` (firma app `src/`) sin
-- eliminar la legada `workshop_operate_series_batch_tx` (279).
-- Fuera de alcance: migración 297 (lab gate TC-LAB).
-- Co-requisito prediag QC: 306 ya en prod (20261203185333).
--
-- APPLY real: pegar y ejecutar en una segunda pestaña el archivo COMPLETO
--   supabase/migrations/289_workshop_operate_batch_tx.sql
-- Luego ejecutar solo la sección "FASE C" de este archivo.
--
-- Artefacto canónico MD5: 56ad0c40618b9509f089a8d1f1a4d813
-- =============================================================================

-- ---------------------------------------------------------------------------
-- FASE A — PRE-CHECK (ejecutar en prod; debe pasar antes de APPLY)
-- ---------------------------------------------------------------------------

-- === A1: proyecto y rol ===
SELECT current_database() AS db, current_user AS role;

-- === A2: función nueva AUSENTE (esperado hoy) ===
-- Esperado antes del cutover: workshop_operate_batch_tx_count = 0
SELECT count(*)::int AS workshop_operate_batch_tx_count
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.proname = 'workshop_operate_batch_tx';

-- === A3: RPC legada PRESENTE (conservar) ===
SELECT p.proname,
       pg_get_function_identity_arguments(p.oid) AS identity_args,
       array_agg(DISTINCT rp.grantee::text ORDER BY rp.grantee::text) AS execute_grantees
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
LEFT JOIN information_schema.routine_privileges rp
  ON rp.specific_schema = n.nspname AND rp.routine_name = p.proname
WHERE n.nspname = 'public' AND p.proname = 'workshop_operate_series_batch_tx'
GROUP BY p.proname, p.oid;

-- === A4: dependencias 289 ===
-- Mínimo requerido: fila app_assert_any_role
SELECT proname
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND proname IN (
    'app_assert_any_role',
    'normalize_equipment_serial',
    'workshop_claim_idempotency'
  )
ORDER BY 1;

-- === A5: cat_diagnostics.allowed_outcomes (G1) ===
SELECT EXISTS (
  SELECT 1 FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'cat_diagnostics'
    AND column_name = 'allowed_outcomes'
) AS has_allowed_outcomes;

-- === A6: migraciones relacionadas ===
SELECT version, name
FROM supabase_migrations.schema_migrations
WHERE name ILIKE '%workshop_operate%'
   OR name ILIKE '%306_qc%'
ORDER BY version;

-- === A7: firma que espera la app (PostgREST) ===
SELECT 'workshop_operate_batch_tx(uuid[], text, text, text, text[], uuid, text, uuid)' AS expected_identity;

-- ---------------------------------------------------------------------------
-- FASE B — APPLY (no está en este archivo)
-- ---------------------------------------------------------------------------
-- 1) Abrir supabase/migrations/289_workshop_operate_batch_tx.sql
-- 2) Copiar TODO su contenido y ejecutarlo en el SQL Editor (una sola ejecución)
-- 3) NO ejecutar 297. NO DROP workshop_operate_series_batch_tx.
-- 4) Continuar con FASE C abajo.

-- ---------------------------------------------------------------------------
-- FASE C — POST-CHECK (después de ejecutar 289)
-- ---------------------------------------------------------------------------

-- === C1: función nueva ===
SELECT p.proname,
       pg_get_function_identity_arguments(p.oid) AS identity_args,
       md5(pg_get_functiondef(p.oid)) AS def_md5
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.proname = 'workshop_operate_batch_tx';

-- === C2: tabla idempotencia ===
SELECT to_regclass('public.workshop_operate_idempotency') IS NOT NULL AS has_idempotency;

-- === C3: ACL (JWT usuario) ===
-- Esperado: authenticated EXECUTE; sin anon; sin service_role
SELECT grantee::text, privilege_type
FROM information_schema.routine_privileges
WHERE routine_schema = 'public' AND routine_name = 'workshop_operate_batch_tx'
ORDER BY grantee, privilege_type;

-- === C4: legada intacta ===
-- Esperado: legacy_count = 1
SELECT count(*)::int AS legacy_count
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.proname = 'workshop_operate_series_batch_tx';

-- === C5: PostgREST schema reload ===
NOTIFY pgrst, 'reload schema';

-- === C6: validación funcional (fuera de SQL) ===
-- Probar en app: Guardar operación taller / QC → Listo.
-- Correlaciones previas: 2a29ed04, be1c1c83, 08d76356.

-- ---------------------------------------------------------------------------
-- ROLLBACK PLAN (solo si se revierte el cutover)
-- ---------------------------------------------------------------------------
-- DROP FUNCTION IF EXISTS public.workshop_operate_batch_tx(
--   uuid[], text, text, text, text[], uuid, text, uuid
-- );
-- DROP TABLE IF EXISTS public.workshop_operate_idempotency;
-- NOTIFY pgrst, 'reload schema';