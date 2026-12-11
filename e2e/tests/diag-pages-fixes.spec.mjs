// DIAG pages/formatting fixes — verification spec (Phase 3, pages worker).
// Covers the fixes that need a live browser: Analytics 390px overflow
// (DIAG-06), Automation + Integrations URL sync (DIAG-05), Billing
// zero-limit bars (DIAG-07), Orders mobile filter disclosure (DIAG-45),
// Import CSV hint (DIAG-46), OrderDetail labelled pills (DIAG-28),
// Customers name nowrap (DIAG-42), Settings plan value (DIAG-43),
// UserMenu theme labels (DIAG-44), Automation distinct remove labels
// (DIAG-39), and the merchant-language copy (DIAG-24/25).
// Throwaway users only; no real data. Screenshots go to
// docs/qa-screenshots/diag-fix-*.png (the audit's diag-*.png are the
// "before" shots — this spec never overwrites them).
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
} from './helpers.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const shotDir = path.join(root, 'docs', 'qa-screenshots');
fs.mkdirSync(shotDir, { recursive: true });

const shot = (page, name) => page.screenshot({ path: path.join(shotDir, name) });

async function overflowAt(page) {
  return page.evaluate(() => ({
    overflow: document.documentElement.scrollWidth - window.innerWidth,
    scrollW: document.documentElement.scrollWidth,
    innerW: window.innerWidth,
  }));
}

test('diag fixes: seeded workspace, delivered order, then page checks', async ({ page }) => {
  test.setTimeout(240 * 1000);
  const user = testUser('diagfix');
  const sku = `DIAG-${uniqueId().toUpperCase()}`;
  await registerViaUI(page, user);
  await createFirstStoreViaUI(page);
  await createProductViaUI(page, { sku });
  await importOrdersViaUI(page, importCsvContent(sku));
  await openFirstOrder(page);
  for (const [label, note] of [
    ['Confirmed', 'E2E transition'],
    ['Ready to ship', 'E2E transition'],
    ['Shipped', 'E2E transition'],
    ['In transit', 'E2E transition'],
    ['Delivered', 'DIAG delivered, cash collected'],
  ]) {
    await transitionOrderViaUI(page, label, note);
  }

  // DIAG-28: OrderDetail header pills carry their labels.
  await expect(page.getByText('Status: Delivered', { exact: true })).toBeVisible();
  await expect(page.getByText('Payment status: Collected', { exact: true })).toBeVisible();
  await expect(page.getByText('Shipping status: Delivered', { exact: true })).toBeVisible();
  await shot(page, 'diag-fix-orderdetail-1280.png');

  // DIAG-05 (Automation): rule filter survives refresh via the URL.
  await page.goto('/automation');
  await page.locator('#rules-trigger-filter').selectOption('order_created');
  await expect(page).toHaveURL(/trigger=order_created/);
  await page.reload();
  await expect(page.locator('#rules-trigger-filter')).toHaveValue('order_created');
  await shot(page, 'diag-fix-automation-1280.png');

  // DIAG-05 (Integrations): jobs filter + pagination survive refresh.
  await page.goto('/integrations');
  await page.getByRole('combobox', { name: 'Status' }).selectOption('completed');
  await expect(page).toHaveURL(/jobsStatus=completed/);
  await page.reload();
  await expect(page.getByRole('combobox', { name: 'Status' })).toHaveValue('completed');
  await shot(page, 'diag-fix-integrations-1280.png');

  // DIAG-07: zero-limit usage bars read as "not included", never red/full.
  await page.goto('/billing');
  await expect(page.getByText('Not included on this plan')).toHaveCount(2);
  await shot(page, 'diag-fix-billing-1280.png');

  // DIAG-43: Settings shows the real plan name, not "—".
  await page.goto('/settings');
  await expect(page.locator('dl').getByText('Free', { exact: true })).toBeVisible();

  // DIAG-39: rule-builder remove buttons have distinct accessible names.
  await page.goto('/automation');
  await page.getByRole('button', { name: 'New rule' }).click();
  await page.getByRole('button', { name: 'Add condition' }).click();
  await expect(page.getByRole('button', { name: /^Remove condition:/ })).toBeVisible();
  await page.getByRole('button', { name: 'Add action' }).click();
  await expect(page.getByRole('button', { name: /^Remove action:/ })).toBeVisible();
  await page.getByLabel('Close dialog').click();

  // DIAG-46: Import CSV shows a real format hint, not "No file chosen".
  await page.goto('/orders');
  await page.getByRole('button', { name: 'Import CSV' }).first().click();
  await expect(page.getByText('CSV file only')).toBeVisible();
  await expect(page.getByText('No file chosen')).toHaveCount(0);
  await page.getByLabel('Close dialog').click();

  // DIAG-44: UserMenu theme control shows text labels with a clear active state.
  await page.getByRole('button', { name: 'Account' }).click();
  await expect(page.getByRole('menuitemradio', { name: 'Light' })).toBeVisible();
  await expect(page.getByRole('menuitemradio', { name: 'Dark' })).toBeVisible();
  await expect(page.getByRole('menuitemradio', { name: 'System' })).toBeVisible();
  await page.keyboard.press('Escape');

  // --- 390px checks -------------------------------------------------------
  await page.setViewportSize({ width: 390, height: 844 });

  // DIAG-06: Analytics must not overflow at 390px with real delivered data.
  await page.goto('/analytics');
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.waitForTimeout(800);
  const analytics = await overflowAt(page);
  await shot(page, 'diag-fix-analytics-390.png');
  expect(analytics.overflow, `Analytics overflow ${analytics.overflow}px (scrollW=${analytics.scrollW})`).toBeLessThanOrEqual(0);

  // DIAG-45: Orders filters hide behind a disclosure on phones.
  await page.goto('/orders');
  await page.waitForLoadState('networkidle').catch(() => {});
  await expect(page.getByRole('button', { name: 'Show filters' })).toBeVisible();
  await expect(page.locator('#orders-filters')).toBeHidden();
  await page.getByRole('button', { name: 'Show filters' }).click();
  await expect(page.locator('#orders-filters')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Hide filters' })).toBeVisible();
  await shot(page, 'diag-fix-orders-filters-390.png');

  // DIAG-42: Customers name cell does not wrap at 390px.
  await page.goto('/customers');
  await page.waitForLoadState('networkidle').catch(() => {});
  const nameCell = page.locator('table tbody tr').first().locator('td').first();
  await expect(nameCell).toBeVisible();
  const whiteSpace = await nameCell.evaluate((el) => getComputedStyle(el).whiteSpace);
  expect(whiteSpace).toBe('nowrap');
  await shot(page, 'diag-fix-customers-390.png');

  // DIAG-07 at 390px as well.
  await page.goto('/billing');
  await page.waitForLoadState('networkidle').catch(() => {});
  await expect(page.getByText('Not included on this plan')).toHaveCount(2);
  const billing = await overflowAt(page);
  expect(billing.overflow, `Billing overflow ${billing.overflow}px`).toBeLessThanOrEqual(0);
  await shot(page, 'diag-fix-billing-390.png');
});
