// Critical journey — Phase 6 task 6.3.
// signup → workspace (created at registration) → product → import orders
// (CSV) → confirm → ready to ship → ship → in transit → deliver →
// reconcile (carrier payout) → profit report. Every step is driven
// through the real UI; the API is only read back for exact centime
// assertions on the profit report and the order's settlement state.
import { test, expect } from '@playwright/test';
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

test('critical journey: signup → import → deliver → reconcile → profit report', async ({ page }) => {
  const user = testUser('journey');
  const sku = `E2E-ABAYA-${uniqueId().toUpperCase()}`;

  // 1. Signup creates the user AND the first workspace.
  await registerViaUI(page, user);

  // 2. A store must exist before orders can be created or imported.
  await createFirstStoreViaUI(page);

  // 3. A product must exist before its SKU can be imported.
  await createProductViaUI(page, { sku });

  // 4. Import 1 order (2 × 249 MAD = 498.00 MAD COD) via CSV.
  await importOrdersViaUI(page, importCsvContent(sku));
  await page.goto('/orders');
  await expect(page.getByText('CMD-000001')).toBeVisible();

  // 5. Lifecycle: new → confirmed → ready_to_ship → shipped →
  //    in_transit → delivered.
  const orderNumber = await openFirstOrder(page);
  expect(orderNumber).toContain('CMD-000001');
  await transitionOrderViaUI(page, 'Confirmed');
  await transitionOrderViaUI(page, 'Ready to ship');
  await transitionOrderViaUI(page, 'Shipped');
  await transitionOrderViaUI(page, 'In transit');
  await transitionOrderViaUI(page, 'Delivered', 'Delivered to customer, cash collected');

  // Delivered ≠ settled: payment status is still "collected".
  const orderRes = await api(page, 'GET', '/orders?limit=5');
  expect(orderRes.status()).toBe(200);
  const orders = (await orderRes.json()).data;
  const order = orders.find((o) => o.orderNumber === 'CMD-000001');
  expect(order.status).toBe('delivered');
  expect(order.paymentStatus).toBe('collected');
  expect(order.deliveredCodMinor).toBe(49800);
  expect(order.settledMinor).toBe(0);

  // 6. Reconcile: record a carrier payout of 498.00 MAD for the order.
  await page.goto('/reconciliation');
  await page.getByRole('button', { name: 'Record carrier payout' }).click();
  await page.locator('#payout-carrier-name').fill('Amana E2E');
  await page.locator('#payout-reference').fill('PAY-E2E-001');
  await page.locator('#payout-total').fill('498');
  // The delivered order is offered; checking it prefills its 498.00 MAD
  // allocation, so allocated total == payout total.
  await page.getByLabel(/CMD-000001/).click();
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(page.getByText('PAY-E2E-001')).toBeVisible();

  // Settlement is now visible on the order itself.
  const settledRes = await api(page, 'GET', `/orders/${order.id}`);
  const settledOrder = (await settledRes.json()).data.order;
  expect(settledOrder.paymentStatus).toBe('settled');
  expect(settledOrder.settledMinor).toBe(49800);

  // 7. Profit report: delivered revenue 498.00 MAD, settled 498.00 MAD,
  //    gross = net = 49800 − 18000 (product) − 500 (packaging) − 2500
  //    (outbound shipping) = 28800 minor.
  await page.goto('/finance');
  await expect(page.getByText('Delivered revenue')).toBeVisible();
  const profitRes = await api(page, 'GET', '/finance/profit');
  expect(profitRes.status()).toBe(200);
  const report = (await profitRes.json()).data;
  expect(report.deliveredOrders).toBe(1);
  expect(report.revenue.delivered).toBe(49800);
  expect(report.revenue.settled).toBe(49800);
  expect(report.revenue.expected).toBe(0);
  expect(report.profit.grossProfit).toBe(28800);
  expect(report.profit.netProfit).toBe(28800);

  // The UI shows the same numbers (English locale: "MAD 498.00").
  await expect(page.getByText('MAD 498.00').first()).toBeVisible();
  await expect(page.getByText('MAD 288.00').first()).toBeVisible();
});
