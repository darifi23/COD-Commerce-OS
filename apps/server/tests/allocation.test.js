// Phase 3 ad allocation — all four modes + the remainder-to-largest rule.
// Unit tests call allocateAdSpend directly (exact, deterministic); API tests
// prove the mode flows through the profit report and its meta.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { startTestDb, stopTestDb, clearDb, makeOwner, authHeaders } from './helpers.js';
import { seedCatalog } from './phase2-helpers.js';
import { makeDeliveredOrder, makeCancelledOrder, createExpense, profitReport } from './finance-helpers.js';
import { allocateAdSpend } from '../src/services/profitService.js';

let app;
beforeAll(async () => {
  app = await startTestDb();
});
afterAll(stopTestDb);
beforeEach(clearDb);

const today = new Date().toISOString().slice(0, 10);

function orders(n, revenues) {
  return Array.from({ length: n }, (_, i) => ({
    id: `order${i}`,
    totalMinor: revenues[i],
    revenueMinor: revenues[i],
    status: 'delivered',
    createdAt: new Date(Date.now() + i * 1000),
  }));
}

describe('allocateAdSpend (unit)', () => {
  it('per_delivered: equal split, remainder to the largest order', () => {
    const { perOrder, allocated, unallocated } = allocateAdSpend({
      orders: orders(3, [24900, 24900, 24900]),
      totalMinor: 5000,
      mode: 'per_delivered_order',
    });
    // base 1,666 each, remainder 2 → largest (tie: earliest) gets 1,668.
    expect([...perOrder.values()].sort((a, b) => a - b)).toEqual([1666, 1666, 1668]);
    expect(allocated).toBe(5000);
    expect(unallocated).toBe(0);
  });

  it('per_delivered with no delivered orders allocates nothing', () => {
    const result = allocateAdSpend({
      orders: [{ id: 'c1', totalMinor: 24900, revenueMinor: 0, status: 'cancelled', createdAt: new Date() }],
      totalMinor: 5000,
      mode: 'per_delivered_order',
    });
    expect(result.allocated).toBe(0);
    expect(result.unallocated).toBe(5000);
  });

  it('per_order includes cancelled orders in the split', () => {
    const all = [
      ...orders(2, [24900, 24900]),
      { id: 'c1', totalMinor: 24900, revenueMinor: 0, status: 'cancelled', createdAt: new Date() },
    ];
    const { perOrder, allocated } = allocateAdSpend({ orders: all, totalMinor: 5000, mode: 'per_order' });
    expect([...perOrder.values()].sort((a, b) => a - b)).toEqual([1666, 1666, 1668]);
    expect(allocated).toBe(5000);
  });

  it('revenue_based: half-up per line, remainder to the largest order', () => {
    const { perOrder, allocated, unallocated } = allocateAdSpend({
      orders: orders(3, [24900, 24900, 24900]),
      totalMinor: 1000,
      mode: 'revenue_based',
    });
    // 333.33… → 333 each, remainder 1 → largest gets 334.
    expect([...perOrder.values()].sort((a, b) => a - b)).toEqual([333, 333, 334]);
    expect(allocated).toBe(1000);
    expect(unallocated).toBe(0);
    const weighted = allocateAdSpend({
      orders: orders(2, [24900, 49800]),
      totalMinor: 5000,
      mode: 'revenue_based',
    });
    expect([...weighted.perOrder.values()].sort((a, b) => a - b)).toEqual([1667, 3333]);
  });

  it('manual: only explicitly allocated orders receive spend', () => {
    const result = allocateAdSpend({
      orders: orders(2, [24900, 24900]),
      totalMinor: 8000,
      mode: 'manual',
      manualAllocations: new Map([['order0', 5000]]),
    });
    expect(result.perOrder.get('order0')).toBe(5000);
    expect(result.perOrder.get('order1')).toBe(0);
    expect(result.allocated).toBe(5000);
    expect(result.unallocated).toBe(3000);
  });

  it('allocation is deterministic across runs', () => {
    const input = {
      orders: orders(4, [49800, 24900, 24900, 10000]),
      totalMinor: 7777,
      mode: 'revenue_based',
    };
    const a = allocateAdSpend(input);
    const b = allocateAdSpend(input);
    expect([...a.perOrder.entries()]).toEqual([...b.perOrder.entries()]);
    expect([...a.perOrder.values()].reduce((s, v) => s + v, 0)).toBe(7777);
  });
});

