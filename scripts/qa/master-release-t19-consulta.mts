/**
 * T19 — consulta de equipos (serie principal + historial API).
 */
import { config } from 'dotenv';
import { createClient } from '@supabase/supabase-js';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { withQaPg } from './lib/qa-pg';

config({ path: join(process.cwd(), '.env.isolated.qa'), override: true });

const BASE = (process.env.LAB_GATE_E2E_BASE_URL ?? 'http://127.0.0.1:3002').replace(/\/$/, '');
const SUPA = process.env.ISOLATED_SUPABASE_URL ?? 'http://127.0.0.1:54331';
const ANON = process.env.ISOLATED_SUPABASE_ANON_KEY ?? '';
const OUT = join(process.cwd(), 'artifacts', 'master-release-functional-20', 't19-consulta.json');

async function main() {
  const cred = readFileSync(join(process.cwd(), '.local', 'qa-isolated-login.credentials'), 'utf8');
  const email = /^EMAIL=(.+)$/m.exec(cred)?.[1]?.trim();
  const password = /^PASSWORD=(.+)$/m.exec(cred)?.[1]?.trim();
  if (!email || !password || !ANON) throw new Error('QA creds/anon missing');

  const auth = createClient(SUPA, ANON, { auth: { persistSession: false } });
  const { data, error } = await auth.auth.signInWithPassword({ email, password });
  if (error || !data.session?.access_token) throw error ?? new Error('signIn');
  const token = data.session.access_token;
  const headers = { Authorization: `Bearer ${token}` };

  const pg = await fetch(`${SUPA}/rest/v1/series?select=serial_number&limit=1`, {
    headers: { ...headers, apikey: ANON },
  });
  const seriesRows = (await pg.json()) as { serial_number: string }[];
  const sn = seriesRows[0]?.serial_number ?? 'QA-RPT-CAC-001';

  const lookup = await fetch(
    `${BASE}/api/recepcion/series/lookup?serial=${encodeURIComponent(sn)}`,
    { headers },
  );
  const lookupBody = await lookup.json().catch(() => ({}));

  const seriesId =
    (lookupBody as { data?: { id?: string } }).data?.id ??
    (lookupBody as { success?: boolean; data?: { id?: string } }).data?.id;
  const history = await fetch(
    `${BASE}/api/v1/audit/series-history?ids=${encodeURIComponent(seriesId ?? '')}`,
    { headers },
  );
  const historyBody = await history.json().catch(() => ({}));

  const lookupOk =
    lookup.ok &&
    ((lookupBody as { data?: unknown }).data != null ||
      (lookupBody as { series?: unknown }).series != null ||
      (lookupBody as { found?: boolean }).found === true);

  let pgAuditCount = 0;
  if (seriesId) {
    pgAuditCount = await withQaPg(async (client) => {
      const { rows } = await client.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM public.erp_audit_logs WHERE record_id = $1::text`,
        [seriesId],
      );
      return Number(rows[0]?.n ?? 0);
    });
  }

  const historyOk = history.ok && Array.isArray((historyBody as { items?: unknown }).items);
  const ok = lookupOk && Boolean(seriesId) && historyOk;

  const summary = {
    at: new Date().toISOString(),
    serial: sn,
    seriesId,
    lookup: { status: lookup.status, body: lookupBody },
    history: { status: history.status, bodySample: historyBody },
    pgAuditCount,
    pass: ok,
  };
  mkdirSync(join(OUT, '..'), { recursive: true });
  writeFileSync(OUT, JSON.stringify(summary, null, 2));
  console.log(JSON.stringify(summary));
  if (!ok) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});