// QA audit spec — Stages B/E/F (UX audit, current tree, before redesign).
// Live-browser coverage: every nav route, dropdowns, modals, primary
// buttons, search/filter/sort, downloads, one real form submit per area,
// refresh + routing, responsive overflow at 9 viewports, console/network
// capture, keyboard a11y spot-checks. Throwaway users only; no real data.
// Findings are written to e2e/qa-findings.json; screenshots to
// docs/qa-screenshots/. This spec is diagnostic: it records PASS/FAIL per
// interaction instead of failing hard on the first defect, so one run
// yields the full picture. A test fails only when the harness itself
// cannot run (e.g. register fails).
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  registerViaUI,
  testUser,
  uniqueId,
  createFirstStoreViaUI,
  createProductViaUI,
  importCsvContent,
  importOrdersViaUI,
  openFirstOrder,
  transitionOrderViaUI,
  api,
} from './helpers.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const shotDir = path.join(root, 'docs', 'qa-screenshots');
const findingsFile = path.join(root, 'e2e', 'qa-findings.json');
fs.mkdirSync(shotDir, { recursive: true });

const findings = {
  startedAt: new Date().toISOString(),
  routes: [],
  interactions: [],
  consoleErrors: [],
  pageErrors: [],
  failedRequests: [],
  responsive: [],
  a11y: [],
  notes: [],
};

function rec(kind, name, status, evidence = '') {
  findings[kind].push({ name, status, evidence: String(evidence).slice(0, 500) });
  // eslint-disable-next-line no-console
  console.log(`[qa] ${kind} | ${status} | ${name} ${evidence ? '— ' + String(evidence).slice(0, 200) : ''}`);
}

function attachCollectors(page, tag) {
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      findings.consoleErrors.push({ tag, text: msg.text().slice(0, 500), location: msg.location()?.url || '' });
    }
  });
  page.on('pageerror', (err) => {
    findings.pageErrors.push({ tag, message: String(err?.message || err).slice(0, 500) });
  });
  page.on('requestfailed', (req) => {
    findings.failedRequests.push({ tag, url: req.url().slice(0, 300), failure: req.failure()?.errorText || '' });
  });
  page.on('response', (res) => {
    if (res.status() >= 400) {
      findings.failedRequests.push({ tag, url: res.url().slice(0, 300), status: res.status() });
    }
  });
}

async function setupData(page, tag) {
  const user = testUser(tag);
  const sku = `QA-${tag.toUpperCase()}-${uniqueId().toUpperCase()}`;
  await registerViaUI(page, user);
  await createFirstStoreViaUI(page);
  await createProductViaUI(page, { sku });
  // NOTE: do NOT use the shared importOrdersViaUI helper here — the
  // Orders page renders TWO "Import CSV" buttons while the list is empty
  // (header action + empty-state action), so its strict locator is a
  // race. Clicking .first() is the same user action.
  const csvContent = importCsvContent(sku);
  await page.goto('/orders');
  await page.getByRole('button', { name: 'Import CSV' }).first().click();
  await page.locator('#import-file').setInputFiles({
    name: 'orders-qa.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(csvContent, 'utf-8'),
  });
  await page.getByRole('button', { name: /Uploading/ }).click();
  await page.getByText('Imported', { exact: true }).waitFor({ timeout: 15000 });
  await page.getByText('Completed', { exact: true }).waitFor({ timeout: 15000 });
  await page.getByLabel('Close dialog').click();
  return { user, sku };
}

async function deliverFirstOrder(page) {
  await openFirstOrder(page);
  await transitionOrderViaUI(page, 'Confirmed');
  await transitionOrderViaUI(page, 'Ready to ship');
  await transitionOrderViaUI(page, 'Shipped');
  await transitionOrderViaUI(page, 'In transit');
  await transitionOrderViaUI(page, 'Delivered', 'QA delivered, cash collected');
}