describe('ad allocation via the profit report', () => {
  async function seeded() {
    const owner = await makeOwner(app);
    const { store, variants } = await seedCatalog(app, owner, owner.workspace.id);
    const wsId = owner.workspace.id;
    const o1 = await makeDeliveredOrder(app, owner, wsId, { store, variants, qty: 1 });
    const o2 = await makeDeliveredOrder(app, owner, wsId, { store, variants, qty: 2 });
    const o3 = await makeCancelledOrder(app, owner, wsId, { store, variants });
    return { owner, wsId, o1, o2, o3 };
  }

  it('per_delivered (default): 5,000 / 2 delivered = 2,500 each; returned/cancelled get 0', async () => {
    const { owner, wsId } = await seeded();
    await createExpense(app, owner, wsId, { date: today, type: 'advertising', amountMinor: 5000 });
    const res = await profitReport(app, owner, wsId);
    expect(res.body.data.advertising.allocationMode).toBe('per_delivered_order');
    const rows = res.body.data.orders;
    expect(rows.filter((r) => r.status === 'delivered').every((r) => r.allocatedAds === 2500)).toBe(true);
    expect(rows.find((r) => r.status === 'cancelled').allocatedAds).toBe(0);
  });

  it('per_order: the cancelled order absorbs a share', async () => {
    const { owner, wsId } = await seeded();
    await createExpense(app, owner, wsId, { date: today, type: 'advertising', amountMinor: 5000 });
    const res = await profitReport(app, owner, wsId, '?adAllocationMode=per_order');
    expect(res.body.meta.adAllocationMode).toBe('per_order');
    const rows = res.body.data.orders;
    expect(rows.reduce((s, r) => s + r.allocatedAds, 0)).toBe(5000);
    expect(rows.find((r) => r.status === 'cancelled').allocatedAds).toBeGreaterThan(0);
  });

  it('revenue_based: shares follow delivered revenue', async () => {
    const { owner, wsId } = await seeded();
    await createExpense(app, owner, wsId, { date: today, type: 'advertising', amountMinor: 5000 });
    const res = await profitReport(app, owner, wsId, '?adAllocationMode=revenue_based');
    const delivered = res.body.data.orders.filter((r) => r.status === 'delivered');
    // Revenues 24,900 and 49,800 → shares 1,667 and 3,333.
    expect(delivered.map((r) => r.allocatedAds).sort((a, b) => a - b)).toEqual([1667, 3333]);
  });

  it('manual: only the listed order receives spend; the rest is unallocated', async () => {
    const { owner, wsId, o1 } = await seeded();
    await createExpense(app, owner, wsId, {
      date: today,
      type: 'advertising',
      amountMinor: 5000,
      allocation: 'manual',
      allocatedOrderIds: [String(o1._id)],
    });
    await createExpense(app, owner, wsId, { date: today, type: 'advertising', amountMinor: 3000 });
    const res = await profitReport(app, owner, wsId, '?adAllocationMode=manual');
    expect(res.body.data.advertising.totalSpend).toBe(8000);
    expect(res.body.data.advertising.allocated).toBe(5000);
    expect(res.body.data.advertising.unallocated).toBe(3000);
    const rows = res.body.data.orders;
    expect(rows.find((r) => r.orderId === String(o1._id)).allocatedAds).toBe(5000);
    expect(rows.filter((r) => r.orderId !== String(o1._id)).every((r) => r.allocatedAds === 0)).toBe(true);
  });

  it('workspace default mode is honoured when no override is passed', async () => {
    const { owner, wsId } = await seeded();
    await createExpense(app, owner, wsId, { date: today, type: 'advertising', amountMinor: 5000 });
    const patch = await request(app)
      .patch('/api/v1/finance/settings')
      .set(authHeaders(owner.cookies, wsId))
      .send({ adsAllocation: 'per_order' });
    expect(patch.status).toBe(200);
    const res = await profitReport(app, owner, wsId);
    expect(res.body.data.advertising.allocationMode).toBe('per_order');
    expect(res.body.data.orders.reduce((s, r) => s + r.allocatedAds, 0)).toBe(5000);
  });
});
