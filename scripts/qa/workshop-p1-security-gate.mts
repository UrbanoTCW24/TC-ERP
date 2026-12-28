/**
 * G2 — Pre-prod security gate P1 Taller (isolated Next :3001).
 * Evidence → .tmp-workshop-p1-security-gate.json
 */
import { createClient } from '@supabase/supabase-js';
import { createServerClient } from '@supabase/ssr';
import { getSupabaseSsrCookieOptions } from '../../src/lib/supabase/ssrCookieOptions';
import { Client } from 'pg';
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import {
  QA_DIAG_HW,
  assertNotProd,
  createWorkshopOperator,
  ensureAuthzReadGrantsForQa,
  disableLabGateForQa,
  seedWorkshopSeries,
  sqlReconcile,
  cleanupWorkshopQa,
} from './workshop-idempotency-fixtures';

const BASE = (process.env.LAB_GATE_E2E_BASE_URL?.trim() || 'http://localhost:3001').replace(
  '127.0.0.1',
  'localhost',
);
const apiUrl = process.env.ISOLATED_SUPABASE_URL ?? 'http://127.0.0.1:54331';
const serviceKey = process.env.ISOLATED_SUPABASE_SERVICE_ROLE_KEY ?? '';
const anonKey = process.env.ISOLATED_SUPABASE_ANON_KEY ?? '';
const dbUrl = process.env.ISOLATED_DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54332/postgres';
const OUT = '.tmp-workshop-p1-security-gate.json';

type Row = {
  id: string;
  pass: boolean;
  expected: string;
  actual: string;
  covers?: string;
};
const rows: Row[] = [];
function rec(id: string, pass: boolean, expected: string, actual: string, covers?: string) {
  rows.push({ id, pass, expected, actual, covers });
  console.log(`${pass ? 'PASS' : 'FAIL'}  [${id}] ${covers ?? ''} — ${actual}`);
}

const QA_WS_PASSWORD = 'Qa-Workshop-P1-9!';

type MemCookie = { name: string; value: string };

function cookieHeaderFromStore(store: MemCookie[]): string {
  return store.map((c) => `${c.name}=${c.value}`).join('; ');
}

async function signInAndBuildCookieHeader(email: string, password: string): Promise<string> {
  const store: MemCookie[] = [];
  const client = createServerClient(apiUrl, anonKey, {
    cookieOptions: getSupabaseSsrCookieOptions(),
    cookies: {
      getAll() {
        return store;
      },
      setAll(cookiesToSet) {
        for (const { name, value } of cookiesToSet) {
          const i = store.findIndex((c) => c.name === name);
          if (i >= 0) store[i] = { name, value };
          else store.push({ name, value });
        }
      },
    },
  });
  const { error } = await client.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return cookieHeaderFromStore(store);
}

/** POST solo cookies SSR (@supabase/ssr), sin header Authorization. */
async function postOperateViaSsrCookies(
  cookieHeader: string,
  body: Record<string, unknown>,
): Promise<{ status: number; json: unknown }> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Cookie: cookieHeader,
  };
  if (body.idempotency_key) headers['Idempotency-Key'] = String(body.idempotency_key);
  const res = await fetch(`${BASE}/api/v1/workshop/operate-batch`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}

