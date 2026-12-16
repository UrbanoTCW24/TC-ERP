import fs from 'node:fs';

const src = fs.readFileSync('supabase/migrations/229_px_capture_block_serial_other_guide.sql', 'utf8');
const start = src.indexOf('CREATE OR REPLACE FUNCTION public.capture_px_equipment_tx');
const end = src.indexOf('-- Allowlist', start);
let fn = src.slice(start, end).trim();

const sapBlock = `
  v_sap_snapshot_job_id uuid;
  v_sap_norm text;
  v_sap_row record;

`;

fn = fn.replace('DECLARE\n', `DECLARE\n${sapBlock}`);

const insertAnchor = `  INSERT INTO public.px_reception_equipment (`;
const validation = `  IF coalesce(v_rec.inventory_destination, 'CENTRAL') = 'OBSOLETE' THEN
    IF NOT public.sap_g985_inventory_is_ready() THEN
      RAISE EXCEPTION 'SAP_SOURCE_UNAVAILABLE: El inventario SAP no está disponible. Intente de nuevo cuando finalice la carga G985.';
    END IF;

    FOREACH v_sn IN ARRAY v_serials LOOP
      IF NOT public.is_valid_equipment_serial(v_sn) THEN
        PERFORM public.px_log_activity(
          p_reception_id, p_box_id, 'capture_rejected_sap',
          coalesce(p_operator_name, 'Operador') || ' rechazó ' || v_sn || ' (formato inválido)',
          p_captured_by, p_operator_name,
          jsonb_build_object('serial', v_sn, 'reason', 'invalid_format')
        );
        RAISE EXCEPTION 'SAP_NOT_REGISTERED: Equipo no registrado en SAP. No se permite su ingreso mediante una recepción de Obsoletos';
      END IF;

      v_sap_norm := public.normalize_equipment_serial(v_sn);
      SELECT * INTO v_sap_row
      FROM public.sap_g985_lookup_serial(v_sap_norm);

      IF NOT FOUND THEN
        PERFORM public.px_log_activity(
          p_reception_id, p_box_id, 'capture_rejected_sap',
          coalesce(p_operator_name, 'Operador') || ' rechazó ' || v_sn || ' (no SAP)',
          p_captured_by, p_operator_name,
          jsonb_build_object('serial', v_sn, 'serial_normalized', v_sap_norm)
        );
        RAISE EXCEPTION 'SAP_NOT_REGISTERED: Equipo no registrado en SAP. No se permite su ingreso mediante una recepción de Obsoletos';
      END IF;
    END LOOP;

    SELECT j.id INTO v_sap_snapshot_job_id FROM public.sap_g985_current_snapshot_job() j;
  END IF;

`;

fn = fn.replace(insertAnchor, validation + insertAnchor);

const valuesEnd = `  RETURNING id INTO v_equipment_id;`;
const afterInsert = `  IF coalesce(v_rec.inventory_destination, 'CENTRAL') = 'OBSOLETE' THEN
    UPDATE public.px_reception_equipment
    SET sap_validated_at = now(),
        sap_snapshot_job_id = v_sap_snapshot_job_id,
        material = coalesce(
          NULLIF(trim(material), ''),
          (SELECT l.material FROM public.sap_g985_lookup_serial(public.normalize_equipment_serial(v_main)) l LIMIT 1)
        )
    WHERE id = v_equipment_id;
  END IF;

`;
fn = fn.replace(valuesEnd, `${valuesEnd}\n\n${afterInsert}`);

fs.writeFileSync('supabase/migrations/_gen_capture_px_obsolete.sql', `${fn}\n`);
console.log('wrote capture patch', fn.length);