const ROUTES = [
  ['/dashboard', 'Dashboard'],
  ['/orders', 'Orders'],
  ['/products', 'Products'],
  ['/customers', 'Customers'],
  ['/finance', 'Finance'],
  ['/reconciliation', 'Reconciliation'],
  ['/analytics', 'Analytics'],
  ['/integrations', 'Integrations'],
  ['/shipping', 'Shipping'],
  ['/automation', 'Automation'],
  ['/returns', 'Returns'],
  ['/team', 'Team'],
  ['/billing', 'Billing'],
  ['/settings', 'Settings'],
];

test.afterAll(async () => {
  findings.finishedAt = new Date().toISOString();
  // Merge with any earlier partial write (a worker restart after a test
  // timeout re-runs afterAll with a fresh findings object — never
  // overwrite the earlier run's data).
  if (fs.existsSync(findingsFile)) {
    try {
      const prev = JSON.parse(fs.readFileSync(findingsFile, 'utf-8'));
      for (const k of ['routes', 'interactions', 'consoleErrors', 'pageErrors', 'failedRequests', 'responsive', 'a11y', 'notes']) {
        findings[k] = [...(prev[k] || []), ...(findings[k] || [])];
      }
    } catch { /* keep current findings */ }
  }
  fs.writeFileSync(findingsFile, JSON.stringify(findings, null, 2));
  // eslint-disable-next-line no-console
  console.log(`[qa] findings written to ${findingsFile}`);
});

