/**
 * Smoke UIX prod — Recepción + Taller Reparación (sin mutaciones).
 * LAB_GATE_E2E_BASE_URL=https://tc-erp.vercel.app
 * Credenciales: .local/auth-02-prod.credentials o TC_ERP_AUTH02_* (ver auth-02-resolve-credentials).
 */
import { chromium } from 'playwright';
import { createServerClient } from '@supabase/ssr';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { resolveSupabaseAuthCookieBaseName } from '../../src/lib/supabase/authCookieNamespace';
import { resolveAuth02Credentials } from './auth-02-resolve-credentials';
import {
  selectionMatchesWorkshopTab,
  workshopQueueRowCurrentStatusFromApi,
} from '../../src/modules/workshop/shared/workshopTabStatus';

const BASE = (process.env.LAB_GATE_E2E_BASE_URL ?? 'https://tc-erp.vercel.app').replace(/\/$/, '');
const EVIDENCE = '.tmp-prod-uix-reception-taller-smoke.json';
const WORKSHOP_SEARCH = process.env.PROD_UIX_WORKSHOP_SEARCH?.trim() || '4857544321272fab';

type MemCookie = { name: string; value: string };

function parseEnvLocal(): { url: string; anonKey: string } {
  const text = readFileSync(join(process.cwd(), '.env.local'), 'utf8');
  const url = text
    .match(/^\s*NEXT_PUBLIC_SUPABASE_URL\s*=\s*(.+)$/m)?.[1]
    ?.trim()
    .replace(/^["']|["']$/g, '')
    .replace(/\/$/, '');
  const anonKey = text
    .match(/^\s*NEXT_PUBLIC_SUPABASE_ANON_KEY\s*=\s*(.+)$/m)?.[1]
    ?.trim()
    .replace(/^["']|["']$/g, '');
  if (!url || !anonKey) throw new Error('.env.local missing Supabase URL/anon key');
  return { url, anonKey };
}

async function signInStore(
  url: string,
  anonKey: string,
  email: string,
  password: string,
  runtimeProfile: string,
): Promise<MemCookie[]> {
  if (runtimeProfile) process.env.NEXT_PUBLIC_TC_ERP_RUNTIME_PROFILE = runtimeProfile;
  else delete process.env.NEXT_PUBLIC_TC_ERP_RUNTIME_PROFILE;
  const cookieName = resolveSupabaseAuthCookieBaseName(url);
  const store: MemCookie[] = [];
  const client = createServerClient(url, anonKey, {
    cookieOptions: { name: cookieName, path: '/', sameSite: 'lax' },
    cookies: {
      getAll: () => store,
      setAll: (cookiesToSet) => {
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
  return store;
}

type Step = { id: string; pass: boolean; detail: string };
const steps: Step[] = [];
function record(id: string, pass: boolean, detail: string) {
  steps.push({ id, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'} ${id} — ${detail}`);
}

async function main() {
  const { url, anonKey } = parseEnvLocal();
  const creds = resolveAuth02Credentials();
  if (!creds.password) throw new Error('Production password missing (TC_ERP_AUTH02_PASSWORD or .local/auth-02-prod.credentials)');

  // Vercel prod usa perfil vacío → cookie `…-default`; dev prod-local usa `…-prod-local`.
  let store: MemCookie[] = [];
  let cookieProfile = 'default';
  for (const profile of ['', 'prod-local'] as const) {
    const label = profile || 'default';
    try {
      store = await signInStore(url, anonKey, creds.email, creds.password, profile);
      const probe = store.map((c) => `${c.name}=${c.value}`).join('; ');
      const me = await fetch(`${BASE}/api/authz/me`, {
        headers: { Cookie: probe, Accept: 'application/json' },
        signal: AbortSignal.timeout(30_000),
      });
      if (me.ok) {
        cookieProfile = label;
        break;
      }
    } catch {
      /* try next profile */
    }
  }
  const cookieHeader = store.map((c) => `${c.name}=${c.value}`).join('; ');
  const meOk = await fetch(`${BASE}/api/authz/me`, {
    headers: { Cookie: cookieHeader, Accept: 'application/json' },
    signal: AbortSignal.timeout(30_000),
  }).then((r) => r.ok);
  record('AUTH', meOk, `signIn ${creds.email} profile=${cookieProfile} authz/me=${meOk}`);
  if (!meOk) throw new Error('Cannot authenticate against production (cookie profile mismatch)');

  const pxList = await fetch(`${BASE}/api/recepcion/px`, {
    headers: { Cookie: cookieHeader, Accept: 'application/json' },
    signal: AbortSignal.timeout(45_000),
  });
  record('API-PX-LIST', pxList.status === 200, `GET /api/recepcion/px → ${pxList.status}`);

  const kpi = await fetch(`${BASE}/api/recepcion/history/kpis`, {
    headers: { Cookie: cookieHeader, Accept: 'application/json' },
    signal: AbortSignal.timeout(45_000),
  });
  const kpiJson = (await kpi.json().catch(() => null)) as { success?: boolean; data?: unknown } | null;
  record(
    'API-RECEP-KPI',
    kpi.status === 200 && kpiJson?.success !== false,
    `GET /api/recepcion/history/kpis → ${kpi.status}`,
  );

  type OsQueueRow = {
    service_order_id?: string;
    os_label?: string;
    sample_serial?: string;
    series_count?: number;
  };
  const queue = await fetch(`${BASE}/api/v1/workshop/queue?tab=reparacion&limit=5`, {
    headers: { Cookie: cookieHeader, Accept: 'application/json' },
    signal: AbortSignal.timeout(60_000),
  });
  const queueJson = (await queue.json().catch(() => null)) as {
    items?: OsQueueRow[];
    totalOs?: number | null;
    nextCursor?: string | null;
    error?: string;
  } | null;
  const sampleOs = queueJson?.items?.[0];
  const queueContractOk =
    queue.status === 200 &&
    Array.isArray(queueJson?.items) &&
    queueJson.items.length > 0 &&
    typeof sampleOs?.service_order_id === 'string' &&
    (typeof sampleOs?.os_label === 'string' || typeof sampleOs?.sample_serial === 'string');
  record(
    'API-WORKSHOP-QUEUE',
    queueContractOk,
    `GET workshop/queue reparacion → ${queue.status} items=${queueJson?.items?.length ?? 0} os=${sampleOs?.os_label ?? sampleOs?.service_order_id ?? 'n/a'} totalOs=${queueJson?.totalOs ?? 'null'}`,
  );

  const tasks = await fetch(`${BASE}/api/v1/workshop/tasks?tab=reparacion&limit=10`, {
    headers: { Cookie: cookieHeader, Accept: 'application/json' },
    signal: AbortSignal.timeout(90_000),
  });
  const tasksJson = (await tasks.json().catch(() => null)) as {
    items?: Array<{
      current_status?: string;
      status?: string;
      serial_number?: string;
      all_sns?: { s1?: string; s2?: string; s3?: string; s4?: string };
      service_orders?: { os_label?: string };
    }>;
  } | null;
  const taskRows = tasksJson?.items ?? [];
  const sampleTask =
    taskRows.find((row) => workshopQueueRowCurrentStatusFromApi(row).length > 0) ?? taskRows[0];
  const taskStatus = workshopQueueRowCurrentStatusFromApi(sampleTask ?? {});
  const logicMatch =
    tasks.status === 200 &&
    taskRows.length > 0 &&
    Boolean(sampleTask) &&
    selectionMatchesWorkshopTab('reparacion', { current_status: taskStatus });
  record(
    'LOGIC-QUEUE-MATCH',
    logicMatch,
    `GET workshop/tasks reparacion → ${tasks.status} rows=${taskRows.length} status=${taskStatus || 'missing'} match=${logicMatch}`,
  );

  const osLabelForUi =
    String((sampleTask as { os_label?: string } | undefined)?.os_label || '').trim() ||
    sampleTask?.service_orders?.os_label?.trim() ||
    sampleOs?.os_label?.trim() ||
    '';

  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const host = new URL(BASE).hostname;
    await context.addCookies(
      store.map((c) => ({
        name: c.name,
        value: c.value,
        domain: host,
        path: '/',
        httpOnly: false,
        secure: true,
        sameSite: 'Lax' as const,
      })),
    );
    const page = await context.newPage();

    await page.goto(`${BASE}/recepcion`, { waitUntil: 'domcontentloaded', timeout: 120_000 });
    const onLogin = page.url().includes('/login') || (await page.getByRole('button', { name: 'Iniciar Sesión' }).isVisible().catch(() => false));
    record('UI-RECEPCION', !onLogin, `path=${new URL(page.url()).pathname}`);
    await page
      .getByText(/Recepción Planta Externa|Recepción de Carga|Recepción/i)
      .first()
      .waitFor({ state: 'visible', timeout: 90_000 })
      .catch(() => undefined);

    try {
      await page.goto(`${BASE}/produccion/taller`, { waitUntil: 'domcontentloaded', timeout: 120_000 });
      await page.getByRole('button', { name: 'Reparación' }).click({ timeout: 60_000 });
      await page
        .waitForResponse(
          (res) => res.url().includes('/api/v1/workshop/tasks') && res.status() === 200,
          { timeout: 90_000 },
        )
        .catch(() => undefined);

      let rowTarget = page.locator('table tbody tr').first();
      let rowOk = await rowTarget
        .waitFor({ state: 'visible', timeout: 45_000 })
        .then(() => true)
        .catch(() => false);

      if (!rowOk && osLabelForUi) {
        const search = page.getByPlaceholder(/buscar|filtrar|serial/i).first();
        if (await search.isVisible().catch(() => false)) {
          await search.fill(osLabelForUi);
          await page.waitForTimeout(2000);
        }
        const escaped = osLabelForUi.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        rowTarget = page.getByText(new RegExp(escaped, 'i')).first();
        rowOk = await rowTarget
          .waitFor({ state: 'visible', timeout: 45_000 })
          .then(() => true)
          .catch(() => false);
      }

      if (!rowOk) throw new Error('Cola Reparación sin filas visibles tras cargar tasks');
      record('UI-TALLER-ROW', true, `reparacion fila visible os=${osLabelForUi || 'first-row'}`);

      const operarBtn = page.getByRole('button', { name: /^Operar$/i }).first();
      if (await operarBtn.isVisible().catch(() => false)) {
        await operarBtn.click();
      } else {
        await rowTarget.dblclick();
      }

      await page.waitForTimeout(2500);
      const toastText = await page.locator('body').innerText();
      const mismatchToast =
        /está en desconocido/i.test(toastText) || /está en desconocida/i.test(toastText);
      record(
        'UI-TALLER-MISMATCH',
        !mismatchToast,
        mismatchToast
          ? 'Toast cola stale / current_status vacío en fila UI'
          : 'Sin toast desconocido al abrir operación',
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      record('UI-TALLER-ROW', false, `Taller UI: ${msg}`);
      record('UI-TALLER-MISMATCH', false, 'Omitido: fila Taller no visible');
    }

  } finally {
    await browser.close();
  }

  const pass = steps.every((s) => s.pass);
  writeFileSync(
    EVIDENCE,
    JSON.stringify({ pass, base: BASE, steps, at: new Date().toISOString() }, null, 2),
    'utf8',
  );
  console.log(`\nEvidence: ${EVIDENCE} pass=${pass}`);
  if (!pass) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});