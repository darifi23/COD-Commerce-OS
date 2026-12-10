// Tenant isolation — Phase 6 task 6.3: a second user/workspace must not
// see the first workspace's data, in the UI or through the API.
import { test, expect } from '@playwright/test';
import {
  registerViaUI,
  testUser,
  uniqueId,
  createFirstStoreViaUI,
  createProductViaUI,
  importCsvContent,
  importOrdersViaUI,
  api,
} from './helpers.mjs';

test('second workspace cannot see the first workspace data (UI + API)', async ({ page }) => {
  // Workspace A: full minimal setup — product + one imported order.
  const userA = testUser('iso-a');
  const sku = `E2E-ISO-${uniqueId().toUpperCase()}`;
  await registerViaUI(page, userA);
  await createFirstStoreViaUI(page);
  await createProductViaUI(page, { sku });
  await importOrdersViaUI(page, importCsvContent(sku));
  const wsA = await page.evaluate(() => localStorage.getItem('cco.workspaceId'));
  const ordersRes = await api(page, 'GET', '/orders?limit=5');
  const orderA = (await ordersRes.json()).data[0];
  expect(orderA.orderNumber).toBe('CMD-000001');

  // Workspace B in a fresh browser context (no shared cookies/storage).
  const contextB = await page.context().browser().newContext();
  const pageB = await contextB.newPage();
  const userB = testUser('iso-b');
  await registerViaUI(pageB, userB);
  const wsB = await pageB.evaluate(() => localStorage.getItem('cco.workspaceId'));
  expect(wsB).not.toBe(wsA);

  // UI: B's orders list is empty — no trace of A's order.
  await pageB.goto('/orders');
  await expect(pageB.getByText('No orders yet')).toBeVisible();
  await expect(pageB.getByText('CMD-000001')).toHaveCount(0);

  // API: A's order id under B's workspace scope is 404 (never data).
  const crossRead = await api(pageB, 'GET', `/orders/${orderA.id}`);
  expect(crossRead.status()).toBe(404);

  // API: B presenting A's workspace id in the header is 403.
  const crossScope = await api(pageB, 'GET', '/orders', { workspaceId: wsA });
  expect(crossScope.status()).toBe(403);

  // API: B cannot export A's workspace either.
  const crossExport = await pageB.request.fetch('http://localhost:5000/api/v1/pdpa/export', {
    headers: { 'x-workspace-id': wsA },
  });
  expect(crossExport.status()).toBe(403);

  await contextB.close();
});