test('qa: every route renders + dropdowns + modals + forms + downloads', async ({ page }) => {
  attachCollectors(page, 'main');
  const { user } = await setupData(page, 'qa-main');
  await deliverFirstOrder(page);
  const orderRes = await api(page, 'GET', '/orders?limit=5');
  const orderId = (await orderRes.json()).data[0].id;
  findings.notes.push(`orderId=${orderId} user=${user.email}`);

  // --- 1. Every nav route renders (via sidebar link click where possible) ---
  for (const [route, label] of ROUTES) {
    try {
      await page.goto(route);
      await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
      const bodyText = (await page.locator('body').innerText()).trim();
      const mainVisible = await page.locator('main').isVisible().catch(() => false);
      const activeNav = page.locator(`nav[aria-label="Main"] a[href="${route}"]`);
      const activeClass = (await activeNav.getAttribute('class').catch(() => '')) || '';
      const isActive = activeClass.includes('bg-brand-50');
      const ok = mainVisible && bodyText.length > 200;
      rec('routes', `GET ${route} renders`, ok ? 'pass' : 'fail',
        `bodyChars=${bodyText.length} mainVisible=${mainVisible} activeNav=${isActive}`);
      await page.screenshot({ path: path.join(shotDir, `route-${label.toLowerCase()}-1280.png`), fullPage: false });
    } catch (err) {
      rec('routes', `GET ${route} renders`, 'fail', String(err.message).slice(0, 300));
    }
  }

  // OrderDetail deep link
  try {
    await page.goto(`/orders/${orderId}`);
    await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
    const txt = (await page.locator('body').innerText()).trim();
    const hasOrder = txt.includes('CMD-000001');
    rec('routes', 'GET /orders/:id renders', hasOrder && txt.length > 200 ? 'pass' : 'fail',
      `bodyChars=${txt.length} hasCMD=${hasOrder}`);
    await page.screenshot({ path: path.join(shotDir, 'route-orderdetail-1280.png') });
  } catch (err) {
    rec('routes', 'GET /orders/:id renders', 'fail', String(err.message).slice(0, 300));
  }

  // --- 2. Dropdowns ---
  await page.goto('/dashboard');
  try {
    await page.getByLabel('Switch workspace').click();
    await expect(page.getByRole('listbox')).toBeVisible({ timeout: 5000 });
    const opt = await page.getByRole('option', { name: new RegExp(user.workspaceName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) }).count();
    await page.keyboard.press('Escape');
    await page.mouse.click(10, 300);
    rec('interactions', 'Workspace switcher opens + lists current workspace', opt >= 1 ? 'pass' : 'fail', `options=${opt}`);
  } catch (err) {
    rec('interactions', 'Workspace switcher opens + lists current workspace', 'fail', String(err.message).slice(0, 300));
  }
  try {
    await page.getByLabel('Language').click();
    await expect(page.getByRole('listbox')).toBeVisible({ timeout: 5000 });
    await page.getByRole('option', { name: 'Français' }).click();
    await expect(page.locator('nav[aria-label="Main"]')).toContainText('Tableau de bord', { timeout: 5000 });
    rec('interactions', 'Language switcher switches UI to French', 'pass', 'nav shows Tableau de bord');
    await page.getByLabel('Langue').click();
    await page.getByRole('option', { name: 'English' }).click();
    await expect(page.locator('nav[aria-label="Main"]')).toContainText('Dashboard', { timeout: 5000 });
    rec('interactions', 'Language switcher switches UI back to English', 'pass', '');
  } catch (err) {
    rec('interactions', 'Language switcher', 'fail', String(err.message).slice(0, 300));
  }
  try {
    await page.getByLabel('Account').click();
    await expect(page.getByRole('menu')).toBeVisible({ timeout: 5000 });
    const menuText = await page.getByRole('menu').innerText();
    const showsEmail = menuText.includes(user.email);
    await page.keyboard.press('Escape');
    await page.mouse.click(10, 300);
    await expect(page.getByRole('menu')).toHaveCount(0);
    rec('interactions', 'User menu opens, shows email, closes on outside click', showsEmail ? 'pass' : 'fail', `showsEmail=${showsEmail}`);
  } catch (err) {
    rec('interactions', 'User menu opens/closes', 'fail', String(err.message).slice(0, 300));
  }

  // --- 3. Modals: open/close + one real submit per area ---
  async function modalOpenClose(page2, openBtn, modalTitle, tag2) {
    try {
      await page2.getByRole('button', { name: openBtn }).first().click({ timeout: 15000 });
      await expect(page2.getByRole('dialog')).toBeVisible({ timeout: 8000 });
      await page2.keyboard.press('Escape');
      try {
        await expect(page2.getByRole('dialog')).toHaveCount(0, { timeout: 5000 });
        rec('interactions', `${tag2}: modal opens + Escape closes`, 'pass', '');
      } catch {
        // Modal has no Escape handler (see QA report Q1) — close via X so
        // later steps start clean, and record the Escape defect once.
        rec('interactions', `${tag2}: modal opens + Escape closes`, 'fail',
          'Escape does not close the modal (Modal has no keydown handler); closes via X/backdrop only');
        await page2.getByLabel('Close dialog').click({ timeout: 5000 }).catch(() => {});
        await expect(page2.getByRole('dialog')).toHaveCount(0, { timeout: 5000 }).catch(() => {});
      }
      return true;
    } catch (err) {
      rec('interactions', `${tag2}: modal opens + Escape closes`, 'fail', String(err.message).slice(0, 300));
      await page2.keyboard.press('Escape').catch(() => {});
      await page2.getByLabel('Close dialog').click({ timeout: 5000 }).catch(() => {});
      return false;
    }
  }

  // Customers: real create submit
  try {
    await page.goto('/customers');
    await page.getByRole('button', { name: 'New customer' }).first().click();
    await expect(page.getByRole('dialog')).toBeVisible({ timeout: 8000 });
    await page.locator('#customer-name').fill('QA Customer');
    await page.locator('#customer-phone').fill('0698765432');
    await page.getByRole('button', { name: 'Create', exact: true }).click();
    await expect(page.getByText('QA Customer').first()).toBeVisible({ timeout: 10000 });
    rec('interactions', 'Customers: create customer form submits', 'pass', 'row QA Customer visible');
  } catch (err) {
    rec('interactions', 'Customers: create customer form submits', 'fail', String(err.message).slice(0, 300));
  }

  // Finance: real expense submit (Add expense lives on the Expenses tab)
  try {
    await page.goto('/finance');
    await page.getByRole('tab', { name: 'Expenses' }).click({ timeout: 15000 });
    await page.getByRole('button', { name: 'Add expense' }).first().click({ timeout: 15000 });
    await expect(page.getByRole('dialog')).toBeVisible({ timeout: 8000 });
    await page.locator('#expense-amount').fill('12.50');
    await page.locator('#expense-note').fill('QA expense');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.waitForTimeout(1500);
    const bodyTxt = await page.locator('body').innerText();
    rec('interactions', 'Finance: add expense form submits', bodyTxt.includes('12.50') ? 'pass' : 'fail',
      bodyTxt.includes('12.50') ? '12.50 visible' : '12.50 not visible after submit');
  } catch (err) {
    rec('interactions', 'Finance: add expense form submits', 'fail', String(err.message).slice(0, 300));
  }

  // Modal open/close sweeps
  await page.goto('/orders');
  await modalOpenClose(page, 'Import CSV', 'Import', 'Orders import');
  await page.goto('/reconciliation');
  await modalOpenClose(page, 'Record carrier payout', 'payout', 'Reconciliation payout');
  await page.goto('/products');
  await modalOpenClose(page, 'New product', 'product', 'Products create');
  await page.goto('/automation');
  await modalOpenClose(page, 'New rule', 'rule', 'Automation rule');
  await page.goto('/returns');
  await modalOpenClose(page, 'Request return', 'return', 'Returns request');
  await page.goto('/shipping');
  await modalOpenClose(page, 'Create shipment', 'shipment', 'Shipping create');
  await page.goto('/team');
  await modalOpenClose(page, 'Invite member', 'invite', 'Team invite');
  await page.goto('/integrations');
  try {
    const connectBtn = page.getByRole('button', { name: 'Connect', exact: true }).first();
    await expect(connectBtn).toBeVisible({ timeout: 15000 });
    await connectBtn.click({ timeout: 10000 });
    await expect(page.getByRole('dialog')).toBeVisible({ timeout: 8000 });
    await page.screenshot({ path: path.join(shotDir, 'integrations-connect-modal-1280.png') });
    await page.keyboard.press('Escape');
    try {
      await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 5000 });
      rec('interactions', 'Integrations: Connect modal opens + Escape closes', 'pass', '');
    } catch {
      rec('interactions', 'Integrations: Connect modal opens + Escape closes', 'fail',
        'Escape does not close the modal (Modal has no keydown handler); closes via X/backdrop only');
      await page.getByLabel('Close dialog').click({ timeout: 5000 }).catch(() => {});
    }
  } catch (err) {
    rec('interactions', 'Integrations: Connect modal opens + Escape closes', 'fail', String(err.message).slice(0, 300));
    await page.getByLabel('Close dialog').click({ timeout: 5000 }).catch(() => {});
  }

  // --- 4. Orders search / filter / sort / bulk select ---
  try {
    await page.goto('/orders');
    const search = page.getByLabel(/Search orders|Search/i).first();
    await search.fill('CMD-000001');
    await page.waitForTimeout(1200);
    const rowVisible = await page.getByText('CMD-000001').first().isVisible().catch(() => false);
    rec('interactions', 'Orders: search finds CMD-000001', rowVisible ? 'pass' : 'fail', '');
    await search.fill('ZZZ-NO-MATCH');
    await page.waitForTimeout(1200);
    const noMatch = (await page.locator('body').innerText()).includes('No orders');
    rec('interactions', 'Orders: search with no match shows empty state', noMatch ? 'pass' : 'fail', '');
    await search.fill('');
    await page.waitForTimeout(800);
    // status filter
    const statusSelect = page.locator('select').first();
    if (await statusSelect.count()) {
      const opts = await statusSelect.locator('option').allTextContents();
      rec('interactions', 'Orders: status filter select present', 'pass', `options=${opts.slice(0, 8).join(',')}`);
    } else {
      rec('interactions', 'Orders: status filter select present', 'fail', 'no select found');
    }
  } catch (err) {
    rec('interactions', 'Orders: search/filter', 'fail', String(err.message).slice(0, 300));
  }

  // --- 5. Downloads: orders CSV export + import template ---
  try {
    await page.goto('/orders');
    const dl = page.waitForEvent('download', { timeout: 15000 });
    await page.getByRole('button', { name: /Export/i }).first().click();
    const download = await dl;
    const fpath = path.join(shotDir, await download.suggestedFilename());
    await download.saveAs(fpath);
    const size = fs.statSync(fpath).size;
    rec('interactions', 'Orders: CSV export downloads', size > 0 ? 'pass' : 'fail', `${download.suggestedFilename()} ${size} bytes`);
  } catch (err) {
    rec('interactions', 'Orders: CSV export downloads', 'fail', String(err.message).slice(0, 300));
  }
  try {
    await page.goto('/orders');
    await page.getByRole('button', { name: 'Import CSV' }).first().click();
    await expect(page.getByRole('dialog')).toBeVisible({ timeout: 8000 });
    const tplLink = page.getByRole('link', { name: /template/i }).first();
    const tplBtn = page.getByRole('button', { name: /template/i }).first();
    let downloaded = false;
    if (await tplLink.count()) {
      const dl = page.waitForEvent('download', { timeout: 10000 });
      await tplLink.click();
      const d = await dl;
      const fp = path.join(shotDir, await d.suggestedFilename());
      await d.saveAs(fp);
      downloaded = fs.statSync(fp).size > 0;
    } else if (await tplBtn.count()) {
      const dl = page.waitForEvent('download', { timeout: 10000 });
      await tplBtn.click();
      const d = await dl;
      const fp = path.join(shotDir, await d.suggestedFilename());
      await d.saveAs(fp);
      downloaded = fs.statSync(fp).size > 0;
    }
    rec('interactions', 'Orders: import template downloads', downloaded ? 'pass' : 'fail',
      downloaded ? '' : 'no template link/button found in import modal');
    await page.keyboard.press('Escape');
  } catch (err) {
    rec('interactions', 'Orders: import template downloads', 'fail', String(err.message).slice(0, 300));
  }

  // --- 6. Settings save (Save is disabled until the form is dirty, so
  // change the workspace name first — throwaway account, safe) ---
  try {
    await page.goto('/settings');
    const nameInput = page.locator('#settings-name');
    const curName = await nameInput.inputValue();
    await nameInput.fill(`${curName} QA`);
    await page.getByRole('button', { name: /Save changes/i }).first().click({ timeout: 15000 });
    await page.waitForTimeout(1500);
    const txt = await page.locator('body').innerText();
    rec('interactions', 'Settings: save changes', /saved|Saved/i.test(txt) ? 'pass' : 'fail',
      /saved|Saved/i.test(txt) ? 'saved toast visible' : 'no saved confirmation visible');
  } catch (err) {
    rec('interactions', 'Settings: save changes', 'fail', String(err.message).slice(0, 300));
  }

  // --- 7. Sidebar collapse + mobile drawer (desktop collapse) ---
  try {
    await page.goto('/dashboard');
    await page.getByLabel(/Collapse navigation/i).click();
    await page.waitForTimeout(500);
    const collapsed = await page.locator('aside').first().evaluate((el) => el.className.includes('w-16'));
    await page.getByLabel(/Expand navigation/i).click();
    rec('interactions', 'Sidebar collapse/expand', collapsed ? 'pass' : 'fail', `collapsedWidth=${collapsed}`);
  } catch (err) {
    rec('interactions', 'Sidebar collapse/expand', 'fail', String(err.message).slice(0, 300));
  }
});