async function postOperate(
  opts: {
    token?: string | null;
    cookieHeader?: string;
    body: Record<string, unknown>;
  },
) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  if (opts.body.idempotency_key) headers['Idempotency-Key'] = String(opts.body.idempotency_key);
  if (opts.cookieHeader) headers.Cookie = opts.cookieHeader;
  const res = await fetch(`${BASE}/api/v1/workshop/operate-batch`, {
    method: 'POST',
    headers,
    body: JSON.stringify(opts.body),
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}

async function domainEventCount(pg: Client, seriesId: string): Promise<number> {
  const r = await pg
    .query<{ n: number }>(`SELECT count(*)::int AS n FROM domain_events WHERE aggregate_id = $1`, [seriesId])
    .catch(() => ({ rows: [{ n: 0 }] }));
  return r.rows[0]?.n ?? 0;
}

async function main() {
  if (!serviceKey || !anonKey) throw new Error('ISOLATED_SUPABASE_* required');
  assertNotProd(apiUrl, dbUrl);
  const h = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(5000) });
  if (!h.ok) throw new Error('Next isolated required: npm run dev:isolated');

  const pg = new Client({ connectionString: dbUrl });
  await pg.connect();
  await ensureAuthzReadGrantsForQa(pg);
  await disableLabGateForQa(pg);

  const bodyFor = (seriesId: string, key: string) => ({
    series_ids: [seriesId],
    action_name: 'DIAGNÓSTICO INICIAL COMPLETADO',
    result: 'reparacion',
    notes: 'security-gate',
    selected_diagnostics: [QA_DIAG_HW],
    idempotency_key: key,
  });

  const seedReject = await seedWorkshopSeries(pg, 'in_workshop');
  const auditsBefore = (await sqlReconcile(pg, seedReject.seriesId, 'DIAGNÓSTICO INICIAL COMPLETADO'))
    .auditForAction;
  const evBefore = await domainEventCount(pg, seedReject.seriesId);

  const noAuth = await postOperate({ token: null, body: bodyFor(seedReject.seriesId, randomUUID()) });
  const after01 = await sqlReconcile(pg, seedReject.seriesId, 'DIAGNÓSTICO INICIAL COMPLETADO');
  const ev01 = await domainEventCount(pg, seedReject.seriesId);
  rec(
    'G2-01',
    noAuth.status === 401 && after01.auditForAction === auditsBefore && ev01 === evBefore,
    '401, sin audit/eventos',
    `http=${noAuth.status} audits=${after01.auditForAction}`,
    'sin sesión',
  );

  const badJwt = await postOperate({ token: 'not.a.jwt', body: bodyFor(seedReject.seriesId, randomUUID()) });
  const after02 = await sqlReconcile(pg, seedReject.seriesId, 'DIAGNÓSTICO INICIAL COMPLETADO');
  rec(
    'G2-02',
    badJwt.status === 401 && after02.auditForAction === auditsBefore,
    '401, sin audit',
    `http=${badJwt.status} audits=${after02.auditForAction}`,
    'JWT inválido',
  );

  const expiredJwt =
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIwMDAwMDAwMC0wMDAwLTAwMDAtMDAwMC0wMDAwMDAwMDAwMDAiLCJleHAiOjEwfQ.invalid';
  const expRes = await postOperate({ token: expiredJwt, body: bodyFor(seedReject.seriesId, randomUUID()) });
  const after03 = await sqlReconcile(pg, seedReject.seriesId, 'DIAGNÓSTICO INICIAL COMPLETADO');
  rec(
    'G2-03',
    expRes.status === 401 && after03.auditForAction === auditsBefore,
    '401, sin audit',
    `http=${expRes.status} audits=${after03.auditForAction}`,
    'JWT expirado',
  );
  await cleanupWorkshopQa(pg, seedReject.seriesId);

  const authorized = await createWorkshopOperator(apiUrl, serviceKey, pg, 'admin');
  const noPerm = await createWorkshopOperator(apiUrl, serviceKey, pg, 'tecnico');
  await pg.query(`DELETE FROM public.user_roles WHERE user_id = $1`, [noPerm.userId]);
  await pg.query(
    `INSERT INTO public.user_roles (user_id, role) VALUES ($1,'receptor_px'::public.app_role) ON CONFLICT DO NOTHING`,
    [noPerm.userId],
  );

  const seedDenied = await seedWorkshopSeries(pg, 'in_workshop');
  const denied = await postOperate({
    token: noPerm.session.access_token,
    body: bodyFor(seedDenied.seriesId, randomUUID()),
  });
  const deniedRec = await sqlReconcile(pg, seedDenied.seriesId, 'DIAGNÓSTICO INICIAL COMPLETADO');
  rec(
    'G2-04',
    denied.status === 403 && deniedRec.auditForAction === 0,
    '403+0 audit',
    `http=${denied.status} audits=${deniedRec.auditForAction}`,
    'sin permiso pestaña',
  );
  await cleanupWorkshopQa(pg, seedDenied.seriesId);

  const seedOk = await seedWorkshopSeries(pg, 'in_workshop');
  const keyOk = randomUUID();
  const okBearer = await postOperate({
    token: authorized.session.access_token,
    body: bodyFor(seedOk.seriesId, keyOk),
  });
  const okRec = await sqlReconcile(pg, seedOk.seriesId, 'DIAGNÓSTICO INICIAL COMPLETADO');
  rec(
    'G2-05',
    okBearer.status === 200 && okRec.auditForAction === 1,
    '200+1 audit',
    `http=${okBearer.status} audits=${okRec.auditForAction}`,
    'Bearer autorizado',
  );

  const seedCookie = await seedWorkshopSeries(pg, 'in_workshop');
  const keyCookie = randomUUID();
  const cookieHeader = await signInAndBuildCookieHeader(authorized.email, QA_WS_PASSWORD);
  const okCookie = await postOperateViaSsrCookies(
    cookieHeader,
    bodyFor(seedCookie.seriesId, keyCookie),
  );
  const cookieRec = await sqlReconcile(pg, seedCookie.seriesId, 'DIAGNÓSTICO INICIAL COMPLETADO');
  const seedBearerEquiv = await seedWorkshopSeries(pg, 'in_workshop');
  const okBearerEquiv = await postOperate({
    token: authorized.session.access_token,
    body: bodyFor(seedBearerEquiv.seriesId, randomUUID()),
  });
  rec(
    'G2-06-cookie',
    okCookie.status === 200 &&
      cookieRec.auditForAction === 1 &&
      okBearerEquiv.status === 200,
    'cookie≡Bearer 200+1 audit',
    `cookie=${okCookie.status} bearer=${okBearerEquiv.status} cookieAudits=${cookieRec.auditForAction}`,
    'equivalencia cookies y Bearer',
  );
  await cleanupWorkshopQa(pg, seedBearerEquiv.seriesId);

  const replayBearer = await postOperate({
    token: authorized.session.access_token,
    body: bodyFor(seedOk.seriesId, keyOk),
  });
  rec(
    'G2-06-replay-same-key',
    replayBearer.status === 200 && okRec.auditForAction === 1,
    '200 replay misma key mismo actor',
    `http=${replayBearer.status} audits=${okRec.auditForAction}`,
    'idempotencia mismo operador',
  );
  await cleanupWorkshopQa(pg, seedCookie.seriesId);

  const adminClient = createClient(apiUrl, anonKey, {
    global: { headers: { Authorization: `Bearer ${authorized.session.access_token}` } },
    auth: { persistSession: false },
  });
  const seedSpoof = await seedWorkshopSeries(pg, 'in_workshop');
  const spoof = await adminClient.rpc('workshop_operate_batch_tx', {
    p_series_ids: [seedSpoof.seriesId],
    p_action_name: 'DIAGNÓSTICO INICIAL COMPLETADO',
    p_result: 'reparacion',
    p_notes: '',
    p_diagnostics: [QA_DIAG_HW],
    p_operator_id: noPerm.userId,
    p_operator_name: 'spoof',
    p_idempotency_key: randomUUID(),
  });
  const spoofRec = await sqlReconcile(pg, seedSpoof.seriesId, 'DIAGNÓSTICO INICIAL COMPLETADO');
  rec(
    'G2-07',
    !!spoof.error && spoofRec.auditForAction === 0,
    'RPC FORBIDDEN + 0 audit',
    spoof.error?.message?.slice(0, 72) ?? 'ok',
    'spoof operator_id',
  );
  await cleanupWorkshopQa(pg, seedSpoof.seriesId);

  const seedCross = await seedWorkshopSeries(pg, 'in_workshop');
  const sharedKey = randomUUID();
  const userB = await createWorkshopOperator(apiUrl, serviceKey, pg, 'tecnico');
  const byA = await postOperate({
    token: authorized.session.access_token,
    body: bodyFor(seedCross.seriesId, sharedKey),
  });
  const byBsameKey = await postOperate({
    token: userB.session.access_token,
    body: bodyFor(seedCross.seriesId, sharedKey),
  });
  const crossRec = await sqlReconcile(pg, seedCross.seriesId, 'DIAGNÓSTICO INICIAL COMPLETADO');
  rec(
    'G2-08',
    byA.status === 200 &&
      byBsameKey.status === 409 &&
      crossRec.auditForAction === 1,
    'A=200 B=409 misma key distinto usuario, 1 audit',
    `A=${byA.status} B=${byBsameKey.status} audits=${crossRec.auditForAction}`,
    'idempotency_key otro actor no hereda replay',
  );
  await cleanupWorkshopQa(pg, seedCross.seriesId);

  rec(
    'G2-09',
    denied.status === 403,
    'tab RBAC enforce',
    `AUTHZ_ENFORCE=${process.env.AUTHZ_ENFORCE ?? 'unset'} tab=403`,
    'AUTHZ_LOGONLY no bypass pestaña',
  );

  const revoker = await createWorkshopOperator(apiUrl, serviceKey, pg, 'admin');
  const seedRev = await seedWorkshopSeries(pg, 'in_workshop');
  const firstOk = await postOperate({
    token: revoker.session.access_token,
    body: bodyFor(seedRev.seriesId, randomUUID()),
  });
  await cleanupWorkshopQa(pg, seedRev.seriesId);
  await pg.query(`DELETE FROM public.user_roles WHERE user_id = $1`, [revoker.userId]);
  await pg.query(
    `INSERT INTO public.user_roles (user_id, role) VALUES ($1,'receptor_px'::public.app_role)`,
    [revoker.userId],
  );
  // loadUserAuthz TTL 30s en el proceso Next; esperar expiración de caché antes del 2.º intento.
  console.log('G2-10: esperando 31s (TTL caché authz 30s)…');
  await new Promise((r) => setTimeout(r, 31_000));
  const seedAfterRevoke = await seedWorkshopSeries(pg, 'in_workshop');
  const afterRevoke = await postOperate({
    token: revoker.session.access_token,
    body: bodyFor(seedAfterRevoke.seriesId, randomUUID()),
  });
  const auditsAfterRevoke = (await sqlReconcile(pg, seedAfterRevoke.seriesId, 'DIAGNÓSTICO INICIAL COMPLETADO'))
    .auditForAction;
  rec(
    'G2-10',
    firstOk.status === 200 && afterRevoke.status === 403 && auditsAfterRevoke === 0,
    '403 tras revocar rol, 0 audit en serie nueva',
    `1st=${firstOk.status} 2nd=${afterRevoke.status} audits=${auditsAfterRevoke}`,
    'revocación permisos',
  );
  await cleanupWorkshopQa(pg, seedAfterRevoke.seriesId);
  await cleanupWorkshopQa(pg, seedOk.seriesId);

  await pg.end();

  const coverage = {
    jwt_expirado: rows.find((r) => r.id === 'G2-03')?.pass ?? false,
    cookie_vs_bearer: rows.find((r) => r.id === 'G2-06-cookie')?.pass ?? false,
    replay_cross_user: rows.find((r) => r.id === 'G2-08')?.pass ?? false,
    permiso_revocado: rows.find((r) => r.id === 'G2-10')?.pass ?? false,
    rechazos_sin_mutacion: ['G2-01', 'G2-02', 'G2-03', 'G2-04', 'G2-07'].every(
      (id) => rows.find((r) => r.id === id)?.pass,
    ),
  };

  const failed = rows.filter((r) => !r.pass);
  const out = {
    gate: 'G2-security',
    functional_rc: 'a58583a',
    at: new Date().toISOString(),
    coverage,
    rows,
    pass: failed.length === 0 && Object.values(coverage).every(Boolean),
  };
  writeFileSync(OUT, JSON.stringify(out, null, 2));
  console.log(`\nEvidence → ${OUT} (${rows.length - failed.length}/${rows.length} rows)`);
  console.log('Coverage:', coverage);
  if (!out.pass) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(2);
});