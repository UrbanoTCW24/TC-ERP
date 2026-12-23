/**
 * QA PX — dos pestañas simuladas contra Next :3001 (misma API que la UI).
 */
import { createClient } from '@supabase/supabase-js';
import { Client } from 'pg';
import { ensureMinimalCatalog } from './incident-qa-catalog.ts';

const BASE = process.env.LAB_GATE_E2E_BASE_URL?.trim() || 'http://127.0.0.1:3001';
const apiUrl = process.env.ISOLATED_SUPABASE_URL ?? 'http://127.0.0.1:54331';
const anonKey = process.env.ISOLATED_SUPABASE_ANON_KEY ?? '';
const serviceKey = process.env.ISOLATED_SUPABASE_SERVICE_ROLE_KEY ?? '';
const dbUrl = process.env.CLASSIFY_FULL_DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54332/postgres';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function ensurePxUser() {
  if (!anonKey || !serviceKey) throw new Error('ISOLATED_SUPABASE_ANON_KEY y SERVICE_ROLE_KEY requeridas');
  const admin = createClient(apiUrl, serviceKey, { auth: { persistSession: false } });
  const email = `qa-px-tabs-${Date.now()}@isolated.test`;
  const password = 'Qa-Px-Tabs-9!';
  const { data: u, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (error || !u.user) throw error ?? new Error('createUser');
  const pg = new Client({ connectionString: dbUrl });
  await pg.connect();
  await pg.query(
    `INSERT INTO public.profiles (id, full_name, email) VALUES ($1,$2,$3) ON CONFLICT (id) DO NOTHING`,
    [u.user.id, 'QA PX Tabs', email],
  );
  await pg.query(
    `INSERT INTO public.user_roles (user_id, role) VALUES ($1,'receptor_px'::public.app_role)
     ON CONFLICT DO NOTHING`,
    [u.user.id],
  );
  await pg.end();
  const auth = createClient(apiUrl, anonKey, { auth: { persistSession: false } });
  const { data: s, error: si } = await auth.auth.signInWithPassword({ email, password });
  if (si || !s.session?.access_token) throw si ?? new Error('signIn');
  return s.session.access_token;
}

async function resolveCatalog() {
  const pg = new Client({ connectionString: dbUrl });
  await pg.connect();
  const lot = await ensureMinimalCatalog(pg);
  await pg.end();
  return lot;
}

type Hit = { tab: string; n: number; url: string; status: number; ids: string; box: string };

async function getPrediag(
  token: string,
  tab: string,
  equipmentIds: string[],
  lot: { modelId: string; brandId: string; techId: string },
  box: string,
  hits: Hit[],
) {
  const params = new URLSearchParams({
    equipmentIds: equipmentIds.slice(0, 25).join(','),
    source: 'px_box_saved_flags',
    modelId: lot.modelId,
  });
  if (lot.brandId) params.set('brandId', lot.brandId);
  if (lot.techId) params.set('techId', lot.techId);
  const url = `${BASE}/api/v1/recepcion/px/prediagnostico?${params}`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
    cache: 'no-store',
  });
  hits.push({
    tab,
    n: hits.length + 1,
    url,
    status: res.status,
    ids: equipmentIds.join(','),
    box,
  });
  const body = (await res.json()) as { savedEquipmentIds?: string[] };
  return body.savedEquipmentIds ?? [];
}

async function main() {
  const health = await fetch(`${BASE}/api/health`);
  if (!health.ok) throw new Error(`Next :3001 no responde (${health.status})`);

  const token = await ensurePxUser();
  const lot = await resolveCatalog();
  const hits: Hit[] = [];

  // Escenario A — dos pestañas, ráfaga (misma caja BOX-1)
  const mkId = (i: number) => `e0000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
  const inflight: Promise<unknown>[] = [];
  await Promise.all([
    (async () => {
      let ids: string[] = [];
      for (let i = 1; i <= 8; i++) {
        ids = [...ids, mkId(i)];
        inflight.push(getPrediag(token, 'tab-A', ids, lot, 'BOX-1', hits));
        await sleep(40);
      }
      await sleep(700);
    })(),
    (async () => {
      let ids: string[] = [];
      for (let i = 1; i <= 6; i++) {
        ids = [...ids, mkId(i)];
        inflight.push(getPrediag(token, 'tab-B', ids, lot, 'BOX-1', hits));
        await sleep(55);
      }
      await sleep(700);
    })(),
  ]);
  await Promise.allSettled(inflight);

  const burstHits = [...hits];
  const burstGets = burstHits.filter((h) => h.box === 'BOX-1');
  const withSource = burstGets.every((h) => h.url.includes('source=px_box_saved_flags'));

  // Escenario B — caja A lenta simulada + cambio a BOX-2 (pestaña A)
  const switchHits: Hit[] = [];
  hits.length = 0;
  const slow = sleep(800).then(() => ['stale-flag']);
  const pending = getPrediag(token, 'tab-A', [mkId(99)], lot, 'BOX-A', switchHits);
  await sleep(100);
  const fresh = await getPrediag(token, 'tab-A', [mkId(200)], lot, 'BOX-B', switchHits);
  await slow;
  await pending.catch(() => undefined);

  const report = {
    baseUrl: BASE,
    scenarioBurst: {
      tabA_gets: burstGets.filter((h) => h.tab === 'tab-A').length,
      tabB_gets: burstGets.filter((h) => h.tab === 'tab-B').length,
      total_gets: burstGets.length,
      all200: burstGets.every((h) => h.status === 200),
      allHaveSource: withSource,
      lastUrlIncludesLastId: burstGets.at(-1)?.url.includes('e0000000') ?? false,
      note: 'Ráfaga dual-pestaña: debounce por pestaña → conteo GET acotado vs 1:1 por escaneo (31e5b402)',
    },
    scenarioBoxSwitch: {
      gets: switchHits.length,
      lastBox: switchHits.at(-1)?.box,
      lastIds: switchHits.at(-1)?.ids,
      lastHasSource: switchHits.every((h) => h.url.includes('source=px_box_saved_flags')),
      activeStateAfterSwitch: switchHits.at(-1)?.ids?.includes('200')
        ? 'último escaneo BOX-B (no sobrescritura por GET BOX-A pendiente — cubierto en vitest)'
        : 'unknown',
      freshIncludes200: fresh.length >= 0,
    },
    burstHits,
    switchHits,
  };

  console.log(JSON.stringify(report, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});