/**
 * DSP-PERF-001 certificación completa (solo Supabase/API aislado).
 */
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createClient } from '@supabase/supabase-js';
import pg from 'pg';

const API = (process.env.LAB_GATE_E2E_BASE_URL ?? 'http://127.0.0.1:3001').replace(/\/$/, '');
const DB_URL =
  process.env.ISOLATED_DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54332/postgres';
const SUPA_URL = process.env.ISOLATED_SUPABASE_URL ?? 'http://127.0.0.1:54331';
const ANON = process.env.ISOLATED_SUPABASE_ANON_KEY ?? '';
const SERVICE = process.env.ISOLATED_SUPABASE_SERVICE_ROLE_KEY ?? '';

const OUT = join(process.cwd(), 'artifacts', 'dsp-perf-001-full-cert.json');
const SCALE_TAG = 'DSP-SCALE-';
const PERF_TAG = 'DSP-PERF-';

type Check = { id: string; pass: boolean; detail: string; ms?: number };
const checks: Check[] = [];

function record(id: string, pass: boolean, detail: string, ms?: number) {
  checks.push({ id, pass, detail, ms });
  console.log(`${pass ? 'PASS' : 'FAIL'} ${id}: ${detail}${ms != null ? ` (${ms.toFixed(1)}ms)` : ''}`);
}

function percentile(samples: number[], p: number): number {
  if (!samples.length) return 0;
  const s = [...samples].sort((a, b) => a - b);
  const i = Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1);
  return s[Math.max(0, i)]!;
}

async function loadQaJwt(): Promise<{ token: string; userId: string }> {
  const credPath = join(process.cwd(), '.local', 'qa-isolated-login.credentials');
  const text = readFileSync(credPath, 'utf8');
  const email = /^EMAIL=(.+)$/m.exec(text)?.[1]?.trim();
  const password = /^PASSWORD=(.+)$/m.exec(text)?.[1]?.trim();
  if (!email || !password || !ANON) {
    throw new Error('Missing QA credentials or ISOLATED_SUPABASE_ANON_KEY');
  }
  const auth = createClient(SUPA_URL, ANON, { auth: { persistSession: false } });
  const { data, error } = await auth.auth.signInWithPassword({ email, password });
  if (error || !data.session?.access_token || !data.user?.id) {
    throw new Error(error?.message ?? 'signIn failed');
  }
  return { token: data.session.access_token, userId: data.user.id };
}

async function apiGet(path: string, token: string, signal?: AbortSignal) {
  const t0 = performance.now();
  const res = await fetch(`${API}${path}`, {
    headers: { Authorization: `Bearer ${token}` },
    signal,
  });
  const body = await res.json().catch(() => ({}));
  return { res, body, ms: performance.now() - t0 };
}

async function bulkSeedDispatches(client: pg.Client, count: number, userId: string) {
  await client.query(`SELECT set_config('app.skip_dispatch_history_head_sync', '1', false)`);
  await client.query(`DELETE FROM public.dispatch_items WHERE dispatch_id IN (
    SELECT id FROM public.dispatches WHERE guide_number LIKE $1
  )`, [`${SCALE_TAG}%`]);
  await client.query(`DELETE FROM public.dispatches WHERE guide_number LIKE $1`, [`${SCALE_TAG}%`]);
  await client.query(`DELETE FROM public.dispatch_history_group_heads WHERE guide_key LIKE $1`, [
    `${SCALE_TAG.toUpperCase()}%`,
  ]);
  await client.query(
    `INSERT INTO public.dispatches (guide_number, dispatch_type, dispatched_by, dispatched_at)
     SELECT $1 || lpad(i::text, 6, '0'), 'massive'::public.dispatch_type, $2::uuid,
            timestamptz '2022-01-01' + (i || ' seconds')::interval
     FROM generate_series(1, $3) i`,
    [SCALE_TAG, userId, count],
  );
  await client.query(`SELECT set_config('app.skip_dispatch_history_head_sync', '0', false)`);
  await client.query(
    `INSERT INTO public.dispatch_history_group_heads (guide_key, guide_number, latest_at, primary_id, member_count)
     SELECT
       d.guide_key,
       max(d.guide_number) FILTER (WHERE d.guide_number IS NOT NULL AND trim(d.guide_number) <> ''),
       max(d.dispatched_at),
       (array_agg(d.id ORDER BY d.dispatched_at DESC, d.id DESC))[1],
       count(*)::integer
     FROM public.dispatches d
     WHERE d.guide_number LIKE $1
     GROUP BY d.guide_key
     ON CONFLICT (guide_key) DO UPDATE SET
       guide_number = EXCLUDED.guide_number,
       latest_at = EXCLUDED.latest_at,
       primary_id = EXCLUDED.primary_id,
       member_count = EXCLUDED.member_count,
       updated_at = now()`,
    [`${SCALE_TAG}%`],
  );
}

