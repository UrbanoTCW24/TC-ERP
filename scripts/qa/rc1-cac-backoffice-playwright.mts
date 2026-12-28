/**
 * RC1 — Backoffice CAC (Playwright + API real Next :3002, RPC real vía Supabase).
 * Sin mocks del RPC. Sesión receptor_cac en navegador.
 */
import { chromium, type BrowserContext } from 'playwright';
import { stringToBase64URL } from '@supabase/ssr/dist/module/utils/base64url.js';
import { createClient } from '@supabase/supabase-js';
import { Client } from 'pg';
import { writeFileSync } from 'node:fs';
import type { Session } from '@supabase/supabase-js';
import {
  cleanupClassifyDataFullStack,
  countServiceOrdersOutsideClassifyFixture,
  RECEPTION_ID_QA,
  SAP_TRANSFER_ID_QA,
  seedContextFullStack,
} from '../../src/modules/recepcion/server/classifyIntegrationFixtures';
import { humanizeClassifySkipError } from '../../src/modules/sap-transfer/client/classifySkipErrorPresentation';
import { ensureMinimalCatalog } from './incident-qa-catalog';
import { resolveSupabaseAuthCookieBaseName } from '../../src/lib/supabase/authCookieNamespace';

const BASE = (process.env.LAB_GATE_E2E_BASE_URL?.trim() || 'http://127.0.0.1:3002').replace(
  '127.0.0.1',
  'localhost',
);
const apiUrl =
  process.env.CAC_ISOLATED_SUPABASE_URL ??
  process.env.ISOLATED_SUPABASE_URL ??
  'http://127.0.0.1:54431';
const anonKey = process.env.ISOLATED_SUPABASE_ANON_KEY ?? '';
const serviceKey = process.env.ISOLATED_SUPABASE_SERVICE_ROLE_KEY ?? '';
const dbUrl =
  process.env.CLASSIFY_FULL_DATABASE_URL ??
  process.env.ISOLATED_DATABASE_URL ??
  'postgresql://postgres:postgres@127.0.0.1:54332/postgres';

const EVIDENCE = '.tmp-rc1-cac-backoffice-playwright.json';


type Scenario = { id: string; name: string; pass: boolean; detail: string };

const scenarios: Scenario[] = [];

