-- =============================================================================
-- 292: Corregir 120 equipos ZTE / ZXV10 / IPTV ingresados erróneamente como
--      EMTA 3.0 / ARRIS / TG2482AP2-85 (operación: "TG2485").
-- Lista SN: supabase/data/zte_iptv_120_series_sn.txt (120 filas, columna SN).
-- Actualiza: series (SN + MAC/hermanas), service_orders, cac_tray_units,
--            px_reception_equipment, boxes y px_reception_lots.
-- Ejecutar TODO el archivo en SQL Editor (Supabase) y luego Ctrl+F5 en Consulta/Bodega.
-- =============================================================================

DO $$
DECLARE
  v_brand_id uuid;
  v_tech_id uuid;
  v_model_id uuid;
  v_model_name text;
  v_os_count integer := 0;
  v_series_count integer := 0;
  v_tray_count integer := 0;
  v_px_eq_count integer := 0;
  v_boxes_count integer := 0;
  v_px_lots_count integer := 0;
BEGIN
  -- 1. Resolver Marca ZTE
  SELECT b.id INTO v_brand_id
  FROM public.brands b
  WHERE upper(regexp_replace(coalesce(b.name, ''), '[^A-Za-z0-9]+', '', 'g')) = 'ZTE'
  ORDER BY b.id
  LIMIT 1;

  IF v_brand_id IS NULL THEN
    RAISE NOTICE '292: marca ZTE ausente; omitiendo backfill (entorno sin dataset prod).';
    RETURN;
  END IF;

  -- 2. Resolver Tecnología IPTV
  SELECT t.id INTO v_tech_id
  FROM public.technologies t
  WHERE upper(regexp_replace(coalesce(t.name, ''), '[^A-Za-z0-9]+', '', 'g')) = 'IPTV'
     OR upper(btrim(coalesce(t.name, ''))) LIKE 'IPTV%'
  ORDER BY
    CASE WHEN upper(btrim(coalesce(t.name, ''))) = 'IPTV' THEN 0 ELSE 1 END,
    t.id
  LIMIT 1;

  IF v_tech_id IS NULL THEN
    RAISE NOTICE '292: tecnología IPTV ausente; omitiendo backfill.';
    RETURN;
  END IF;

  -- 3. Resolver Modelo ZXV10 (bajo ZTE + IPTV, o fallback ZTE + ZXV10*)
  SELECT m.id, m.name
  INTO v_model_id, v_model_name
  FROM public.models m
  WHERE m.brand_id = v_brand_id
    AND (
      upper(btrim(coalesce(m.name, ''))) = 'ZXV10'
      OR upper(regexp_replace(coalesce(m.name, ''), '[^A-Za-z0-9]+', '', 'g')) IN ('ZXV10', 'ZTEZXV10')
      OR upper(btrim(coalesce(m.name, ''))) IN ('ZXV10 B866V', 'ZXV10 B866V2-H')
      OR upper(btrim(coalesce(m.name, ''))) LIKE 'ZXV10%'
    )
  ORDER BY
    CASE WHEN m.technology_id IS NOT DISTINCT FROM v_tech_id THEN 0 ELSE 1 END,
    CASE
      WHEN upper(btrim(coalesce(m.name, ''))) = 'ZXV10' THEN 0
      WHEN upper(btrim(coalesce(m.name, ''))) = 'ZXV10 B866V' THEN 1
      WHEN upper(btrim(coalesce(m.name, ''))) = 'ZXV10 B866V2-H' THEN 2
      ELSE 3
    END,
    length(btrim(coalesce(m.name, ''))),
    m.id
  LIMIT 1;

  IF v_model_id IS NULL THEN
    INSERT INTO public.models (
      brand_id, technology_id, code, name, series_count, digits_per_series
    ) VALUES (
      v_brand_id,
      v_tech_id,
      'ZXV10',
      'ZXV10',
      2,
      ARRAY[17, 17]
    )
    RETURNING id, name INTO v_model_id, v_model_name;
    RAISE NOTICE 'Modelo ZXV10 creado en catálogo con id=%', v_model_id;
  ELSE
    -- Asegurar que el modelo tenga asignada la tecnología IPTV
    UPDATE public.models
    SET technology_id = v_tech_id
    WHERE id = v_model_id
      AND technology_id IS DISTINCT FROM v_tech_id;
  END IF;

  -- 4. Cargar las 120 series (SN + MAC) a corregir
  CREATE TEMP TABLE tmp_zte_fix_input (
    sn text NOT NULL,
    mac_raw text NOT NULL,
    mac_colon text NOT NULL,
    mac_clean text NOT NULL
  ) ON COMMIT DROP;

  INSERT INTO tmp_zte_fix_input (sn, mac_raw, mac_colon, mac_clean)
  SELECT
    upper(btrim(v.sn)),
    upper(btrim(v.mac)),
    upper(replace(btrim(v.mac), 'Ñ', ':')),
    upper(regexp_replace(replace(btrim(v.mac), 'Ñ', ''), '[^A-Za-z0-9]+', '', 'g'))
  FROM (
    VALUES
      ('ZTEATV41204253786', 'D8Ñ0AÑE6Ñ5FÑE1Ñ87'),
      ('ZTEATV41202017715', '18Ñ5EÑ0BÑ01Ñ82Ñ1D'),
      ('ZTEATV41202005175', '18Ñ5EÑ0BÑ01Ñ51Ñ21'),
      ('ZTEATV41202250108', 'C0Ñ92Ñ96ÑAFÑ36ÑEF'),
      ('ZTEATV41204278048', 'D8Ñ0AÑE6Ñ5FÑECÑ51'),
      ('ZTEATV41204293140', 'D8Ñ0AÑE6Ñ60Ñ27Ñ45'),
      ('ZTEATV41203033808', '18Ñ5EÑ0BÑ40Ñ9EÑ07'),
      ('ZTEATV41201730408', '6CÑB8Ñ81ÑDDÑFBÑ04'),
      ('ZTEATV41203330932', '18Ñ5EÑ0BÑ62ÑFCÑ5C'),
      ('ZTEATV41201729160', '6CÑB8Ñ81ÑDDÑF6Ñ24'),
      ('ZTEATV41202003802', '18Ñ5EÑ0BÑ01Ñ4BÑC4'),
      ('ZTEATV41203384623', '18Ñ5EÑ0BÑ66ÑD5Ñ30'),
      ('ZTEATV41203614536', '18Ñ5EÑ0BÑ90Ñ59Ñ2E'),
      ('ZTEATV41204308133', 'D8Ñ0AÑE6Ñ61Ñ54Ñ28'),
      ('ZTEATV41203614366', '18Ñ5EÑ0BÑ90Ñ58Ñ84'),
      ('ZTEATV41200696498', '6CÑB8Ñ81Ñ50Ñ1AÑ6B'),
      ('ZTEATV41204051295', 'D8Ñ0AÑE6Ñ36ÑC1ÑA2'),
      ('ZTEATV41203034767', '18Ñ5EÑ0BÑ40ÑA1ÑC6'),
      ('ZTEATV41203859078', '18Ñ5EÑ0BÑC4Ñ24Ñ8C'),
      ('ZTEATV41203996730', 'D8Ñ0AÑE6Ñ30Ñ49Ñ31'),
      ('ZTEATV41202054266', 'C0Ñ92Ñ96ÑABÑA7Ñ5D'),
      ('ZTEATV41204028242', 'D8Ñ0AÑE6Ñ34Ñ41ÑE4'),
      ('ZTEATV41203868012', '18Ñ5EÑ0BÑC4Ñ47Ñ72'),
      ('ZTEATV41202638193', 'C0Ñ92Ñ96ÑEEÑ30Ñ58'),
      ('ZTEATV41203859051', '18Ñ5EÑ0BÑC4Ñ24Ñ71'),
      ('ZTEATV41203878716', '18Ñ5EÑ0BÑC4Ñ71Ñ42'),
      ('ZTEATV41202013087', '18Ñ5EÑ0BÑ01Ñ70Ñ09'),
      ('ZTEATV41202245801', 'C0Ñ92Ñ96ÑAFÑ26Ñ1C'),
      ('ZTEATV41202079266', 'C0Ñ92Ñ96ÑACÑ1CÑA9'),
      ('ZTEATV41203310098', '18Ñ5EÑ0BÑ62ÑAAÑFA'),
      ('ZTEATV41200568285', '6CÑB8Ñ81Ñ49Ñ39Ñ88'),
      ('ZTEATV41203859035', '18Ñ5EÑ0BÑC4Ñ24Ñ61'),
      ('ZTEATV41202051815', 'C0Ñ92Ñ96ÑABÑ9DÑCA'),
      ('ZTEATV41203333942', '18Ñ5EÑ0BÑ63Ñ08Ñ1E'),
      ('ZTEATV41204000281', 'D8Ñ0AÑE6Ñ30Ñ57Ñ10'),
      ('ZTEATV41203606403', '18Ñ5EÑ0BÑ90Ñ39Ñ69'),
      ('ZTEATV41201418830', '6CÑB8Ñ81ÑBDÑ73Ñ01'),
      ('ZTEATV41202638086', 'C0Ñ92Ñ96ÑEEÑ2FÑED'),
      ('ZTEATV41203881086', '18Ñ5EÑ0BÑC4Ñ7AÑ84'),
      ('ZTEATV41204304393', 'D8Ñ0AÑE6Ñ61Ñ45Ñ8C'),
      ('ZTEATV41204012428', 'D8Ñ0AÑE6Ñ34Ñ04Ñ1E'),
      ('ZTEATV41202652298', 'C0Ñ92Ñ96ÑEEÑ67Ñ71'),
      ('ZTEATV41202615000', 'C0Ñ92Ñ96ÑEDÑD5ÑBF'),
      ('ZTEATV41204306586', 'D8Ñ0AÑE6Ñ61Ñ4EÑ1D'),
      ('ZTEATV41202003447', '18Ñ5EÑ0BÑ01Ñ4AÑ61'),
      ('ZTEATV41200698427', '6CÑB8Ñ81Ñ50Ñ21ÑF4'),
      ('ZTEATV41202238550', 'C0Ñ92Ñ96ÑAFÑ09ÑC9'),
      ('ZTEATV41202066498', 'C0Ñ92Ñ96ÑABÑEAÑC9'),
      ('ZTEATV41202005144', '18Ñ5EÑ0BÑ01Ñ51Ñ02'),
      ('ZTEATV41203617676', '18Ñ5EÑ0BÑ90Ñ65Ñ72'),
      ('ZTEATV41202239862', 'C0Ñ92Ñ96ÑAFÑ0EÑE9'),
      ('ZTEATV41201998368', '6CÑB8Ñ81ÑBEÑ07ÑCC'),
      ('ZTEATV41201092693', '6CÑB8Ñ81Ñ87ÑEFÑ89'),
      ('ZTEATV41203331673', '18Ñ5EÑ0BÑ62ÑFFÑ41'),
      ('ZTEATV41201991226', '6CÑB8Ñ81ÑBDÑEBÑE6'),
      ('ZTEATV41204047947', 'D8Ñ0AÑE6Ñ36ÑB4Ñ8E'),
      ('ZTEATV41203857978', '18Ñ5EÑ0BÑC4Ñ20Ñ40'),
      ('ZTEATV41204284016', 'D8Ñ0AÑE6Ñ60Ñ03ÑA1'),
      ('ZTEATV41204039233', 'D8Ñ0AÑE6Ñ36Ñ92Ñ84'),
      ('ZTEATV41201999734', '18Ñ5EÑ0BÑ01Ñ3BÑE0'),
      ('ZTEATV41202010735', '18Ñ5EÑ0BÑ01Ñ66ÑD9'),
      ('ZTEATV41204029267', 'D8Ñ0AÑE6Ñ34Ñ45ÑE5'),
      ('ZTEATV41203385432', '18Ñ5EÑ0BÑ66ÑD8Ñ59'),
      ('ZTEATV41203866246', '18Ñ5EÑ0BÑC4Ñ40Ñ8C'),
      ('ZTEATV41204032962', 'D8Ñ0AÑE6Ñ36Ñ7AÑ05'),
      ('ZTEATV41202005140', '18Ñ5EÑ0BÑ01Ñ50ÑFE'),
      ('ZTEATV41203503488', '18Ñ5EÑ0BÑ6AÑ95Ñ67'),
      ('ZTEATV41202537632', 'C0Ñ92Ñ96ÑEDÑ45ÑAF'),
      ('ZTEATV41204244150', 'D8Ñ0AÑE6Ñ5FÑBBÑE3'),
      ('ZTEATV41204015128', 'D8Ñ0AÑE6Ñ34Ñ0EÑAA'),
      ('ZTEATV41203851119', '18Ñ5EÑ0BÑC4Ñ05Ñ75'),
      ('ZTEATV41202639853', 'C0Ñ92Ñ96ÑEEÑ36ÑD4'),
      ('ZTEATV41203857943', '18Ñ5EÑ0BÑC4Ñ20Ñ1D'),
      ('ZTEATV41203855789', '18Ñ5EÑ0BÑC4Ñ17ÑB3'),
      ('ZTEATV41202638112', 'C0Ñ92Ñ96ÑEEÑ30Ñ07'),
      ('ZTEATV41202166129', 'C0Ñ92Ñ96ÑAEÑ49ÑC2'),
      ('ZTEATV41203863150', '18Ñ5EÑ0BÑC4Ñ34Ñ74'),
      ('ZTEATV41201259829', '6CÑB8Ñ81ÑA0ÑF3Ñ1E'),
      ('ZTEATV41203491772', '18Ñ5EÑ0BÑ6AÑ67ÑA3'),
      ('ZTEATV41203866242', '18Ñ5EÑ0BÑC4Ñ40Ñ88'),
      ('ZTEATV41203384942', '18Ñ5EÑ0BÑ66ÑD6Ñ6F'),
      ('ZTEATV41203359758', '18Ñ5EÑ0BÑ60Ñ00Ñ7E'),
      ('ZTEATV41202005139', '18Ñ5EÑ0BÑ01Ñ50ÑFD'),
      ('ZTEATV41203883095', '18Ñ5EÑ0BÑC4Ñ82Ñ5D'),
      ('ZTEATV41203388647', '18Ñ5EÑ0BÑ66ÑE4ÑE8'),
      ('ZTEATV41204311382', 'D8Ñ0AÑE6Ñ61Ñ60ÑD9'),
      ('ZTEATV41203038160', '18Ñ5EÑ0BÑ40ÑAFÑ07'),
      ('ZTEATV41202242848', 'C0Ñ92Ñ96ÑAFÑ1AÑ93'),
      ('ZTEATV41200693903', '6CÑB8Ñ81Ñ50Ñ10Ñ48'),
      ('ZTEATV41204028415', 'D8Ñ0AÑE6Ñ34Ñ42Ñ91'),
      ('ZTEATV41200601540', '6CÑB8Ñ81Ñ4BÑ2AÑ42'),
      ('ZTEATV41203505748', '18Ñ5EÑ0BÑ6AÑ9EÑ3B'),
      ('ZTEATV41202657550', 'C0Ñ92Ñ96ÑEEÑ7BÑF5'),
      ('ZTEATV41203503485', '18Ñ5EÑ0BÑ6AÑ95Ñ64'),
      ('ZTEATV41203484501', '18Ñ5EÑ0BÑ6AÑ4BÑ3C'),
      ('ZTEATV41203514124', '18Ñ5EÑ0BÑ6AÑBEÑF3'),
      ('ZTEATV41201991604', '6CÑB8Ñ81ÑBDÑEDÑ60'),
      ('ZTEATV41203479296', '18Ñ5EÑ0BÑ6AÑ36ÑE7'),
      ('ZTEATV41204244522', 'D8Ñ0AÑE6Ñ5FÑBDÑ57'),
      ('ZTEATV41203035163', '18Ñ5EÑ0BÑ40ÑA3Ñ52'),
      ('ZTEATV41202075198', 'C0Ñ92Ñ96ÑACÑ0CÑC5'),
      ('ZTEATV41202639884', 'C0Ñ92Ñ96ÑEEÑ36ÑF3'),
      ('ZTEATV41201986516', '6CÑB8Ñ81ÑBDÑD9Ñ80'),
      ('ZTEATV41203381325', '18Ñ5EÑ0BÑ66ÑC8Ñ4E'),
      ('ZTEATV41201729397', '6CÑB8Ñ81ÑDDÑF7Ñ11'),
      ('ZTEATV41203870502', '18Ñ5EÑ0BÑC4Ñ51Ñ2C'),
      ('ZTEATV41203858025', '18Ñ5EÑ0BÑC4Ñ20Ñ6F'),
      ('ZTEATV41203038289', '18Ñ5EÑ0BÑ40ÑAFÑ88'),
      ('ZTEATV41203381254', '18Ñ5EÑ0BÑ66ÑC8Ñ07'),
      ('ZTEATV41202049720', 'C0Ñ92Ñ96ÑABÑ95Ñ9B'),
      ('ZTEATV41204295808', 'D8Ñ0AÑE6Ñ60Ñ31ÑB1'),
      ('ZTEATV41203602819', '18Ñ5EÑ0BÑ90Ñ2BÑ69'),
      ('ZTEATV41202003041', '18Ñ5EÑ0BÑ01Ñ48ÑCB'),
      ('ZTEATV41202010870', '18Ñ5EÑ0BÑ01Ñ67Ñ60'),
      ('ZTEATV41204002082', 'D8Ñ0AÑE6Ñ33ÑDBÑB4'),
      ('ZTEATV41201740857', '6CÑB8Ñ81ÑDEÑ23ÑD5'),
      ('ZTEATV41204040128', 'D8Ñ0AÑE6Ñ36Ñ96Ñ03'),
      ('ZTEATV41204002151', 'D8Ñ0AÑE6Ñ33ÑDBÑF9'),
      ('ZTEATV41203866214', '18Ñ5EÑ0BÑC4Ñ40Ñ6C'),
      ('ZTEATV41204296290', 'D8Ñ0AÑE6Ñ61Ñ25ÑE5')
  ) AS v(sn, mac);

  -- Conjunto de todos los tokens de búsqueda (SN + variantes de MAC) con PK para Index/Hash Join
  CREATE TEMP TABLE tmp_zte_fix_tokens (
    token text PRIMARY KEY
  ) ON COMMIT DROP;

  INSERT INTO tmp_zte_fix_tokens (token)
  SELECT DISTINCT token
  FROM (
    SELECT sn AS token FROM tmp_zte_fix_input
    UNION ALL
    SELECT mac_raw AS token FROM tmp_zte_fix_input
    UNION ALL
    SELECT mac_colon AS token FROM tmp_zte_fix_input
    UNION ALL
    SELECT mac_clean AS token FROM tmp_zte_fix_input
  ) t
  WHERE token IS NOT NULL AND token <> '';

  ANALYZE tmp_zte_fix_tokens;

  -- 5. Identificar todas las Órdenes de Servicio (OS) asociadas mediante predicados SARGABLE
  --    (evita OR multicolumna y funciones sobre columnas indexadas)
  CREATE TEMP TABLE tmp_zte_fix_os (
    id uuid PRIMARY KEY
  ) ON COMMIT DROP;

  INSERT INTO tmp_zte_fix_os (id)
  SELECT DISTINCT os_id
  FROM (
    SELECT s.service_order_id AS os_id
    FROM public.series s
    INNER JOIN tmp_zte_fix_tokens tk ON s.serial_normalized = tk.token
    WHERE s.service_order_id IS NOT NULL
      AND s.serial_normalized IS NOT NULL
      AND s.serial_normalized <> ''
    UNION
    SELECT s.service_order_id AS os_id
    FROM public.series s
    INNER JOIN tmp_zte_fix_tokens tk ON s.serial_number = tk.token
    WHERE s.service_order_id IS NOT NULL
    UNION
    SELECT s.service_order_id AS os_id
    FROM public.series s
    INNER JOIN tmp_zte_fix_tokens tk ON s.s2 = tk.token
    WHERE s.service_order_id IS NOT NULL
      AND s.s2 IS NOT NULL
      AND s.s2 <> ''
    UNION
    SELECT s.service_order_id AS os_id
    FROM public.series s
    INNER JOIN tmp_zte_fix_tokens tk ON s.s3 = tk.token
    WHERE s.service_order_id IS NOT NULL
      AND s.s3 IS NOT NULL
      AND s.s3 <> ''
    UNION
    SELECT s.service_order_id AS os_id
    FROM public.series s
    INNER JOIN tmp_zte_fix_tokens tk ON s.s4 = tk.token
    WHERE s.service_order_id IS NOT NULL
      AND s.s4 IS NOT NULL
      AND s.s4 <> ''
    UNION
    SELECT so.id AS os_id
    FROM public.service_orders so
    INNER JOIN tmp_zte_fix_tokens tk ON so.main_serial = tk.token
  ) q
  WHERE os_id IS NOT NULL;

  ANALYZE tmp_zte_fix_os;

  -- SN del lote sin OS resuelta en esta BD (revisar antes de dar por cerrado el fix)
  PERFORM 1
  FROM tmp_zte_fix_input i
  WHERE NOT EXISTS (
    SELECT 1
    FROM public.series s
    WHERE s.serial_number = i.sn
       OR s.serial_normalized = i.sn
  );
  IF FOUND THEN
    RAISE WARNING '292: hay SN del lote que no existen como serial_number en public.series';
  END IF;

  IF (SELECT count(*) FROM tmp_zte_fix_os) = 0 THEN
    RAISE EXCEPTION '292: no se encontró ninguna OS; verificar SN en prod antes de reintentar';
  END IF;

  RAISE NOTICE '292: OS objetivo=% (lote SN=%)',
    (SELECT count(*) FROM tmp_zte_fix_os),
    (SELECT count(*) FROM tmp_zte_fix_input);

  -- Pre-recolectar todos los IDs de series afectadas (por OS y por coincidencia directa SARGABLE)
  CREATE TEMP TABLE tmp_zte_fix_series_ids (
    id uuid PRIMARY KEY
  ) ON COMMIT DROP;

  INSERT INTO tmp_zte_fix_series_ids (id)
  SELECT DISTINCT series_id
  FROM (
    SELECT s.id AS series_id
    FROM public.series s
    INNER JOIN tmp_zte_fix_os o ON s.service_order_id = o.id
    UNION
    SELECT s.id AS series_id
    FROM public.series s
    INNER JOIN tmp_zte_fix_tokens tk ON s.serial_normalized = tk.token
    WHERE s.serial_normalized IS NOT NULL AND s.serial_normalized <> ''
    UNION
    SELECT s.id AS series_id
    FROM public.series s
    INNER JOIN tmp_zte_fix_tokens tk ON s.serial_number = tk.token
    UNION
    SELECT s.id AS series_id
    FROM public.series s
    INNER JOIN tmp_zte_fix_tokens tk ON s.s2 = tk.token
    WHERE s.s2 IS NOT NULL AND s.s2 <> ''
    UNION
    SELECT s.id AS series_id
    FROM public.series s
    INNER JOIN tmp_zte_fix_tokens tk ON s.s3 = tk.token
    WHERE s.s3 IS NOT NULL AND s.s3 <> ''
    UNION
    SELECT s.id AS series_id
    FROM public.series s
    INNER JOIN tmp_zte_fix_tokens tk ON s.s4 = tk.token
    WHERE s.s4 IS NOT NULL AND s.s4 <> ''
  ) q
  WHERE series_id IS NOT NULL;

  ANALYZE tmp_zte_fix_series_ids;

  -- Identificar cajas actuales de esas series/equipos antes de actualizar
  CREATE TEMP TABLE tmp_zte_fix_boxes (
    id uuid PRIMARY KEY
  ) ON COMMIT DROP;

  INSERT INTO tmp_zte_fix_boxes (id)
  SELECT DISTINCT box_id
  FROM (
    SELECT s.current_box_id AS box_id
    FROM public.series s
    INNER JOIN tmp_zte_fix_series_ids sid ON s.id = sid.id
    WHERE s.current_box_id IS NOT NULL
    UNION
    SELECT e.box_id
    FROM public.px_reception_equipment e
    INNER JOIN tmp_zte_fix_tokens tk ON e.main_serial = tk.token
    WHERE e.box_id IS NOT NULL
    UNION
    SELECT e.box_id
    FROM public.px_reception_equipment e
    INNER JOIN tmp_zte_fix_tokens tk ON e.serial_s2 = tk.token
    WHERE e.box_id IS NOT NULL
  ) b
  WHERE box_id IS NOT NULL;

  ANALYZE tmp_zte_fix_boxes;

  -- 6. Actualizar public.series por PK (evita escrituras no-op y dead tuples con IS DISTINCT FROM)
  UPDATE public.series s
  SET
    model_id = v_model_id,
    brand_id = v_brand_id,
    updated_at = now()
  FROM tmp_zte_fix_series_ids target
  WHERE s.id = target.id
    AND (s.model_id IS DISTINCT FROM v_model_id OR s.brand_id IS DISTINCT FROM v_brand_id);
  GET DIAGNOSTICS v_series_count = ROW_COUNT;

  -- 7. Actualizar public.service_orders por PK
  UPDATE public.service_orders so
  SET
    model_id = v_model_id,
    brand_id = v_brand_id
  FROM tmp_zte_fix_os target
  WHERE so.id = target.id
    AND (so.model_id IS DISTINCT FROM v_model_id OR so.brand_id IS DISTINCT FROM v_brand_id);
  GET DIAGNOSTICS v_os_count = ROW_COUNT;

  -- 8. Actualizar public.cac_tray_units por índice service_order_id
  UPDATE public.cac_tray_units ctu
  SET
    model_id = v_model_id,
    brand_id = v_brand_id,
    tech_id = v_tech_id,
    updated_at = now()
  FROM tmp_zte_fix_os target
  WHERE ctu.service_order_id = target.id
    AND (
      ctu.model_id IS DISTINCT FROM v_model_id
      OR ctu.brand_id IS DISTINCT FROM v_brand_id
      OR ctu.tech_id IS DISTINCT FROM v_tech_id
    );
  GET DIAGNOSTICS v_tray_count = ROW_COUNT;

  -- 9. Actualizar public.px_reception_equipment (si fueron ingresados por PX)
  IF to_regclass('public.px_reception_equipment') IS NOT NULL THEN
    WITH target_px_eq AS (
      SELECT e.id
      FROM public.px_reception_equipment e
      INNER JOIN tmp_zte_fix_os o ON e.promoted_service_order_id = o.id
      UNION
      SELECT e.id
      FROM public.px_reception_equipment e
      INNER JOIN tmp_zte_fix_tokens tk ON e.main_serial = tk.token
      UNION
      SELECT e.id
      FROM public.px_reception_equipment e
      INNER JOIN tmp_zte_fix_tokens tk ON e.serial_s2 = tk.token
    )
    UPDATE public.px_reception_equipment e
    SET
      model_id = v_model_id,
      brand_id = v_brand_id
    FROM target_px_eq t
    WHERE e.id = t.id
      AND (e.model_id IS DISTINCT FROM v_model_id OR e.brand_id IS DISTINCT FROM v_brand_id);
    GET DIAGNOSTICS v_px_eq_count = ROW_COUNT;
  END IF;

  -- 10. Actualizar public.boxes y public.px_reception_lots de las cajas donde
  --     todas las series activas dentro de la caja ya pertenecen al modelo ZXV10
  UPDATE public.boxes b
  SET
    model_id = v_model_id,
    brand_id = v_brand_id
  FROM tmp_zte_fix_boxes tb
  WHERE b.id = tb.id
    AND (b.model_id IS DISTINCT FROM v_model_id OR b.brand_id IS DISTINCT FROM v_brand_id)
    AND NOT EXISTS (
      SELECT 1
      FROM public.series s
      WHERE s.current_box_id = b.id
        AND s.model_id IS DISTINCT FROM v_model_id
    )
    AND NOT EXISTS (
      SELECT 1
      FROM public.px_reception_equipment e
      WHERE e.box_id = b.id
        AND e.capture_status = 'active'
        AND e.model_id IS DISTINCT FROM v_model_id
    );
  GET DIAGNOSTICS v_boxes_count = ROW_COUNT;

  IF to_regclass('public.px_reception_lots') IS NOT NULL THEN
    UPDATE public.px_reception_lots l
    SET
      model_id = v_model_id,
      brand_id = v_brand_id,
      technology_name = 'IPTV',
      brand_name = 'ZTE',
      model_name = v_model_name
    FROM tmp_zte_fix_boxes tb
    WHERE l.box_id = tb.id
      AND (
        l.model_id IS DISTINCT FROM v_model_id
        OR l.brand_id IS DISTINCT FROM v_brand_id
        OR l.technology_name IS DISTINCT FROM 'IPTV'
        OR l.brand_name IS DISTINCT FROM 'ZTE'
        OR l.model_name IS DISTINCT FROM v_model_name
      )
      AND NOT EXISTS (
        SELECT 1
        FROM public.series s
        WHERE s.current_box_id = l.box_id
          AND s.model_id IS DISTINCT FROM v_model_id
      )
      AND NOT EXISTS (
        SELECT 1
        FROM public.px_reception_equipment e
        WHERE e.box_id = l.box_id
          AND e.capture_status = 'active'
          AND e.model_id IS DISTINCT FROM v_model_id
      );
    GET DIAGNOSTICS v_px_lots_count = ROW_COUNT;
  END IF;

  RAISE NOTICE
    '292 OK → IPTV / ZTE / % (model_id=%): OS=% series=% cac_tray=% px_eq=% boxes=% px_lots=%',
    v_model_name, v_model_id,
    v_os_count, v_series_count, v_tray_count, v_px_eq_count, v_boxes_count, v_px_lots_count;
