-- 338 / MVP-HARDENING-002: endurecer bucket sap-imports (sin UPDATE/DELETE por authenticated).
-- La subida firmada usa INSERT; upsert arbitrario no debe ser posible vía policy UPDATE.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'storage') THEN
    EXECUTE 'DROP POLICY IF EXISTS sap_imports_user_update ON storage.objects';
    EXECUTE 'DROP POLICY IF EXISTS sap_imports_user_delete ON storage.objects';
  END IF;
END $$;