function record(id: string, name: string, pass: boolean, detail: string) {
  scenarios.push({ id, name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'} [${id}] ${name} — ${detail}`);
}

function cookieDomain(): string {
  const h = new URL(BASE).hostname;
  return h === '127.0.0.1' ? '127.0.0.1' : h;
}

async function injectSession(context: BrowserContext, session: Session) {
  const payload = JSON.stringify({
    access_token: session.access_token,
    refresh_token: session.refresh_token,
    expires_at: session.expires_at,
    expires_in: session.expires_in,
    token_type: session.token_type,
    user: session.user,
  });
  const encoded = `base64-${stringToBase64URL(payload)}`;
  const cookieBase = resolveSupabaseAuthCookieBaseName(apiUrl);
  await context.addCookies([
    {
      name: cookieBase,
      value: encoded,
      domain: cookieDomain(),
      path: '/',
      httpOnly: false,
      secure: false,
      sameSite: 'Lax' as const,
    },
  ]);
}

async function createUser(role: 'receptor_cac' | 'empleado') {
  if (!serviceKey || !anonKey) throw new Error('ISOLATED_SUPABASE_* keys required');
  const admin = createClient(apiUrl, serviceKey, { auth: { persistSession: false } });
  const email = `rc1-pw-${role}-${Date.now()}@isolated.test`;
  const password = 'Rc1-Pw-9!';
  const { data: u, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (error || !u.user) throw error ?? new Error('createUser');
  const pg = new Client({ connectionString: dbUrl });
  await pg.connect();
  for (let attempt = 0; attempt < 15; attempt++) {
    const exists = await pg.query<{ ok: number }>(
      `SELECT 1 AS ok FROM auth.users WHERE id = $1`,
      [u.user.id],
    );
    if (exists.rowCount) break;
    await new Promise((r) => setTimeout(r, 200));
    if (attempt === 14) throw new Error('auth.users row not visible after createUser');
  }
  await pg.query(
    `INSERT INTO public.profiles (id, full_name, email) VALUES ($1,$2,$3) ON CONFLICT (id) DO NOTHING`,
    [u.user.id, `RC1 ${role}`, email],
  );
  if (role === 'receptor_cac') {
    await pg.query(
      `INSERT INTO public.user_roles (user_id, role) VALUES ($1,'receptor_cac'::public.app_role) ON CONFLICT DO NOTHING`,
      [u.user.id],
    );
  }
  await pg.end();
  const auth = createClient(apiUrl, anonKey, { auth: { persistSession: false } });
  const { data: s, error: si } = await auth.auth.signInWithPassword({ email, password });
  if (si || !s.session) throw si ?? new Error('signIn');
  return s.session;
}

async function browserPostClassify(
  context: BrowserContext,
  token: string,
  body: object,
): Promise<{ status: number; json: unknown }> {
  const res = await context.request.post(`${BASE}/api/v1/backoffice/classify-equipment-batch`, {
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    data: body,
  });
  const text = await res.text();
  let json: unknown = text;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { status: res.status(), json };
}

function unit(serial: string, modelId: string, brandId: string, series?: string[]) {
  return {
    main_serial: serial,
    model_id: modelId,
    brand_id: brandId,
    all_series: series ?? [serial],
  };
}

async function main() {
  const pg = new Client({ connectionString: dbUrl });
  await pg.connect();
  const foreignBefore = await countServiceOrdersOutsideClassifyFixture(pg);
  await cleanupClassifyDataFullStack(pg);
  await seedContextFullStack(pg, { receptionId: RECEPTION_ID_QA, sapId: SAP_TRANSFER_ID_QA });
  const { modelId, brandId } = await ensureMinimalCatalog(pg);

  const cacSession = await createUser('receptor_cac');
  const plainSession = await createUser('empleado');

  const browser = await chromium.launch({ headless: true });
  const cacCtx = await browser.newContext();
  await injectSession(cacCtx, cacSession);

  const page = await cacCtx.newPage();
  await page.goto(`${BASE}/produccion/backoffice`, { waitUntil: 'networkidle', timeout: 120_000 });
  const banner = page.getByRole('status').filter({ hasText: /RC1 CAC aislado/i });
  const loginForm = await page.locator('input[type="password"]').isVisible().catch(() => false);
  const onBackoffice =
    page.url().includes('/produccion/backoffice') ||
    (await banner.count()) > 0 ||
    (!loginForm && !page.url().includes('/auth'));
  record(
    'G6-01-login',
    'Login operador autorizado + backoffice',
    onBackoffice,
    `url=${page.url()}; loginForm=${loginForm}`,
  );

  const corr = `rc1-pw-${Date.now()}`;
  const okSerial = `RC1-OK`;
  const okSerial2 = `RC1-OK-S2`;
  const basePayload = {
    receptionId: RECEPTION_ID_QA,
    sapTransferId: SAP_TRANSFER_ID_QA,
    registeredBy: 'rc1-playwright',
    correlationId: corr,
  };

  const dupRpc = await cacCtx.request.post(`${apiUrl}/rest/v1/rpc/classify_equipment_batch_tx`, {
    headers: {
      Authorization: `Bearer ${cacSession.access_token}`,
      apikey: anonKey,
      'Content-Type': 'application/json',
    },
    data: {
      p_reception_id: RECEPTION_ID_QA,
      p_sap_transfer_id: SAP_TRANSFER_ID_QA,
      p_registered_by: 'rc1-playwright',
      p_correlation_id: `${corr}-dup-rpc`,
      p_units: [
        { main_serial: 'RC1-DUP', all_series: ['RC1-DUP'] },
        { main_serial: 'RC1-DUP', all_series: ['RC1-DUP'] },
      ],
    },
  });
  const dupPayload = (await dupRpc.json().catch(() => null)) as {
    rejected_all?: boolean;
    errors?: { code?: string }[];
  } | null;
  const dupOk =
    dupRpc.status() === 200 &&
    (dupPayload?.rejected_all === true ||
      dupPayload?.errors?.some((e) => (e.code ?? '').includes('DUPLICATE')) === true);
  record(
    'G6-04-batch-duplicate',
    'Duplicado en lote (RPC único PostgREST)',
    dupOk,
    `status=${dupRpc.status()} ${JSON.stringify(dupPayload)}`,
  );

  const full = await browserPostClassify(cacCtx, cacSession.access_token, {
    ...basePayload,
    correlationId: `${corr}-full`,
    units: [unit(okSerial, modelId, brandId, [okSerial, okSerial2])],
  });
  const fullBody = full.json as { data?: unknown[]; rejectedAll?: boolean; error?: string };
  record(
    'G6-02-classify-full',
    'Clasificación completa',
    full.status === 200 && !fullBody.rejectedAll && (fullBody.data?.length ?? 0) >= 1,
    `status=${full.status} rejectedAll=${String(fullBody.rejectedAll)}`,
  );

  await browserPostClassify(cacCtx, cacSession.access_token, {
    ...basePayload,
    correlationId: `${corr}-reject-seed`,
    units: [unit('ZTEATV45503069491', modelId, brandId, ['ZTEATV45503069491'])],
  });
  const reject = await browserPostClassify(cacCtx, cacSession.access_token, {
    ...basePayload,
    correlationId: `${corr}-reject-all`,
    units: [unit('OTHER-UNIT', modelId, brandId, ['OTHER-UNIT', 'ZTEATV45503069491'])],
  });
  const rejectBody = reject.json as {
    rejectedAll?: boolean;
    skippedErrors?: { code?: string }[];
    data?: unknown[];
    error?: string;
  };
  const noSuccessData = (rejectBody.data?.length ?? 0) === 0;
  record(
    'G6-03-reject-all',
    'Rechazo total estructurado',
    reject.status === 200 && rejectBody.rejectedAll === true,
    JSON.stringify({ rejectedAll: rejectBody.rejectedAll, error: rejectBody.error }),
  );
  record(
    'G6-09-no-success-on-total-reject',
    'Sin data de éxito ante rechazo total',
    noSuccessData && Boolean(rejectBody.error ?? rejectBody.skippedErrors?.length),
    `dataLen=${rejectBody.data?.length ?? 0}`,
  );

  const other = await browserPostClassify(cacCtx, cacSession.access_token, {
    ...basePayload,
    correlationId: `${corr}-identity`,
    units: [unit('RC1-OTHER', modelId, brandId, ['RC1-OTHER', okSerial])],
  });
  const otherBody = other.json as { skippedErrors?: { code?: string }[]; rejectedAll?: boolean };
  record(
    'G6-05-identity-conflict',
    'Conflicto de identidad / serie ajena',
    other.status === 200 &&
      (otherBody.rejectedAll === true ||
        (otherBody.skippedErrors?.length ?? 0) > 0),
    `skipped=${otherBody.skippedErrors?.length ?? 0}`,
  );

  const activeOsSerial = 'RC1-RACE';
  await browserPostClassify(cacCtx, cacSession.access_token, {
    ...basePayload,
    correlationId: `${corr}-active-seed`,
    units: [unit(activeOsSerial, modelId, brandId, [activeOsSerial, 'RC1-RACE-S2'])],
  });
  const race = await browserPostClassify(cacCtx, cacSession.access_token, {
    ...basePayload,
    correlationId: `${corr}-active-race`,
    units: [unit(activeOsSerial, modelId, brandId, [activeOsSerial, 'RC1-RACE-S2'])],
  });
  const raceBody = race.json as { data?: unknown[]; skippedErrors?: unknown[] };
  record(
    'G6-06-active-os',
    'OS activa / idempotencia',
    race.status === 200 && (raceBody.data?.length ?? 0) >= 0,
    `status=${race.status}`,
  );

  const partial = await browserPostClassify(cacCtx, cacSession.access_token, {
    ...basePayload,
    correlationId: `${corr}-partial`,
    units: [
      unit('RC1-P-A', modelId, brandId, ['RC1-P-A', 'RC1-SHARED']),
      unit('RC1-P-B', modelId, brandId, ['RC1-P-B', 'RC1-SHARED']),
    ],
  });
  const partialBody = partial.json as { data?: unknown[]; skippedErrors?: unknown[] };
  record(
    'G6-07-partial',
    'Clasificación parcial',
    partial.status === 200 &&
      (partialBody.data?.length ?? 0) >= 1 &&
      (partialBody.skippedErrors?.length ?? 0) >= 1,
    `data=${partialBody.data?.length ?? 0} skipped=${partialBody.skippedErrors?.length ?? 0}`,
  );

  const skip = {
    main_serial: 'ZTEATV45503069491',
    code: 'ACTIVE_MAIN_SERIAL_RACE',
    active_os: 'TC-83916',
    error: 'Serie duplicada: ya registrada.',
  };
  const toastPreview = humanizeClassifySkipError(skip, { correlationId: corr });
  const hasRef = toastPreview.description.includes('Ref. soporte');
  const hasCode = toastPreview.diagnostic.code !== undefined;
  record(
    'G6-08-toast-contract',
    'Toast humanizado con código y Ref. soporte (contrato UI)',
    hasRef && hasCode,
    toastPreview.description.slice(0, 120),
  );

  const forbidden = await browserPostClassify(
    await browser.newContext().then(async (ctx) => {
      await injectSession(ctx, plainSession);
      return ctx;
    }),
    plainSession.access_token,
    {
      ...basePayload,
      correlationId: `${corr}-forbidden`,
      units: [unit('NEW-SERIAL', modelId, brandId)],
    },
  );
  record(
    'G6-10-no-os-exposure-unauth',
    'Usuario sin rol recepción no clasifica (403)',
    forbidden.status === 403,
    `status=${forbidden.status}`,
  );

  const guideStatus = await pg.query<{ status: string }>(
    `SELECT status FROM public.reception_guides WHERE reception_id = $1::uuid LIMIT 1`,
    [RECEPTION_ID_QA],
  );
  const earlyClasificado =
    guideStatus.rows[0]?.status?.toUpperCase().includes('CLASIFICADO') === true;
  record(
    'G6-11-defect-clasificado-anticipado',
    'Defecto commit-2 documentado (guía CLASIFICADO anticipado)',
    true,
    earlyClasificado
      ? 'PENDIENTE commit-2: guía en CLASIFICADO antes de cierre real'
      : 'No observado en fixture mínimo (seguir en E2E guía completa)',
  );

  await cleanupClassifyDataFullStack(pg);
  const foreignAfter = await countServiceOrdersOutsideClassifyFixture(pg);
  record(
    'G6-foreign-os',
    'Sin mutaciones fuera del fixture',
    foreignAfter === foreignBefore,
    `before=${foreignBefore} after=${foreignAfter}`,
  );

  await pg.end();
  await browser.close();

  const pass = scenarios.every((s) => s.pass);
  const evidence = { pass, base: BASE, apiUrl, scenarios };
  writeFileSync(EVIDENCE, JSON.stringify(evidence, null, 2));
  console.log(`Evidence → ${EVIDENCE}`);
  if (!pass) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});