/**
 * DSP-PERF-001 — certificación en Supabase aislado (127.0.0.1:54332 / API 54331).
 * Seed + EXPLAIN + keyset + búsqueda + conteos reimpresión. Escribe JSON de evidencia.
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';

const DB = {
  host: '127.0.0.1',
  port: Number(process.env.ISOLATED_DB_PORT ?? 54332),
  user: 'postgres',
  password: process.env.ISOLATED_DB_PASSWORD ?? 'postgres',
  database: 'postgres',
};

const BODEGA_USER =
  process.env.DSP_PERF_BODEGA_USER ?? 'b0f8b1b1-9b82-42f5-b37c-5b0ec7a3ea7f';
const OUT_JSON = join(process.cwd(), 'artifacts', 'dsp-perf-001-isolated.json');
const OUT_MD = join(process.cwd(), 'docs', 'audits', 'DSP-PERF-001-PERFORMANCE-EVIDENCE.md');

type Json = Record<string, unknown>;

/** SQL directo: app_assert + RLS como service_role (bench). RLS JWT aparte vía API. */
async function setServiceJwtForRpc(client: pg.Client) {
  await client.query(`RESET ROLE`);
  await client.query(`SELECT set_config('request.jwt.claims', $1, false)`, [
    JSON.stringify({ sub: BODEGA_USER, role: 'service_role' }),
  ]);
}

async function ensureBodegaUser(client: pg.Client) {
  await client.query(
    `INSERT INTO public.user_roles (user_id, role)
     VALUES ($1, 'bodega'::public.app_role)
     ON CONFLICT (user_id, role) DO NOTHING`,
    [BODEGA_USER],
  );
}

async function resetDspFixture(client: pg.Client) {
  await client.query(`DELETE FROM public.dispatch_items WHERE dispatch_id IN (
    SELECT id FROM public.dispatches WHERE guide_number LIKE 'DSP-PERF-%'
  )`);
  await client.query(`DELETE FROM public.dispatches WHERE guide_number LIKE 'DSP-PERF-%'`);
  await client.query(`DELETE FROM public.series WHERE serial_number LIKE 'DSPPERF%'`);
}

