/**
 * TC-ERP-DSP-PALLET-001 G2 — Playwright (entorno aislado).
 * Requiere: dev server, flags DSP_PALLET, migraciones 341–343, ISOLATED_*.
 */
import { chromium } from 'playwright';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const BASE = (process.env.DSP_PALLET_E2E_BASE_URL ?? 'http://localhost:3000').replace('127.0.0.1', 'localhost');
const EVIDENCE_DIR = join(process.cwd(), 'artifacts', 'dsp-pallet-g2-screenshots');
const REPORT = join(process.cwd(), 'artifacts', 'tc-erp-dsp-pallet-001-g2-playwright.json');

type Step = { id: string; ok: boolean; detail?: string };

async function main() {
  const steps: Step[] = [];
  const latencies: number[] = [];
  mkdirSync(EVIDENCE_DIR, { recursive: true });

  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();

  try {
    await page.goto(`${BASE}/despacho`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    const flagNav = await page.getByTestId('despacho-nav-tarimas').isVisible().catch(() => false);
    steps.push({
      id: 'flag-off-nav-hidden',
      ok: process.env.NEXT_PUBLIC_DSP_PALLET_UNIT_BOX_V1 !== '1' ? !flagNav : flagNav,
      detail: flagNav ? 'nav visible' : 'nav hidden',
    });
    await page.screenshot({ path: join(EVIDENCE_DIR, '01-despacho.png'), fullPage: true });

    if (process.env.NEXT_PUBLIC_DSP_PALLET_UNIT_BOX_V1 === '1') {
      await page.getByTestId('despacho-nav-tarimas').click();
      await page.waitForSelector('[data-testid="gestion-tarimas-panel"]', { timeout: 30_000 });
      await page.screenshot({ path: join(EVIDENCE_DIR, '02-dashboard.png'), fullPage: true });
      steps.push({ id: 'dashboard-tab', ok: true, detail: page.url() });

      await page.goto(`${BASE}/despacho/tarimas/crear`);
      steps.push({
        id: 'crear-page',
        ok: (await page.locator('text=Crear tarima').count()) > 0,
      });

      const palletId = process.env.DSP_PALLET_E2E_PALLET_ID;
      if (palletId) {
        await page.goto(`${BASE}/despacho/tarimas/${palletId}`);
        await page.waitForSelector('[data-testid="pallet-detail"]', { timeout: 30_000 });
        const t0 = Date.now();
        await page.getByTestId('pallet-scan-input').fill(process.env.DSP_PALLET_E2E_SCAN_TOKEN ?? 'SN-TEST');
        await page.getByTestId('pallet-scan-input').press('Enter');
        await page.waitForSelector('[data-testid="pallet-scan-feedback"]', { timeout: 15_000 });
        latencies.push(Date.now() - t0);
        const fb = await page.getByTestId('pallet-scan-feedback').innerText();
        steps.push({ id: 'scan-feedback', ok: fb.length > 0, detail: fb.slice(0, 120) });
        await page.screenshot({ path: join(EVIDENCE_DIR, '03-scan.png'), fullPage: true });
      } else {
        steps.push({ id: 'scan-flow', ok: false, detail: 'Set DSP_PALLET_E2E_PALLET_ID for full scan cert' });
      }
    }

    const obStorage = await page.evaluate(() => sessionStorage.getItem('tc-erp.despacho.outbound-tarimas.v1'));
    steps.push({ id: 'outbound-sessionstorage-untouched', ok: obStorage === null || obStorage.startsWith('[') });
  } catch (e) {
    steps.push({ id: 'fatal', ok: false, detail: (e as Error).message });
  } finally {
    await browser.close();
  }

  const p95 = latencies.length ? latencies.sort((a, b) => a - b)[Math.ceil(latencies.length * 0.95) - 1] : null;
  const report = { at: new Date().toISOString(), base: BASE, steps, scanLatencyMs: latencies, scanP95Ms: p95 };
  writeFileSync(REPORT, JSON.stringify(report, null, 2));
  const failed = steps.filter((s) => !s.ok);
  console.log(JSON.stringify(report, null, 2));
  if (failed.length) process.exit(1);
}

main();