test('qa: refresh + routing + logged-out redirect', async ({ page }) => {
  attachCollectors(page, 'routing');
  const { user } = await setupData(page, 'qa-route');
  const orderRes = await api(page, 'GET', '/orders?limit=5');
  const orderId = (await orderRes.json()).data[0].id;

  const checkRoutes = [...ROUTES.map(([r]) => r), `/orders/${orderId}`];
  for (const route of checkRoutes) {
    try {
      await page.goto(route);
      await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
      await page.reload();
      await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
      const url = page.url();
      const bodyText = (await page.locator('body').innerText()).trim();
      const stayed = url.includes(route.replace(/\/[a-f0-9]{24}$/, '')) || url.includes('/orders/');
      const ok = bodyText.length > 200 && !bodyText.includes('Authentication required');
      rec('routes', `Refresh on ${route} keeps route + renders`, ok ? 'pass' : 'fail',
        `url=${url} bodyChars=${bodyText.length}`);
    } catch (err) {
      rec('routes', `Refresh on ${route}`, 'fail', String(err.message).slice(0, 300));
    }
  }

  // Back/forward
  try {
    await page.goto('/dashboard');
    await page.goto('/orders');
    await page.goBack();
    await expect(page).toHaveURL(/\/dashboard/);
    await page.goForward();
    await expect(page).toHaveURL(/\/orders/);
    rec('routes', 'Back/forward navigation', 'pass', '');
  } catch (err) {
    rec('routes', 'Back/forward navigation', 'fail', String(err.message).slice(0, 300));
  }

  // Logged-out redirect (fresh context)
  const ctx2 = await page.context().browser().newContext();
  const p2 = await ctx2.newPage();
  attachCollectors(p2, 'logged-out');
  for (const route of ['/dashboard', '/orders', '/finance', `/orders/${orderId}`]) {
    try {
      await p2.goto(route);
      await p2.waitForURL('**/login', { timeout: 10000 });
      rec('routes', `Logged-out ${route} redirects to /login`, 'pass', '');
    } catch (err) {
      rec('routes', `Logged-out ${route} redirects to /login`, 'fail', `url=${p2.url()} ${String(err.message).slice(0, 200)}`);
    }
  }
  // Unknown route — UX-19 (Stage C+D redesign): the silent redirect to /
  // was replaced by a real 404 page with a link home. Expect the 404 page,
  // not a redirect.
  try {
    await page.goto('/does-not-exist-qa');
    await expect(page.getByText('Page not found')).toBeVisible({ timeout: 8000 });
    await expect(page.getByRole('button', { name: 'Go to dashboard' })).toBeVisible();
    rec('routes', 'Unknown route renders the 404 page (UX-19)', 'pass', `url=${page.url()}`);
  } catch (err) {
    rec('routes', 'Unknown route renders the 404 page (UX-19)', 'fail', String(err.message).slice(0, 300));
  }
  await ctx2.close();
  findings.notes.push(`routing user=${user.email}`);
});