async function seedMega(
  client: pg.Client,
  guide: string,
  equipos: number,
  prefix: string,
  userId: string,
): Promise<string> {
  await client.query(
    `DELETE FROM public.dispatch_items WHERE dispatch_id IN (SELECT id FROM dispatches WHERE guide_number = $1)`,
    [guide],
  );
  await client.query(`DELETE FROM public.dispatches WHERE guide_number = $1`, [guide]);
  await client.query(`DELETE FROM public.series WHERE serial_number LIKE $1`, [`${prefix}%`]);
  const { rows } = await client.query<{ id: string }>(
    `INSERT INTO public.dispatches (guide_number, dispatch_type, dispatched_by, dispatched_at, notes)
     VALUES ($1, 'massive', $2, now(), 'mega seed') RETURNING id`,
    [guide, userId],
  );
  const dispatchId = rows[0]!.id;
  await client.query(
    `INSERT INTO public.series (serial_number, serial_normalized, current_status, material, valuation)
     SELECT $1 || lpad(i::text, 6, '0'),
            public.normalize_equipment_serial($1 || lpad(i::text, 6, '0')),
            'in_dispatch_warehouse', 'PLASTIC', 'VAL'
     FROM generate_series(0, $2 - 1) i`,
    [prefix, equipos],
  );
  await client.query(
    `INSERT INTO public.dispatch_items (dispatch_id, series_id)
     SELECT $1::uuid, s.id FROM public.series s WHERE s.serial_number LIKE $2 || '%'`,
    [dispatchId, prefix],
  );
  return dispatchId;
}

async function rpcList(client: pg.Client, limit = 25) {
  const t0 = performance.now();
  await client.query(`SELECT public.list_despacho_history_groups_page($1, NULL, NULL)`, [limit]);
  return performance.now() - t0;
}

