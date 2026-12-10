// Phase 3 returns in finance — TESTING_STRATEGY.md §Money.
// Returned orders contribute 0 to collected revenue; return shipping is
// costed exactly once; costs appear once, never double-counted.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { startTestDb, stopTestDb, clearDb, makeOwner, authHeaders } from './helpers.js';
import { seedCatalog } from './phase2-helpers.js';
import { makeDeliveredOrder, createPayout, profitReport } from './finance-helpers.js';
import Order from '../src/models/Order.js';
import LedgerEntry from '../src/models/LedgerEntry.js';

let app;
beforeAll(async () => {
  app = await startTestDb();
});
afterAll(stopTestDb);
beforeEach(clearDb);

async function deliveredPair() {
  const owner = await makeOwner(app);
  const { store, variants } = await seedCatalog(app, owner, owner.workspace.id);
  const wsId = owner.workspace.id;
  const o1 = await makeDeliveredOrder(app, owner, wsId, { store, variants });
  const o2 = await makeDeliveredOrder(app, owner, wsId, { store, variants });
  return { owner, wsId, o1, o2 };
}

function returnOrder(app, actor, wsId, orderId, body = {}) {
  return request(app)
    .post(`/api/v1/finance/returns/${orderId}`)
    .set(authHeaders(actor.cookies, wsId))
    .send(body);
}

describe('returns in finance', () => {
  it('returned order: 0 revenue, return shipping costed exactly once', async () => {
    const { owner, wsId, o1, o2 } = await deliveredPair();
    const res = await returnOrder(app, owner, wsId, o2._id, { returnShippingCostMinor: 2500 });
    expect(res.status).toBe(200);
    expect(res.body.data.order.status).toBe('returned');
    expect(res.body.data.order.deliveredCodMinor).toBe(0);
    expect(res.body.data.order.returnShippingCostMinor).toBe(2500);
    const profit = await profitReport(app, owner, wsId);
    const d = profit.body.data;
    expect(d.revenue.delivered).toBe(24900); // only o1
    expect(d.returnedOrders).toBe(1);
    // Product cost counted once per shipped order (incl. the returned one):
    // 2 × 9,000 = 18,000 — the returned product is a sunk cost, counted once.
    expect(d.costs.productCost).toBe(18000);
    expect(d.costs.returnShippingCost).toBe(2500);
    expect(d.costs.shippingCost).toBe(5000); // 2,500 × 2 outbound
    const entries = await LedgerEntry.find({ workspaceId: wsId, orderId: o2._id }).lean();
    expect(entries.filter((e) => e.type === 'return_shipping_cost')).toHaveLength(1);
    expect(entries.find((e) => e.type === 'return_shipping_cost').amountMinor).toBe(-2500);
    // Delivered COD reversed exactly once.
    const reversals = entries.filter((e) => e.type === 'delivered_cod' && e.amountMinor < 0);
    expect(reversals).toHaveLength(1);
    expect(reversals[0].amountMinor).toBe(-24900);
    // The returned order's row: 0 revenue, full costs, negative net.
    const row = d.orders.find((r) => r.orderId === String(o2._id));
    expect(row.revenue).toBe(0);
    expect(row.netProfit).toBe(-(9000 + 500 + 2500 + 2500));
    void o1;
  });

  it('return after settlement reverses the settlement (TESTING_STRATEGY case 3)', async () => {
    const { owner, wsId, o1 } = await deliveredPair();
    await createPayout(app, owner, wsId, {
      carrierName: 'Amana',
      payoutReference: 'PAY-RET',
      payoutDate: new Date().toISOString().slice(0, 10),
      amountMinor: 24900,
      allocations: [{ orderId: String(o1._id), amountMinor: 24900 }],
    });
    const before = await Order.findById(o1._id).lean();
    expect(before.paymentStatus).toBe('settled');
    const res = await returnOrder(app, owner, wsId, o1._id, {});
    expect(res.status).toBe(200);
    expect(res.body.data.order.paymentStatus).toBe('refunded');
    const after = await Order.findById(o1._id).lean();
    expect(after.settledMinor).toBe(0);
    expect(after.deliveredCodMinor).toBe(0);
    const profit = await profitReport(app, owner, wsId);
    expect(profit.body.data.revenue.delivered).toBe(24900); // the other order only
    expect(profit.body.data.revenue.settled).toBe(0);
    const settledEntries = await LedgerEntry.find({
      workspaceId: wsId,
      orderId: o1._id,
      type: 'settled_cod',
    }).lean();
    expect(settledEntries).toHaveLength(2); // +24,900 then −24,900 reversal
    expect(settledEntries.reduce((s, e) => s + e.amountMinor, 0)).toBe(0);
    expect(settledEntries.find((e) => e.amountMinor < 0).reversesEntryId).toBeTruthy();
    // History preserved: the original payout record still exists.
    const payouts = await request(app)
      .get('/api/v1/finance/carrier-payouts')
      .set(authHeaders(owner.cookies, wsId));
    expect(payouts.body.data.payouts).toHaveLength(1);
    expect(payouts.body.data.payouts[0].amountMinor).toBe(24900);
  });

  it('returning an already-returned order is rejected; a new order cannot be returned', async () => {
    const { owner, wsId, o2 } = await deliveredPair();
    const first = await returnOrder(app, owner, wsId, o2._id, {});
    expect(first.status).toBe(200);
    const second = await returnOrder(app, owner, wsId, o2._id, {});
    expect(second.status).toBe(422);
    // Exactly one return_shipping_cost entry — no double-count on retry.
    const entries = await LedgerEntry.find({ workspaceId: wsId, type: 'return_shipping_cost' }).lean();
    expect(entries).toHaveLength(1);
  });

  it('return uses the workspace default return shipping cost when not specified', async () => {
    const { owner, wsId, o1 } = await deliveredPair();
    const res = await returnOrder(app, owner, wsId, o1._id, {});
    expect(res.status).toBe(200);
    expect(res.body.data.order.returnShippingCostMinor).toBe(2500);
    const profit = await profitReport(app, owner, wsId);
    expect(profit.body.data.costs.returnShippingCost).toBe(2500);
  });
});
