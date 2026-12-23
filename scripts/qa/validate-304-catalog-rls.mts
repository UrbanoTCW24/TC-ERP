/**
 * Evidencia QA aislado: migración 304 + RLS catálogos recepción.
 * No imprime contraseñas.
 */
import { createClient } from '@supabase/supabase-js';

const apiUrl = process.env.ISOLATED_SUPABASE_URL ?? 'http://127.0.0.1:54331';
const anonKey = process.env.ISOLATED_SUPABASE_ANON_KEY ?? '';
const email = 'qa-px-login-a@isolated.test';
const pw = 'Qa-Px-Pw-9!';

async function main() {
  if (!anonKey) throw new Error('ISOLATED_SUPABASE_ANON_KEY required');

  const anon = createClient(apiUrl, anonKey, { auth: { persistSession: false } });
  const { data: aCarriers, error: aCarErr } = await anon.from('logistics_carriers').select('id').limit(3);
  const { data: aPx, error: aPxErr } = await anon.from('px_providers').select('id').limit(3);

  const auth = createClient(apiUrl, anonKey, { auth: { persistSession: false } });
  const { data: sign, error: signErr } = await auth.auth.signInWithPassword({ email, password: pw });
  if (signErr || !sign.session) throw signErr ?? new Error('signIn');

  const { data: uCarriers, error: uCarErr } = await auth.from('logistics_carriers').select('id,code').limit(5);
  const { data: uPx, error: uPxErr } = await auth.from('px_providers').select('id,code').limit(5);

  const probeCode = `QA-304-${Date.now().toString(36).slice(-6)}`;
  const { error: pxInsErr } = await auth.from('px_providers').insert({ code: probeCode, name: 'QA Probe' });
  const { error: carInsErr } = await auth.from('logistics_carriers').insert({
    code: `QA-C-${Date.now().toString(36).slice(-6)}`,
    name: 'QA Carrier Probe',
  });

  const report = {
    pass:
      !uCarErr &&
      !uPxErr &&
      (uCarriers?.length ?? 0) > 0 &&
      (uPx?.length ?? 0) > 0 &&
      !!pxInsErr &&
      !carInsErr,
    anon: {
      logistics_carriers: { error: aCarErr?.message ?? null, rows: aCarriers?.length ?? 0 },
      px_providers: { error: aPxErr?.message ?? null, rows: aPx?.length ?? 0 },
    },
    receptor_px: {
      logistics_carriers: { count: uCarriers?.length ?? 0, error: uCarErr?.message ?? null },
      px_providers: { count: uPx?.length ?? 0, error: uPxErr?.message ?? null },
    },
    writeProbe: {
      px_providers_insert: pxInsErr?.message ?? 'ok',
      logistics_carriers_insert: carInsErr?.message ?? 'ok',
    },
    expect: {
      px_write: 'RLS denegado (admin/supervisor)',
      carriers_write: 'permitido para authenticated con uid',
    },
  };
  console.log(JSON.stringify(report, null, 2));
  if (!report.pass) process.exit(1);
}

main().catch((e) => {
  console.error(JSON.stringify({ pass: false, firstError: e instanceof Error ? e.message : String(e) }, null, 2));
  process.exit(1);
});