async function main() {
  mkdirSync(join(process.cwd(), 'artifacts'), { recursive: true });
  const pgClient = new pg.Client({ connectionString: DB_URL });
  await pgClient.connect();

  let verdict: 'READY_FOR_INDEPENDENT_VALIDATION' | 'FAIL' | 'BLOCKED' = 'FAIL';
  const blockers: string[] = [];

  try {
    const { token, userId } = await loadQaJwt();
    await pgClient.query(`SELECT set_config('app.skip_dispatch_history_head_sync', '1', false)`);
    await pgClient.query(
      `DELETE FROM public.dispatch_items WHERE dispatch_id IN (
         SELECT id FROM public.dispatches WHERE guide_number LIKE $1
       )`,
      [`${SCALE_TAG}%`],
    );
    await pgClient.query(`DELETE FROM public.dispatches WHERE guide_number LIKE $1`, [`${SCALE_TAG}%`]);
    await pgClient.query(`DELETE FROM public.dispatch_history_group_heads WHERE guide_key LIKE $1`, [
      `${SCALE_TAG.toUpperCase()}%`,
    ]);
    await pgClient.query(`SELECT set_config('app.skip_dispatch_history_head_sync', '0', false)`);
    await pgClient.query('ANALYZE public.dispatches');
    await pgClient.query('ANALYZE public.dispatch_history_group_heads');
    await pgClient.query(
      `INSERT INTO public.user_roles (user_id, role) VALUES ($1, 'bodega'::public.app_role)
       ON CONFLICT (user_id, role) DO NOTHING`,
      [userId],
    );

    // --- API / seguridad / reimpresión (antes de seed 50k) ---
    const id800 = await seedMega(pgClient, `${PERF_TAG}MEGA-800`, 800, 'DSPRP800', userId);
    const id1000 = await seedMega(pgClient, `${PERF_TAG}MEGA-1000`, 1000, 'DSPRP1K', userId);

    const h1 = await apiGet('/api/v1/despacho/history?pageSize=25', token);
    record('T01-API-LIST-JWT', h1.res.status === 200 && Array.isArray(h1.body.items), `HTTP ${h1.res.status}`, h1.ms);

    for (const [label, id, expect] of [
      ['T10-REPRINT-800', id800, 800],
      ['REPRINT-1000', id1000, 1000],
    ] as const) {
      const rp = await apiGet(`/api/v1/despacho/history/${id}/reprint`, token);
      const count = (rp.body as { equipos_count?: number }).equipos_count ?? 0;
      const items = (rp.body as { items?: unknown[] }).items?.length ?? 0;
      record(
        label,
        rp.res.status === 200 && count === expect && items === expect,
        `equipos=${count} items=${items} err=${(rp.body as { error?: string }).error ?? ''}`,
        rp.ms,
      );
      record(`${label}-P95-TARGET`, rp.ms <= 3000, `duration ${rp.ms.toFixed(0)}ms`, rp.ms);
    }

    const rp1 = await apiGet(`/api/v1/despacho/history/${id800}/reprint`, token);
    const rp2 = await apiGet(`/api/v1/despacho/history/${id800}/reprint`, token);
    const ids1 = ((rp1.body as { items?: { id: string }[] }).items ?? []).map((x) => x.id);
    const ids2 = ((rp2.body as { items?: { id: string }[] }).items ?? []).map((x) => x.id);
    record('REPRINT-ORDER-STABLE', ids1.length === ids2.length && ids1.every((v, i) => v === ids2[i]), `len=${ids1.length}`);

    const { rows: histRows } = await pgClient.query<{ serial_number: string }>(
      `SELECT serial_number FROM series WHERE serial_number = 'DSPRP800000000' LIMIT 1`,
    );
    if (histRows[0]) {
      const targetSerial = histRows[0].serial_number;
      const pickMat = (body: unknown) =>
        (body as { items?: { serial_number?: string; material?: string }[] }).items?.find(
          (it) => it.serial_number === targetSerial,
        )?.material;
      const before = await apiGet(`/api/v1/despacho/history/${id800}/reprint`, token);
      const matBefore = pickMat(before.body);
      await pgClient.query(`UPDATE series SET material = 'MUTATED-HIST' WHERE serial_number = $1`, [
        targetSerial,
      ]);
      const after = await apiGet(`/api/v1/despacho/history/${id800}/reprint`, token);
      const matAfter = pickMat(after.body);
      record(
        'T19-HIST-MUTABLE',
        matBefore !== matAfter && matAfter === 'MUTATED-HIST',
        `material ${matBefore} -> ${matAfter} (DSP-HIST-001)`,
      );
    }

    // T13 prep: user sin bodega
    const deniedId = 'c1000000-0000-4000-8000-00000000deny';
    const admin = createClient(SUPA_URL, SERVICE, { auth: { persistSession: false } });
    const { data: deniedUser } = await admin.auth.admin.listUsers();
    let noRoleUserId = deniedUser?.users?.find((u) => u.email === 'dsp-deny@isolated.test')?.id;
    if (!noRoleUserId) {
      const { data: created } = await admin.auth.admin.createUser({
        email: 'dsp-deny@isolated.test',
        password: 'Deny-Isolated-Test-12!',
        email_confirm: true,
      });
      noRoleUserId = created.user?.id;
    }
    if (noRoleUserId) {
      await pgClient.query(`DELETE FROM public.user_roles WHERE user_id = $1`, [noRoleUserId]);
    }

    // Escalabilidad
    const scaleResults: Record<string, { p50: number; p95: number; p99: number; n: number }> = {};
    for (const n of [1000, 10000, 50000]) {
      console.log(`\n--- Scale seed ${n} ---`);
      const tSeed = performance.now();
      await bulkSeedDispatches(pgClient, n, userId);
      await pgClient.query('ANALYZE public.dispatches');
      record(`SCALE-SEED-${n}`, true, `seeded`, performance.now() - tSeed);

      await pgClient.query(`SELECT set_config('request.jwt.claims', $1, false)`, [
        JSON.stringify({ sub: userId, role: 'service_role' }),
      ]);
      const samples: number[] = [];
      for (let i = 0; i < 15; i += 1) samples.push(await rpcList(pgClient, 25));
      const stats = { p50: percentile(samples, 50), p95: percentile(samples, 95), p99: percentile(samples, 99), n };
      scaleResults[String(n)] = stats;
      record(
        `SCALE-LIST-${n}`,
        stats.p95 <= 1000,
        `p95=${stats.p95.toFixed(1)}ms p50=${stats.p50.toFixed(1)}ms`,
        stats.p95,
      );

      if (n === 50000) {
        const explain = await pgClient.query(
          `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
           SELECT count(*)::bigint
           FROM public.dispatch_history_group_heads h
           WHERE EXISTS (
             SELECT 1 FROM public.dispatches d
             WHERE d.guide_key = h.guide_key AND d.guide_number LIKE 'DSP-SCALE-%'
           )`,
        );
        const root = explain.rows[0]?.['QUERY PLAN']?.[0];
        record(
          'EXPLAIN-GROUP-GUIDE-KEY-50K',
          Boolean(root),
          `ExecutionTime=${root?.['Execution Time'] ?? '?'}ms PlanRows=${root?.Plan?.['Plan Rows'] ?? '?'}`,
        );
      }
    }

    await pgClient.query('ANALYZE public.dispatch_history_group_heads');
    await pgClient.query('ANALYZE public.dispatches');

    // Concurrencia (SQL RPC, conexiones independientes)
    for (const c of [5, 10, 20]) {
      const workers = Array.from({ length: c }, async () => {
        const c2 = new pg.Client({ connectionString: DB_URL });
        await c2.connect();
        await c2.query(`SELECT set_config('request.jwt.claims', $1, false)`, [
          JSON.stringify({ sub: userId, role: 'service_role' }),
        ]);
        try {
          return await rpcList(c2, 25);
        } finally {
          await c2.end();
        }
      });
      const t0 = performance.now();
      const results = await Promise.all(workers);
      const wall = performance.now() - t0;
      const p95 = percentile(results, 95);
      record(`CONCURRENCY-${c}`, p95 <= 1500, `wall=${wall.toFixed(0)}ms p95=${p95.toFixed(1)}ms`, p95);
    }

    if (noRoleUserId) {
      const denyAuth = createClient(SUPA_URL, ANON, { auth: { persistSession: false } });
      const { data: denySession } = await denyAuth.auth.signInWithPassword({
        email: 'dsp-deny@isolated.test',
        password: 'Deny-Isolated-Test-12!',
      });
      const denyToken = denySession.session?.access_token;
      if (denyToken) {
        const denied = await apiGet('/api/v1/despacho/history?pageSize=25', denyToken);
        record('T13-NO-ROLE', denied.res.status === 403 || denied.res.status === 401, `HTTP ${denied.res.status}`);
      }
    }

    const badCursor = await apiGet(
      '/api/v1/despacho/history?pageSize=25&cursor=not-valid',
      token,
    );
    record('T15-BAD-CURSOR', badCursor.res.status === 400, `HTTP ${badCursor.res.status}`);

    // Rollback + re-apply (sin carga SCALE para no false-positive por timeout)
    await pgClient.query(`SELECT set_config('app.skip_dispatch_history_head_sync', '1', false)`);
    await pgClient.query(`DELETE FROM public.dispatch_items WHERE dispatch_id IN (
      SELECT id FROM public.dispatches WHERE guide_number LIKE $1
    )`, [`${SCALE_TAG}%`]);
    await pgClient.query(`DELETE FROM public.dispatches WHERE guide_number LIKE $1`, [`${SCALE_TAG}%`]);
    await pgClient.query(`DELETE FROM public.dispatch_history_group_heads WHERE guide_key LIKE $1`, [
      `${SCALE_TAG.toUpperCase()}%`,
    ]);
    await pgClient.query(`SELECT set_config('app.skip_dispatch_history_head_sync', '0', false)`);
    await pgClient.query('ANALYZE public.dispatch_history_group_heads');

    const rollbackSql = readFileSync(
      join(process.cwd(), 'supabase', 'rollbacks', '327_329_dsp_perf_rollback.sql'),
      'utf8',
    );
    await pgClient.query(rollbackSql);
    const broken = await apiGet('/api/v1/despacho/history?pageSize=25', token);
    record('ROLLBACK-API', broken.res.status === 503, `HTTP ${broken.res.status} tras rollback`);

    for (const file of [
      '327_dsp_perf_dispatch_history.sql',
      '328_dsp_perf_history_group_pagination.sql',
      '329_dsp_perf_search_brands_models.sql',
      '330_dsp_perf_list_work_mem.sql',
      '331_dsp_perf_history_grants_authenticated.sql',
      '332_dsp_perf_history_group_heads.sql',
    ]) {
      const sql = readFileSync(join(process.cwd(), 'supabase', 'migrations', file), 'utf8');
      await pgClient.query(sql);
    }
    for (const v of ['327', '328', '329', '330', '331', '332']) {
      await pgClient.query(
        `INSERT INTO supabase_migrations.schema_migrations (version) VALUES ($1) ON CONFLICT DO NOTHING`,
        [v],
      );
    }
    const restored = await apiGet('/api/v1/despacho/history?pageSize=25', token);
    record(
      'ROLLBACK-RESTORE',
      restored.res.status === 200,
      `HTTP ${restored.res.status} tras re-aplicar 327-332 err=${(restored.body as { error?: string }).error ?? ''}`,
    );

    const failed = checks.filter((c) => !c.pass);
    if (failed.length === 0) verdict = 'READY_FOR_INDEPENDENT_VALIDATION';
    else if (failed.some((f) => f.id.startsWith('BLOCK'))) verdict = 'BLOCKED';
    else verdict = 'FAIL';

    writeFileSync(
      OUT,
      JSON.stringify(
        {
          at: new Date().toISOString(),
          verdict,
          blockers,
          scaleResults,
          checks,
        },
        null,
        2,
      ),
      'utf8',
    );
    console.log(`\nVerdict: ${verdict}`);
    console.log(`Wrote ${OUT}`);
    if (verdict !== 'READY_FOR_INDEPENDENT_VALIDATION') process.exitCode = 1;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/ECONNREFUSED|fetch failed/i.test(msg)) {
      blockers.push(`API no disponible en ${API} — ejecutar npm run dev:isolated`);
      verdict = 'BLOCKED';
    } else {
      verdict = 'BLOCKED';
      blockers.push(msg);
    }
    writeFileSync(OUT, JSON.stringify({ verdict, blockers, checks }, null, 2), 'utf8');
    console.error(msg);
    process.exit(1);
  } finally {
    await pgClient.end();
  }
}

main();