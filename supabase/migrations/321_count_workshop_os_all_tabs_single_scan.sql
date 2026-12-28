-- 321 — Superada por 323 antes de aplicarse en producción.
-- Este archivo ya no reemplaza count_workshop_os_all_tabs().
-- Si un db push lo registra después de 323, no debe pisar la función.
-- El GROUP BY original de 321 mezclaba in_central_warehouse e irreparable
-- en el barrido de las seis pestañas y escribía 1142 bloques temporales.
-- Orden efectivo: no ejecutar ese cuerpo. Aplicar 323.

DO $$
BEGIN
  RAISE NOTICE '321 superseded by 323_count_workshop_os_all_tabs_indexed_tabs';
END $$;