test('qa: responsive overflow at 9 viewports', async ({ page }) => {
  attachCollectors(page, 'responsive');
  const { user } = await setupData(page, 'qa-resp');
  const orderRes = await api(page, 'GET', '/orders?limit=5');
  const orderId = (await orderRes.json()).data[0].id;
  const pages = [
    ['dashboard', '/dashboard'],
    ['orders', '/orders'],
    ['orderdetail', `/orders/${orderId}`],
    ['finance', '/finance'],
    ['reconciliation', '/reconciliation'],
    ['products', '/products'],
    ['settings', '/settings'],
  ];
  const viewports = [
    [320, 700], [375, 700], [390, 844], [430, 932],
    [768, 1024], [1024, 768], [1280, 800], [1440, 900], [1920, 1080],
  ];
  for (const [w, h] of viewports) {
    await page.setViewportSize({ width: w, height: h });
    for (const [name, route] of pages) {
      try {
        await page.goto(route);
        await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
        await page.waitForTimeout(400);
        const m = await page.evaluate(() => ({
          scrollW: document.documentElement.scrollWidth,
          innerW: window.innerWidth,
          clipped: [...document.querySelectorAll('*')].filter((el) => {
            const r = el.getBoundingClientRect();
            return r.width > 0 && (r.right > window.innerWidth + 1 || r.left < -1) && !['HTML', 'BODY'].includes(el.tagName);
          }).slice(0, 5).map((el) => `${el.tagName}.${String(el.className).slice(0, 60)}`),
        }));
        const overflow = m.scrollW - m.innerW;
        const status = overflow <= 0 ? 'pass' : 'fail';
        rec('responsive', `${name} @ ${w}px`, status,
          `overflow=${overflow}px scrollW=${m.scrollW} clipped=${m.clipped.join(' | ') || 'none'}`);
        if (overflow > 0 || w === 390 || w === 1280) {
          await page.screenshot({ path: path.join(shotDir, `resp-${name}-${w}.png`) });
        }
      } catch (err) {
        rec('responsive', `${name} @ ${w}px`, 'fail', String(err.message).slice(0, 300));
      }
    }
  }
  // Login / register at phone widths (logged-out context)
  const ctx2 = await page.context().browser().newContext({ viewport: { width: 390, height: 844 } });
  const p2 = await ctx2.newPage();
  attachCollectors(p2, 'responsive-auth');
  for (const route of ['/login', '/register']) {
    try {
      await p2.goto(route);
      await p2.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
      const m = await p2.evaluate(() => ({
        scrollW: document.documentElement.scrollWidth, innerW: window.innerWidth,
      }));
      const overflow = m.scrollW - m.innerW;
      rec('responsive', `${route.slice(1)} @ 390px`, overflow <= 0 ? 'pass' : 'fail', `overflow=${overflow}px`);
      await p2.screenshot({ path: path.join(shotDir, `resp-${route.slice(1)}-390.png`) });
    } catch (err) {
      rec('responsive', `${route.slice(1)} @ 390px`, 'fail', String(err.message).slice(0, 300));
    }
  }
  await ctx2.close();
  findings.notes.push(`responsive user=${user.email}`);
});

