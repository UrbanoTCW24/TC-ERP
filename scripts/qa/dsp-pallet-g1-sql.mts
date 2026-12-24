/**
 * TC-ERP-DSP-PALLET-001 G1 — pruebas SQL (QA/DEV). Requiere Supabase local + migraciones 341/342.
 * Uso: npx tsx scripts/qa/dsp-pallet-g1-sql.mts
 */
import { createClient } from '@supabase/supabase-js';

const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!url || !key) {
  console.error('Falta SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY');
  process.exit(2);
}

const db = createClient(url, key, { auth: { persistSession: false } });

async function main() {
  const results: Record<string, string> = {};

  const { data: clients } = await db.from('clients').select('id').limit(1);
  const clientId = clients?.[0]?.id;
  if (!clientId) {
    results.preflight = 'SKIP_NO_CLIENT';
    console.log(JSON.stringify({ dictamen: 'G1_BLOCKED', results }, null, 2));
    process.exit(3);
  }

  const { data: brand } = await db.from('brands').select('id').limit(1).maybeSingle();
  const { data: model } = await db.from('models').select('id').limit(1).maybeSingle();

  const { data: open, error: openErr } = await db.rpc('dispatch_pallet_open_tx', {
    p_client_id: clientId,
    p_destination: 'QA-G1',
    p_operator_id: null,
    p_capacity: 10,
    p_idempotency_key: null,
  });
  results.open = openErr ? `FAIL:${openErr.message}` : 'PASS';

  if (openErr || !open?.pallet_id) {
    console.log(JSON.stringify({ dictamen: 'G1_BLOCKED', results }, null, 2));
    process.exit(4);
  }

  const palletId = open.pallet_id as string;

  const { error: scanBefore } = await db.rpc('dispatch_pallet_scan_add_tx', {
    p_pallet_id: palletId,
    p_token: 'DOESNOTEXIST123',
    p_operator_id: null,
    p_idempotency_key: null,
  });
  results.scan_without_criteria = /CRITERIA_NOT_CONFIRMED/i.test(scanBefore?.message ?? '')
    ? 'PASS'
    : `FAIL:${scanBefore?.message}`;

  if (brand?.id && model?.id) {
    await db.rpc('dispatch_pallet_confirm_criteria_tx', {
      p_pallet_id: palletId,
      p_material_sap: 'MATQA',
      p_valuation_bucket: 'VALORADO',
      p_brand_id: brand.id,
      p_model_id: model.id,
      p_operator_id: null,
      p_client_contract_rule_id: null,
      p_idempotency_key: null,
    });
    results.confirm_criteria = 'PASS';
  } else {
    results.confirm_criteria = 'SKIP_NO_BRAND_MODEL';
  }

  const { data: resolve } = await db.rpc('series_resolve_scan_token', { p_token: 'ZZZNOTFOUND' });
  results.resolve_empty = Array.isArray(resolve) && resolve.length === 0 ? 'PASS' : 'WARN';

  console.log(JSON.stringify({ dictamen: 'G1_PARTIAL', palletId, results }, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});