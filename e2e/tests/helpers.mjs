// Shared E2E helpers — drive the real UI; no API shortcuts for the steps
// under test (signup, product creation, CSV import, transitions, payout,
// profit report). The API is used only to READ back state for assertions
// (via the browser context's own cookies) and to fetch the workspace id.
import { expect } from '@playwright/test';

export const API_URL = 'http://localhost:5000/api/v1';

export function uniqueId() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

export function testUser(tag = 'e2e') {
  const n = uniqueId();
  return {
    name: `E2E ${tag} ${n}`,
    email: `${tag}-${n}@example.ma`,
    password: 'Password123',
    workspaceName: `E2E ${tag} Shop ${n}`,
  };
}

export async function registerViaUI(page, user) {
  await page.goto('/register');
  await page.locator('#name').fill(user.name);
  await page.locator('#email').fill(user.email);
  await page.locator('#workspaceName').fill(user.workspaceName);
  await page.locator('#password').fill(user.password);
  await page.locator('#confirmPassword').fill(user.password);
  await page.locator('#language').selectOption('en');
  await page.getByRole('button', { name: 'Create account & workspace' }).click();
  // Register creates the workspace and lands on the dashboard.
  await page.waitForURL('**/dashboard', { timeout: 15000 });
  await expectDashboard(page);
}

export async function expectDashboard(page) {
  await page.waitForURL('**/dashboard', { timeout: 15000 });
}

export async function currentWorkspaceId(page) {
  return page.evaluate(() => localStorage.getItem('cco.workspaceId'));
}

/** Authenticated API call with the page context's cookies. */
export async function api(page, method, path, { workspaceId, body } = {}) {
  const ws = workspaceId ?? (await currentWorkspaceId(page));
  const res = await page.request.fetch(`${API_URL}${path}`, {
    method,
    headers: { ...(ws ? { 'x-workspace-id': ws } : {}) },
    data: body,
  });
  return res;
}

export async function createFirstStoreViaUI(page, name = 'E2E Website') {
  // The dashboard prompts a fresh workspace to create its first store;
  // orders cannot be created or imported without one.
  await page.goto('/dashboard');
  await page.getByRole('button', { name: 'Create your first store' }).click();
  await page.locator('#new-store-name').fill(name);
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(page.getByText('No stores yet')).toHaveCount(0, { timeout: 15000 });
}

export async function createProductViaUI(page, { sku, price = '249', cost = '90', stock = '40' }) {
  await page.goto('/products');
  await page.getByRole('button', { name: 'New product' }).click();
  await page.locator('#product-name').fill('Ruffle Abaya E2E');
  await page.locator('#variant-0-sku').fill(sku);
  await page.locator('#variant-0-price').fill(price);
  await page.locator('#variant-0-cost').fill(cost);
  await page.locator('#variant-0-stock').fill(stock);
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await page.getByText('Ruffle Abaya E2E').first().waitFor({ timeout: 15000 });
}

export function importCsvContent(sku, { externalId = 'EXT-E2E-001', qty = 2, price = '249' } = {}) {
  return (
    'external_order_id,customer_name,phone,city,address,sku,qty,unit_price,discount,shipping,source,notes\n' +
    `${externalId},Fatima Zahra,0612345678,Casablanca,12 Rue Moussa Bnou Noussair,${sku},${qty},${price},0,0,csv,E2E import\n`
  );
}

export async function importOrdersViaUI(page, csvContent, fileName = 'orders-e2e.csv') {
  await page.goto('/orders');
  // NOTE: the Orders page renders TWO "Import CSV" buttons while the list
  // is empty (header action + empty-state action, whose accessible name
  // "Import CSV from the empty orders list" contains "Import CSV" — the
  // accessible name must contain the visible label per WCAG 2.5.3, so the
  // product keeps both). A plain getByRole locator is therefore a strict-
  // mode race: it fails when the empty state renders before the click.
  // Clicking .first() (the header action) is the same user action; the
  // qa-audit spec does the same for this reason.
  await page.getByRole('button', { name: 'Import CSV' }).first().click();
  await page.locator('#import-file').setInputFiles({
    name: fileName,
    mimeType: 'text/csv',
    buffer: Buffer.from(csvContent, 'utf-8'),
  });
  await page.getByRole('button', { name: /Uploading/ }).click();
  // Job result: "Imported" count 1 and status Completed.
  await page.getByText('Imported', { exact: true }).waitFor({ timeout: 15000 });
  const imported = page.locator('dl div', { hasText: 'Imported' }).locator('dd');
  await expectImportedCount(imported, '1');
  await page.getByText('Completed', { exact: true }).waitFor({ timeout: 15000 });
  await page.getByLabel('Close dialog').click();
}

async function expectImportedCount(locator, value) {
  // Poll the dd until it shows the expected count (the job is processed
  // synchronously, but the modal polls every 2 s).
  await expectPoll(async () => (await locator.textContent())?.trim(), value);
}

export async function expectPoll(getter, expected, { timeoutMs = 15000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    last = await getter();
    if (last === expected) return;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`Expected ${JSON.stringify(expected)} but got ${JSON.stringify(last)}`);
}

/** Open the first order in the list and return its order number. */
export async function openFirstOrder(page) {
  await page.goto('/orders');
  const row = page.locator('table tbody tr').first();
  await row.waitFor({ timeout: 15000 });
  // The first cell is the bulk-select checkbox; the order number is the
  // link in the next cell.
  const link = row.getByRole('link').first();
  const orderNumber = (await link.textContent())?.trim();
  await link.click();
  await page.waitForURL(/\/orders\/[a-f0-9]+/, { timeout: 15000 });
  return orderNumber;
}

/** Click "Move to <status>" then confirm in the modal (note required for Delivered). */
export async function transitionOrderViaUI(page, toLabel, note = 'E2E transition') {
  await page.getByRole('button', { name: `Move to ${toLabel}` }).click();
  await page.locator('#transition-note').waitFor({ timeout: 10000 });
  await page.locator('#transition-note').fill(note);
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();
  // The detail page shows a status notice "Order moved to <status>."
  await page.getByText(`Order moved to ${toLabel}.`).waitFor({ timeout: 15000 });
}