test('qa: keyboard a11y + touch targets', async ({ page }) => {
  attachCollectors(page, 'a11y');
  const { user } = await setupData(page, 'qa-a11y');
  // Keyboard: tab to workspace switcher, open with Enter, Escape closes
  try {
    await page.goto('/dashboard');
    await page.keyboard.press('Tab');
    let focused = await page.evaluate(() => document.activeElement?.getAttribute('aria-label') || document.activeElement?.tagName);
    let tabs = 0;
    while (!String(focused).includes('witch workspace') && tabs < 30) {
      await page.keyboard.press('Tab');
      focused = await page.evaluate(() => document.activeElement?.getAttribute('aria-label') || document.activeElement?.tagName);
      tabs += 1;
    }
    const focusVisible = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el) return false;
      const cs = getComputedStyle(el);
      return cs.outlineStyle !== 'none' || cs.boxShadow !== 'none' || el.className.includes('focus');
    });
    await page.keyboard.press('Enter');
    const listboxVisible = await page.getByRole('listbox').isVisible().catch(() => false);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    const closed = (await page.getByRole('listbox').count()) === 0;
    rec('a11y', 'Keyboard: Tab reaches workspace switcher, Enter opens, Escape closes',
      listboxVisible && closed ? 'pass' : 'fail',
      `tabs=${tabs} focusVisible=${focusVisible} opened=${listboxVisible} closed=${closed}`);
  } catch (err) {
    rec('a11y', 'Keyboard: header menu navigation', 'fail', String(err.message).slice(0, 300));
  }
  // Keyboard: modal focus + Escape
  try {
    await page.goto('/customers');
    await page.getByRole('button', { name: 'New customer' }).first().click();
    await expect(page.getByRole('dialog')).toBeVisible({ timeout: 8000 });
    const inModal = await page.evaluate(() => {
      const d = document.querySelector('[role="dialog"]');
      return d ? d.contains(document.activeElement) : false;
    });
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 5000 });
    rec('a11y', 'Keyboard: modal traps/starts focus, Escape closes', inModal ? 'pass' : 'fail',
      `focusInsideModal=${inModal}`);
  } catch (err) {
    rec('a11y', 'Keyboard: modal Escape', 'fail', String(err.message).slice(0, 300));
  }
  // Touch targets at 390px
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/dashboard');
    await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
    const small = await page.evaluate(() => {
      const bad = [];
      document.querySelectorAll('header button, nav button, main button').forEach((b) => {
        const r = b.getBoundingClientRect();
        if (r.width > 0 && r.height > 0 && (r.height < 24 || r.width < 24)) {
          bad.push(`${b.getAttribute('aria-label') || b.textContent.trim().slice(0, 30)} ${Math.round(r.width)}x${Math.round(r.height)}`);
        }
      });
      return bad.slice(0, 10);
    });
    rec('a11y', 'Touch targets ≥24px at 390px (header/nav/main buttons)', small.length === 0 ? 'pass' : 'fail',
      small.length ? small.join(' | ') : 'none under 24px');
    await page.screenshot({ path: path.join(shotDir, 'a11y-dashboard-390.png') });
  } catch (err) {
    rec('a11y', 'Touch targets at 390px', 'fail', String(err.message).slice(0, 300));
  }
  findings.notes.push(`a11y user=${user.email}`);
});
