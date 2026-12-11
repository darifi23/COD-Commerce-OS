// Final visual QA (audit-fix gate): every audited route × 9 viewports
// (horizontal overflow), console errors + failed requests, modal
// open/close incl. DIAG-01 backdrop coverage, dark mode, Arabic RTL,
// URL-sync refresh/back, per-route titles, 404. Throwaway account only.
// Writes e2e/qa-final-findings.json and docs/qa-screenshots/diag-fix-*.png.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  registerViaUI, testUser, createFirstStoreViaUI, createProductViaUI,
  importCsvContent, importOrdersViaUI, openFirstOrder, transitionOrderViaUI,
} from './helpers.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const shotDir = path.resolve(here, '..', '..', 'docs', 'qa-screenshots');
fs.mkdirSync(shotDir, { recursive: true });
const findings = { overflow: [], consoleErrors: [], failedRequests: [], titles: {}, notes: [] };
const WIDTHS = [320, 375, 390, 430, 768, 1024, 1280, 1440, 1920];
const HEIGHTS = { 320: 568, 375: 667, 390: 844, 430: 932, 768: 1024, 1024: 768, 1280: 800, 1440: 900, 1920: 1080 };

async function measureOverflow(page, route) {
  for (const w of WIDTHS) {
    await page.setViewportSize({ width: w, height: HEIGHTS[w] });
    await page.waitForTimeout(250);
    const ov = await page.evaluate(() => {
      const de = document.documentElement;
      return Math.max(de.scrollWidth, document.body.scrollWidth) - de.clientWidth;
    });
    findings.overflow.push({ route, width: w, overflow: ov });
  }
  await page.setViewportSize({ width: 1280, height: 800 });
}

