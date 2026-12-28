import fs from 'node:fs';

const src = fs.readFileSync('supabase/migrations/119_reingreso_dispatched_series.sql', 'utf8');
const start = src.indexOf('CREATE OR REPLACE FUNCTION public.finalize_px_reception_batch_tx');
const end = src.indexOf('NOTIFY pgrst', start);
if (start < 0 || end < 0) {
  throw new Error('finalize_px_reception_batch_tx block not found');
}

let fn = src.slice(start, end).trim();

fn = fn.replace(
  /^DECLARE\r?\n/m,
  'DECLARE\n  v_target_rack text;\n  v_target_series_status public.series_status;\n',
);

const invalidBlockRe =
  /IF upper\(coalesce\(v_rec\.status, ''\)\) NOT IN \('EN_PROCESO', 'LISTA_PARA_FINALIZAR', 'FINALIZANDO'\) THEN[\s\S]*?END IF;\r?\n/;
const ins = `  v_target_rack := CASE
    WHEN coalesce(v_rec.inventory_destination, 'CENTRAL') = 'OBSOLETE' THEN 'OBSOLETO'
    ELSE 'BODEGA_CENTRAL'
  END;
  v_target_series_status := CASE
    WHEN v_target_rack = 'OBSOLETO' THEN 'obsolete'::public.series_status
    ELSE 'in_central_warehouse'::public.series_status
  END;

`;
fn = fn.replace(invalidBlockRe, (m) => `${m}${ins}`);

fn = fn.split("rack_location = 'BODEGA_CENTRAL'").join('rack_location = v_target_rack');
fn = fn.split("coalesce(b.rack_location, 'PX_CAPTURA') = 'BODEGA_CENTRAL'").join(
  "coalesce(b.rack_location, 'PX_CAPTURA') = v_target_rack",
);
fn = fn.split("NOT IN ('ELIMINADO', 'DESPACHO', 'BODEGA_CENTRAL')").join(
  "NOT IN ('ELIMINADO', 'DESPACHO', 'BODEGA_CENTRAL', 'OBSOLETO')",
);
fn = fn.split("'in_central_warehouse',").join('v_target_series_status,');

const gate = `  IF coalesce(v_rec.inventory_destination, 'CENTRAL') = 'OBSOLETE' THEN
    IF EXISTS (
      SELECT 1
      FROM public.px_reception_equipment e
      WHERE e.reception_id = p_reception_id
        AND e.capture_status = 'active'
        AND e.sap_validated_at IS NULL
    ) THEN
      RAISE EXCEPTION 'SAP_VALIDATION_PENDING: Hay equipos sin validación SAP persistida.';
    END IF;
  END IF;

`;
fn = fn.replace('CREATE TEMP TABLE _batch_eq ON COMMIT DROP AS', `${gate}CREATE TEMP TABLE _batch_eq ON COMMIT DROP AS`);
fn = fn.replace(
  'PREP_REQUIRED: Cajas no preparadas en BODEGA_CENTRAL.',
  'PREP_REQUIRED: Cajas no preparadas para ingreso a bodega.',
);

fs.writeFileSync('supabase/migrations/_gen_finalize_px_obsolete.sql', `${fn}\n`);
console.log('wrote finalize patch', fn.length);