END;
$$;

-- Verificación inmediata del resultado en SQL Editor (predicado SARGABLE sobre índice)
SELECT
  t.name AS tecnologia,
  b.name AS marca,
  m.name AS modelo,
  count(DISTINCT so.id) AS total_equipos_os,
  count(s.id) AS total_filas_series
FROM public.series s
LEFT JOIN public.service_orders so ON so.id = s.service_order_id
LEFT JOIN public.models m ON m.id = COALESCE(s.model_id, so.model_id)
LEFT JOIN public.brands b ON b.id = COALESCE(s.brand_id, so.brand_id, m.brand_id)
LEFT JOIN public.technologies t ON t.id = m.technology_id
WHERE s.serial_number IN (
  'ZTEATV41204253786', 'ZTEATV41202017715', 'ZTEATV41202005175', 'ZTEATV41202250108',
  'ZTEATV41204278048', 'ZTEATV41204293140', 'ZTEATV41203033808', 'ZTEATV41201730408',
  'ZTEATV41203330932', 'ZTEATV41201729160', 'ZTEATV41202003802', 'ZTEATV41203384623',
  'ZTEATV41203614536', 'ZTEATV41204308133', 'ZTEATV41203614366', 'ZTEATV41200696498',
  'ZTEATV41204051295', 'ZTEATV41203034767', 'ZTEATV41203859078', 'ZTEATV41203996730',
  'ZTEATV41202054266', 'ZTEATV41204028242', 'ZTEATV41203868012', 'ZTEATV41202638193',
  'ZTEATV41203859051', 'ZTEATV41203878716', 'ZTEATV41202013087', 'ZTEATV41202245801',
  'ZTEATV41202079266', 'ZTEATV41203310098', 'ZTEATV41200568285', 'ZTEATV41203859035',
  'ZTEATV41202051815', 'ZTEATV41203333942', 'ZTEATV41204000281', 'ZTEATV41203606403',
  'ZTEATV41201418830', 'ZTEATV41202638086', 'ZTEATV41203881086', 'ZTEATV41204304393',
  'ZTEATV41204012428', 'ZTEATV41202652298', 'ZTEATV41202615000', 'ZTEATV41204306586',
  'ZTEATV41202003447', 'ZTEATV41200698427', 'ZTEATV41202238550', 'ZTEATV41202066498',
  'ZTEATV41202005144', 'ZTEATV41203617676', 'ZTEATV41202239862', 'ZTEATV41201998368',
  'ZTEATV41201092693', 'ZTEATV41203331673', 'ZTEATV41201991226', 'ZTEATV41204047947',
  'ZTEATV41203857978', 'ZTEATV41204284016', 'ZTEATV41204039233', 'ZTEATV41201999734',
  'ZTEATV41202010735', 'ZTEATV41204029267', 'ZTEATV41203385432', 'ZTEATV41203866246',
  'ZTEATV41204032962', 'ZTEATV41202005140', 'ZTEATV41203503488', 'ZTEATV41202537632',
  'ZTEATV41204244150', 'ZTEATV41204015128', 'ZTEATV41203851119', 'ZTEATV41202639853',
  'ZTEATV41203857943', 'ZTEATV41203855789', 'ZTEATV41202638112', 'ZTEATV41202166129',
  'ZTEATV41203863150', 'ZTEATV41201259829', 'ZTEATV41203491772', 'ZTEATV41203866242',
  'ZTEATV41203384942', 'ZTEATV41203359758', 'ZTEATV41202005139', 'ZTEATV41203883095',
  'ZTEATV41203388647', 'ZTEATV41204311382', 'ZTEATV41203038160', 'ZTEATV41202242848',
  'ZTEATV41200693903', 'ZTEATV41204028415', 'ZTEATV41200601540', 'ZTEATV41203505748',
  'ZTEATV41202657550', 'ZTEATV41203503485', 'ZTEATV41203484501', 'ZTEATV41203514124',
  'ZTEATV41201991604', 'ZTEATV41203479296', 'ZTEATV41204244522', 'ZTEATV41203035163',
  'ZTEATV41202075198', 'ZTEATV41202639884', 'ZTEATV41201986516', 'ZTEATV41203381325',
  'ZTEATV41201729397', 'ZTEATV41203870502', 'ZTEATV41203858025', 'ZTEATV41203038289',
  'ZTEATV41203381254', 'ZTEATV41202049720', 'ZTEATV41204295808', 'ZTEATV41203602819',
  'ZTEATV41202003041', 'ZTEATV41202010870', 'ZTEATV41204002082', 'ZTEATV41201740857',
  'ZTEATV41204040128', 'ZTEATV41204002151', 'ZTEATV41203866214', 'ZTEATV41204296290'
)
GROUP BY t.name, b.name, m.name;

NOTIFY pgrst, 'reload schema';