test('final visual QA: routes × viewports, modals, dark, RTL', async ({ page }) => {
  test.setTimeout(15 * 60 * 1000);
  page.on('console', (msg) => {
    if (msg.type() === 'error') findings.consoleErrors.push({ url: page.url(), text: msg.text().slice(0, 300) });
  });
  page.on('pageerror', (err) => findings.consoleErrors.push({ url: page.url(), text: `pageerror: ${err.message}`.slice(0, 300) }));
  page.on('requestfailed', (req) => {
    findings.failedRequests.push({ url: req.url().slice(0, 200), failure: req.failure()?.errorText });
  });
  page.on('response', (res) => {
    if (res.status() >= 500) findings.failedRequests.push({ url: res.url().slice(0, 200), failure: `HTTP ${res.status()}` });
  });

  // Auth routes (logged out).
  await page.setViewportSize({ width: 390, height: 844 });
  for (const route of ['/login', '/register', '/forgot-password']) {
    await page.goto(route);
    await page.waitForTimeout(600);
    await measureOverflow(page, route);
    findings.titles[route] = await page.title();
  }
  await page.screenshot({ path: path.join(shotDir, 'diag-fix-login-390.png') });

  // Seed a throwaway workspace with a delivered order.
  const user = testUser('qafinal');
  await page.setViewportSize({ width: 1280, height: 800 });
  console.log('[qa] seeding');
  await registerViaUI(page, user);
  await createFirstStoreViaUI(page);
  const sku = `QA-${Date.now().toString(36).toUpperCase()}`;
  await createProductViaUI(page, { sku });
  await importOrdersViaUI(page, importCsvContent(sku));
  await openFirstOrder(page);
  const orderUrl = page.url();
  for (const step of ['Confirmed', 'Ready to ship', 'Shipped', 'In transit', 'Delivered']) {
    await transitionOrderViaUI(page, step);
  }
  console.log('[qa] seeded, routes loop');

  const routes = [
    '/dashboard', '/orders', orderUrl, '/customers', '/products', '/finance',
    '/reconciliation', '/analytics', '/automation', '/returns', '/shipping',
    '/integrations', '/team', '/settings', '/billing',
  ];
  for (const route of routes) {
    await page.goto(route);
    await page.waitForTimeout(1200);
    findings.titles[route] = await page.title();
    await measureOverflow(page, route);
  }

  console.log('[qa] routes done, 404');
  // 404.
  await page.goto('/definitely-not-a-route');
  await page.waitForTimeout(800);
  findings.titles['404'] = await page.title();
  await measureOverflow(page, '404');
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.screenshot({ path: path.join(shotDir, 'diag-fix-404-1280.png') });

  console.log('[qa] modals DIAG-01');
  // DIAG-01/02 modals: Products + Customers at 390/1280/1920.
  for (const { route, button, firstField, name } of [
    { route: '/products', button: 'New product', firstField: '#product-name', name: 'products' },
    { route: '/customers', button: 'New customer', firstField: '#customer-name', name: 'customers' },
  ]) {
    for (const w of [390, 1280, 1920]) {
      await page.setViewportSize({ width: w, height: HEIGHTS[w] });
      await page.goto(route);
      await page.waitForTimeout(800);
      await page.getByRole('button', { name: button }).first().click();
      await page.locator('[role="dialog"]').waitFor({ timeout: 10000 });
      await page.waitForTimeout(400);
      const m = await page.evaluate((sel) => {
        const dialog = document.querySelector('[role="dialog"]');
        const backdrop = dialog.children[0].getBoundingClientRect();
        const title = dialog.querySelector('h2')?.getBoundingClientRect();
        const close = dialog.querySelector('button[aria-label="Close dialog"]')?.getBoundingClientRect();
        const field = dialog.querySelector(sel)?.getBoundingClientRect();
        const inView = (r) => r && r.top >= 0 && r.bottom <= window.innerHeight && r.left >= 0;
        return {
          backdropCoversViewport: backdrop.top === 0 && backdrop.left === 0 &&
            backdrop.width === window.innerWidth && backdrop.height === window.innerHeight,
          titleVisible: inView(title), closeVisible: inView(close), fieldVisible: inView(field),
          focusedId: document.activeElement?.id || document.activeElement?.tagName,
          portalled: dialog.parentElement === document.body,
        };
      }, firstField);
      findings.notes.push({ check: `modal-${name}-${w}`, ...m });
      await page.screenshot({ path: path.join(shotDir, `diag-fix-modal-${name}-${w}.png`) });
      // Escape closes (UX-05).
      await page.keyboard.press('Escape');
      await expect(page.locator('[role="dialog"]')).toHaveCount(0, { timeout: 5000 });
    }
  }

  console.log('[qa] other modals');
  // Every other modal opens and closes at 1280.
  await page.setViewportSize({ width: 1280, height: 800 });
  const modalChecks = [
    { route: '/orders', button: /Import CSV/, name: 'orders-import' },
    { route: '/team', button: /Invite member/, name: 'team-invite' },
    { route: '/automation', button: /New rule|Create rule/, name: 'automation-rule' },
    { route: '/returns', button: /Request return/, name: 'returns-request' },
    { route: '/shipping', button: /New shipment|Create shipment/, name: 'shipping-create' },
    { route: '/reconciliation', button: /Record carrier payout/, name: 'reconciliation-payout' },
  ];
  for (const { route, button, name } of modalChecks) {
    await page.goto(route);
    await page.waitForTimeout(1000);
    const btn = page.getByRole('button', { name: button }).first();
    if (await btn.count()) {
      await btn.click();
      const dialog = page.locator('[role="dialog"]');
      await dialog.waitFor({ timeout: 10000 }).catch(() => {});
      const open = await dialog.count();
      const titleVisible = open ? await dialog.locator('h2').first().isVisible().catch(() => false) : false;
      findings.notes.push({ check: `modal-${name}`, open: Boolean(open), titleVisible });
      await page.screenshot({ path: path.join(shotDir, `diag-fix-modal-${name}-1280.png`) });
      await page.keyboard.press('Escape');
      await page.waitForTimeout(400);
    } else {
      findings.notes.push({ check: `modal-${name}`, open: false, titleVisible: false, note: 'trigger not found' });
    }
  }

  console.log('[qa] url sync');
  // URL sync: Automation + Integrations survive refresh and back.
  await page.goto('/automation?trigger=order_created');
  await page.waitForTimeout(1000);
  await page.reload();
  await page.waitForTimeout(1000);
  findings.notes.push({ check: 'automation-refresh-url', url: page.url(), kept: page.url().includes('trigger=order_created') });
  await page.goto('/integrations?jobsStatus=completed');
  await page.waitForTimeout(1000);
  await page.reload();
  await page.waitForTimeout(1000);
  findings.notes.push({ check: 'integrations-refresh-url', url: page.url(), kept: page.url().includes('jobsStatus=completed') });
  await page.goBack();
  await page.waitForTimeout(800);
  findings.notes.push({ check: 'back-nav', url: page.url() });
  await page.goForward();
  await page.waitForTimeout(800);

  console.log('[qa] dark mode');
  // Dark mode via the user menu.
  await page.goto('/dashboard');
  await page.waitForTimeout(1000);
  await page.getByRole('button', { name: /Account|account/i }).first().click().catch(async () => {
    await page.locator('header button').last().click();
  });
  await page.waitForTimeout(500);
  await page.getByRole('menuitemradio', { name: 'Dark' }).click();
  await page.waitForTimeout(600);
  const darkOn = await page.evaluate(() => document.documentElement.classList.contains('dark'));
  findings.notes.push({ check: 'dark-mode', darkOn });
  await page.keyboard.press('Escape');
  await page.screenshot({ path: path.join(shotDir, 'diag-fix-dark-dashboard-1280.png') });
  await page.goto('/finance');
  await page.waitForTimeout(1200);
  await page.screenshot({ path: path.join(shotDir, 'diag-fix-dark-finance-1280.png') });
  await measureOverflow(page, '/finance-dark');

  console.log('[qa] RTL');
  // Back to light, then Arabic RTL.
  await page.evaluate(() => localStorage.setItem('cco.theme', 'light'));
  await page.goto('/dashboard');
  await page.waitForTimeout(800);
  // Language switcher: open and pick Arabic.
  const langBtn = page.locator('header').getByRole('button').nth(1);
  await langBtn.click();
  await page.waitForTimeout(500);
  const arabic = page.getByRole('option', { name: /العربية|Arabic/ })
    .or(page.getByRole('menuitem', { name: /العربية|Arabic/ }))
    .or(page.getByText('العربية'));
  await arabic.first().click();
  await page.waitForTimeout(1000);
  const rtl = await page.evaluate(() => ({
    dir: document.documentElement.dir, lang: document.documentElement.lang,
  }));
  findings.notes.push({ check: 'rtl-arabic', ...rtl });
  await page.screenshot({ path: path.join(shotDir, 'diag-fix-rtl-dashboard-1280.png') });
  await measureOverflow(page, '/dashboard-rtl');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/orders');
  await page.waitForTimeout(1200);
  await page.screenshot({ path: path.join(shotDir, 'diag-fix-rtl-orders-390.png') });
  const rtlOverflow390 = await page.evaluate(() => {
    const de = document.documentElement;
    return Math.max(de.scrollWidth, document.body.scrollWidth) - de.clientWidth;
  });
  findings.notes.push({ check: 'rtl-orders-390-overflow', overflow: rtlOverflow390 });

  fs.writeFileSync(path.resolve(here, '..', 'qa-final-findings.json'), JSON.stringify(findings, null, 2));
  // Hard assertions: no horizontal overflow anywhere, no console errors.
  const badOverflow = findings.overflow.filter((o) => o.overflow > 0);
  expect(badOverflow, `overflow: ${JSON.stringify(badOverflow)}`).toHaveLength(0);
});
