import fs from 'node:fs';

const src = fs.readFileSync('supabase/migrations/319_sap_job_finalize_etl_statement_timeout.sql', 'utf8');
const marker = '  DELETE FROM public.sap_import_staging';
if (!src.includes(marker)) {
  throw new Error('DELETE staging marker not found');
}
const patched = src.replace(
  marker,
  '  PERFORM public.sap_g985_publish_inventory_snapshot(p_job_id);\n\n  DELETE FROM public.sap_import_staging',
);
const start = patched.indexOf('CREATE OR REPLACE FUNCTION public.sap_job_finalize_etl');
const end = patched.indexOf('NOTIFY pgrst', start);
const fn = patched.slice(start, end).trim();
fs.writeFileSync('supabase/migrations/_gen_sap_job_finalize_publish.sql', `${fn}\n`);
console.log('wrote sap_job_finalize patch', fn.length);