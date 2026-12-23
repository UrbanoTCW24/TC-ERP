-- 337: sap_import_staging (290) no tiene columna id; 333 referenciaba stg.id en ORDER BY.
CREATE OR REPLACE FUNCTION public.sap_g985_publish_inventory_snapshot(p_job_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
BEGIN
  IF p_job_id IS NULL THEN
    RAISE EXCEPTION 'JOB_ID_REQUIRED';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.sap_import_staging s WHERE s.job_id = p_job_id) THEN
    RETURN;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.sap_import_staging stg
    WHERE stg.job_id = p_job_id
      AND stg.serial_normalized IS NOT NULL
      AND stg.serial_normalized <> ''
    GROUP BY stg.serial_normalized
    HAVING count(DISTINCT (coalesce(stg.material, ''), coalesce(stg.valuation, ''))) > 1
  ) THEN
    RAISE EXCEPTION 'SAP_SNAPSHOT_DUPLICATE_CONFLICT: Serie repetida con material o valoración distinta en el mismo job.';
  END IF;

  TRUNCATE TABLE public.sap_g985_serial_inventory;

  INSERT INTO public.sap_g985_serial_inventory (
    serial_normalized, material, valuation, snapshot_job_id, snapshotted_at
  )
  SELECT DISTINCT ON (stg.serial_normalized)
    stg.serial_normalized,
    stg.material,
    stg.valuation,
    p_job_id,
    now()
  FROM public.sap_import_staging stg
  WHERE stg.job_id = p_job_id
    AND stg.serial_normalized IS NOT NULL
    AND stg.serial_normalized <> ''
  ORDER BY stg.serial_normalized;

  ANALYZE public.sap_g985_serial_inventory;
END;
$$;