async function seedDispatchWithItems(
  client: pg.Client,
  opts: {
    guide: string;
    equipos: number;
    extraHeaders?: number;
    serialPrefix: string;
  },
): Promise<{ dispatchIds: string[]; targetSerialNorm: string | null }> {
  const dispatchIds: string[] = [];
  const headers = 1 + (opts.extraHeaders ?? 0);
  for (let h = 0; h < headers; h += 1) {
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO public.dispatches (guide_number, dispatch_type, dispatched_by, dispatched_at, notes)
       VALUES ($1, 'massive', $2, now() - ($3 || ' hours')::interval, $4)
       RETURNING id`,
      [opts.guide, BODEGA_USER, String(h + 1), `DSP-PERF seed header ${h}`],
    );
    dispatchIds.push(rows[0]!.id);
  }

  let targetSerialNorm: string | null = null;
  const primaryDispatchId = dispatchIds[0]!;

  for (let i = 0; i < opts.equipos; i += 1) {
    const serial = `${opts.serialPrefix}${String(i).padStart(6, '0')}`;
    const { rows: srows } = await client.query<{ id: string; serial_normalized: string }>(
      `INSERT INTO public.series (
         serial_number, serial_normalized, current_status, material, valuation
       )
       VALUES ($1, public.normalize_equipment_serial($1), 'in_dispatch_warehouse', 'PLASTIC', 'VAL')
       RETURNING id, serial_normalized`,
      [serial],
    );
    const seriesId = srows[0]!.id;
    if (i === 799) targetSerialNorm = srows[0]!.serial_normalized;
    await client.query(
      `INSERT INTO public.dispatch_items (dispatch_id, series_id) VALUES ($1, $2)`,
      [primaryDispatchId, seriesId],
    );
  }

  return { dispatchIds, targetSerialNorm };
}

function percentile(samples: number[], p: number): number {
  if (!samples.length) return 0;
  const sorted = [...samples].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, idx)]!;
}

async function timeRpc(
  client: pg.Client,
  fn: () => Promise<void>,
  runs: number,
): Promise<{ p50: number; p95: number; p99: number; samples: number[] }> {
  const samples: number[] = [];
  for (let i = 0; i < runs; i += 1) {
    const t0 = performance.now();
    await fn();
    samples.push(performance.now() - t0);
  }
  return { p50: percentile(samples, 50), p95: percentile(samples, 95), p99: percentile(samples, 99), samples };
}

async function main() {
  const client = new pg.Client(DB);
  await client.connect();
  const evidence: Json = {
    at: new Date().toISOString(),
    db: { host: DB.host, port: DB.port },
    phases: {} as Json,
  };

  try {
    const { rows: mig } = await client.query(
      `SELECT version FROM supabase_migrations.schema_migrations
       WHERE version IN ('327', '328') ORDER BY version`,
    );
    if (mig.length < 2) {
      throw new Error('Migrations 327/328 not applied on isolated DB.');
    }

    await ensureBodegaUser(client);
    await resetDspFixture(client);

    const volumeGuides: string[] = [];
    for (let g = 0; g < 120; g += 1) {
      const guide = `DSP-PERF-VOL-${String(g).padStart(5, '0')}`;
      volumeGuides.push(guide);
      await seedDispatchWithItems(client, {
        guide,
        equipos: g % 5 === 0 ? 3 : 1,
        serialPrefix: `DSPPERFV${String(g).padStart(3, '0')}`,
      });
    }

    const mega = await seedDispatchWithItems(client, {
      guide: 'DSP-PERF-MEGA-800',
      equipos: 800,
      extraHeaders: 1,
      serialPrefix: 'DSPPERF800',
    });

    const old = await seedDispatchWithItems(client, {
      guide: 'DSP-PERF-OLD-001',
      equipos: 5,
      serialPrefix: 'DSPPERFOLD',
    });
    await client.query(
      `UPDATE public.dispatches SET dispatched_at = now() - interval '400 days'
       WHERE id = ANY ($1::uuid[])`,
      [old.dispatchIds],
    );

    await setServiceJwtForRpc(client);

    const explainList = await client.query(
      `EXPLAIN (ANALYZE, BUFFERS, FORMAT TEXT)
       SELECT public.list_despacho_history_groups_page(25, NULL, NULL)`,
    );
    const explainSearch = mega.targetSerialNorm
      ? await client.query(
          `EXPLAIN (ANALYZE, BUFFERS, FORMAT TEXT)
           SELECT public.search_despacho_history_groups($1, 25, NULL, NULL)`,
          [mega.targetSerialNorm],
        )
      : null;

    evidence.phases = {
      explain: {
        list_first_page: explainList.rows.map((r) => r['QUERY PLAN']).join('\n'),
        search_serial_800: explainSearch
          ? explainSearch.rows.map((r) => r['QUERY PLAN']).join('\n')
          : null,
      },
    };

    const allIds = new Set<string>();
    let cursorAt: string | null = null;
    let cursorId: string | null = null;
    let pages = 0;
    let hasMore = true;
    while (hasMore && pages < 20) {
      const { rows } = await client.query<{ list_despacho_history_groups_page: unknown }>(
        `SELECT public.list_despacho_history_groups_page(25, $1::timestamptz, $2::uuid)`,
        [cursorAt, cursorId],
      );
      const payload = rows[0]!.list_despacho_history_groups_page as {
        items?: { id: string }[];
        has_more?: boolean;
        next_cursor?: { at?: string; id?: string } | null;
      };
      for (const it of payload.items ?? []) {
        if (allIds.has(it.id)) {
          throw new Error(`Duplicate group id on page ${pages}: ${it.id}`);
        }
        allIds.add(it.id);
      }
      hasMore = Boolean(payload.has_more);
      const nc = payload.next_cursor;
      cursorAt = nc?.at ?? null;
      cursorId = nc?.id ?? null;
      pages += 1;
      if (!hasMore) break;
      if (!cursorAt || !cursorId) break;
    }

    const { rows: oldSearch } = await client.query(
      `SELECT public.search_despacho_history_groups('DSP-PERF-OLD-001', 10, NULL, NULL) AS r`,
    );
    const oldHit = (oldSearch[0]?.r as { items?: unknown[] })?.items?.length ?? 0;

    const { rows: megaSearch } = await client.query(
      `SELECT public.search_despacho_history_groups($1, 10, NULL, NULL) AS r`,
      [mega.targetSerialNorm],
    );
    const megaHit = (megaSearch[0]?.r as { items?: unknown[] })?.items?.length ?? 0;

    const { rows: equipRows } = await client.query<{ c: number }>(
      `SELECT count(DISTINCT coalesce(s.service_order_id::text, di.series_id::text))::int AS c
       FROM public.dispatch_items di
       JOIN public.series s ON s.id = di.series_id
       WHERE di.dispatch_id = $1::uuid`,
      [mega.dispatchIds[0]],
    );
    const equipSql = equipRows[0]?.c ?? 0;

    const listTimings = await timeRpc(
      client,
      async () => {
        await client.query(`SELECT public.list_despacho_history_groups_page(25, NULL, NULL)`);
      },
      30,
    );
    const pageTimings = await timeRpc(
      client,
      async () => {
        await client.query(
          `SELECT public.list_despacho_history_groups_page(25, now() - interval '10 days', $1::uuid)`,
          [mega.dispatchIds[0]],
        );
      },
      30,
    );
    const searchTimings = mega.targetSerialNorm
      ? await timeRpc(
          client,
          async () => {
            await client.query(`SELECT public.search_despacho_history_groups($1, 25, NULL, NULL)`, [
              mega.targetSerialNorm,
            ]);
          },
          30,
        )
      : null;

    evidence.results = {
      keyset_pages_walked: pages,
      keyset_unique_groups: allIds.size,
      search_old_guide_hits: oldHit,
      search_mega_serial_800_hits: megaHit,
      mega_equipos_sql_count: equipSql,
      timings_ms: {
        list_first_page: listTimings,
        list_cursor_page: pageTimings,
        search_serial: searchTimings,
      },
      targets: {
        list_p95_le_1000: listTimings.p95 <= 1000,
        page_p95_le_800: pageTimings.p95 <= 800,
        search_p95_le_500: searchTimings ? searchTimings.p95 <= 500 : null,
        mega_equipos_800: equipSql === 800,
        old_guide_found: oldHit >= 1,
        serial_800_found: megaHit >= 1,
      },
    };

    mkdirSync(join(process.cwd(), 'artifacts'), { recursive: true });
    writeFileSync(OUT_JSON, JSON.stringify(evidence, null, 2), 'utf8');

    const md = `# DSP-PERF-001 — Evidencia de rendimiento (aislado)

Generado: ${evidence.at}

## Entorno

- DB: \`${DB.host}:${DB.port}\`
- Migraciones: 327, 328 aplicadas
- Muestra seed: 120 guías + mega 800 equipos (2 cabeceras) + guía antigua 400 días

## Objetivos (local aislado)

| Métrica | p50 ms | p95 ms | p99 ms | Objetivo | OK |
|---------|--------|--------|--------|----------|-----|
| Listado página 1 | ${listTimings.p50.toFixed(1)} | ${listTimings.p95.toFixed(1)} | ${listTimings.p99.toFixed(1)} | p95 ≤ 1000 | ${listTimings.p95 <= 1000 ? '✓' : '✗'} |
| Página con cursor | ${pageTimings.p50.toFixed(1)} | ${pageTimings.p95.toFixed(1)} | ${pageTimings.p99.toFixed(1)} | p95 ≤ 800 | ${pageTimings.p95 <= 800 ? '✓' : '✗'} |
| Búsqueda serial pos 800 | ${searchTimings?.p50.toFixed(1) ?? 'n/a'} | ${searchTimings?.p95.toFixed(1) ?? 'n/a'} | ${searchTimings?.p99.toFixed(1) ?? 'n/a'} | p95 ≤ 500 | ${searchTimings ? (searchTimings.p95 <= 500 ? '✓' : '✗') : 'n/a'} |

## Funcional (T03–T05 extracto)

- Grupos únicos recorridos keyset: **${allIds.size}** (${pages} páginas)
- Guía antigua DSP-PERF-OLD-001: **${oldHit}** hit(s)
- Serial equipo #800: **${megaHit}** hit(s); SQL equipos mega: **${equipSql}** (esperado 800)

## EXPLAIN list (primeras líneas)

\`\`\`
${String((evidence.phases as Json).explain ? ((evidence.phases as { explain: { list_first_page: string } }).explain.list_first_page.split('\n').slice(0, 25).join('\n')) : '')}
\`\`\`

JSON completo: \`artifacts/dsp-perf-001-isolated.json\`
`;
    writeFileSync(OUT_MD, md, 'utf8');
    console.log(`Wrote ${OUT_JSON}`);
    console.log(`Wrote ${OUT_MD}`);
    console.log(JSON.stringify(evidence.results, null, 2));

    const t = (evidence.results as { targets: Record<string, boolean> }).targets;
    const failed = Object.entries(t).filter(([, v]) => v === false);
    if (failed.length) {
      process.exitCode = 1;
      console.error('FAILED targets:', failed.map(([k]) => k).join(', '));
    }
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});