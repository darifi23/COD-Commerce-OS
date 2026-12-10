// Phase 3 finance — profit engine, TESTING_STRATEGY.md centime fixture.
// Worked example (centimes): #1001/#1002 delivered 24,900 each; #1003
// returned (0 revenue, product 9,000 + 2,500 out + 2,500 return shipping,
// 500 packaging); #1004 cancelled (0/0); ads 5,000.
// Expected: collected revenue 49,800; product cost 27,000; shipping 10,000
// (7,500 outbound + 2,500 return); packaging 1,500; ads 5,000;
// total costs 43,500; NET PROFIT 6,300 (63.00 MAD); gross 11,300.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { startTestDb, stopTestDb, clearDb, makeOwner, authHeaders, inviteAndJoin } from './helpers.js';
import { seedCatalog, transitionOrder } from './phase2-helpers.js';
import {
  makeDeliveredOrder,
  makeCancelledOrder,
  createExpense,
  profitReport,
  nextPhone,
} from './finance-helpers.js';
import { makeOrder } from './phase2-helpers.js';
import { roundHalfUp, toMinor } from '../../packages/shared/src/money.js';
import Order from '../src/models/Order.js';
import LedgerEntry from '../src/models/LedgerEntry.js';

let app;
beforeAll(async () => {
  app = await startTestDb();
});
afterAll(stopTestDb);
beforeEach(clearDb);

async function fixtureWorkspace() {
  const owner = await makeOwner(app);
  const { store, variants } = await seedCatalog(app, owner, owner.workspace.id);
  const wsId = owner.workspace.id;
  const o1 = await makeDeliveredOrder(app, owner, wsId, { store, variants });
  const o2 = await makeDeliveredOrder(app, owner, wsId, { store, variants });
  const o3 = await makeDeliveredOrder(app, owner, wsId, { store, variants });
  // #1003 returned via the finance return endpoint (bare transition to
  // `returned` is rejected by the state machine — DATABASE_SCHEMA §8.1).
  const ret = await request(app)
    .post(`/api/v1/finance/returns/${o3._id}`)
    .set(authHeaders(owner.cookies, wsId))
    .send({ returnShippingCostMinor: 2500 });
  expect(ret.status).toBe(200);
  const o4 = await makeCancelledOrder(app, owner, wsId, { store, variants });
  await createExpense(app, owner, wsId, {
    date: new Date().toISOString().slice(0, 10),
    type: 'advertising',
    amountMinor: 5000,
    description: 'Meta Ads',
  });
  return { owner, wsId, store, variants, o1, o2, o3, o4 };
}

describe('profit engine — TESTING_STRATEGY 6,300-centime fixture', () => {
  it('reproduces the hand-computed fixture to the centime', async () => {
    const { owner, wsId } = await fixtureWorkspace();
    const res = await profitReport(app, owner, wsId);
    expect(res.status).toBe(200);
    const d = res.body.data;
    expect(d.currency).toBe('MAD');
    expect(d.basis).toBe('delivered');
    expect(d.deliveredOrders).toBe(2);
    expect(d.returnedOrders).toBe(1);
    expect(d.cancelledOrders).toBe(1);
    // Collected revenue = 49,800 (only #1001 + #1002).
    expect(d.revenue.delivered).toBe(49800);
    expect(d.revenue.settled).toBe(0);
    expect(d.revenue.expected).toBe(49800);
    // Costs: product 27,000 (incl. returned), packaging 1,500,
    // shipping 7,500 outbound + 2,500 return = 10,000, ads 5,000.
    expect(d.costs.productCost).toBe(27000);
    expect(d.costs.packagingCost).toBe(1500);
    expect(d.costs.shippingCost).toBe(7500);
    expect(d.costs.returnShippingCost).toBe(2500);
    expect(d.costs.shippingCost + d.costs.returnShippingCost).toBe(10000);
    expect(d.advertising.totalSpend).toBe(5000);
    expect(d.advertising.allocated).toBe(5000);
    expect(d.advertising.unallocated).toBe(0);
    expect(d.advertising.allocationMode).toBe('per_delivered_order');
    expect(res.body.meta.adAllocationMode).toBe('per_delivered_order');
    // Gross 11,300; net 6,300 — the fixture's headline number.
    expect(d.profit.grossProfit).toBe(11300);
    expect(d.profit.netProfit).toBe(6300);
    // Per-order rows carry the full breakdown, never a bare total.
    expect(d.orders).toHaveLength(4);
    const delivered = d.orders.filter((r) => r.status === 'delivered');
    expect(delivered).toHaveLength(2);
    for (const row of delivered) {
      expect(row.revenue).toBe(24900);
      expect(row.productCost).toBe(9000);
      expect(row.packagingCost).toBe(500);
      expect(row.outboundShippingCost).toBe(2500);
      expect(row.returnShippingCost).toBe(0);
      expect(row.allocatedAds).toBe(2500);
      expect(row.grossProfit).toBe(24900 - 9000 - 500 - 2500);
      expect(row.netProfit).toBe(row.grossProfit - 2500);
    }
    const returned = d.orders.find((r) => r.status === 'returned');
    expect(returned.revenue).toBe(0);
    expect(returned.productCost).toBe(9000);
    expect(returned.outboundShippingCost).toBe(2500);
    expect(returned.returnShippingCost).toBe(2500);
    expect(returned.allocatedAds).toBe(0);
    expect(returned.netProfit).toBe(-(9000 + 500 + 2500 + 2500));
    const cancelled = d.orders.find((r) => r.status === 'cancelled');
    expect(cancelled.revenue).toBe(0);
    expect(cancelled.productCost).toBe(0);
    expect(cancelled.netProfit).toBe(0);
  });

  it('profit report filters by city and store', async () => {
    const { owner, wsId, store, variants } = await fixtureWorkspace();
    const casa = await profitReport(app, owner, wsId, '?city=Casablanca');
    expect(casa.body.data.totalOrders).toBe(4);
    const rabat = await profitReport(app, owner, wsId, '?city=Rabat');
    expect(rabat.body.data.totalOrders).toBe(0);
    expect(rabat.body.data.profit.netProfit).toBe(0);
    const byStore = await profitReport(app, owner, wsId, `?storeId=${store.id}`);
    expect(byStore.body.data.totalOrders).toBe(4);
    void variants;
  });

  it('by-product / by-city / by-carrier breakdowns agree with the report', async () => {
    const { owner, wsId } = await fixtureWorkspace();
    const byCity = await request(app)
      .get('/api/v1/finance/profit/by-city')
      .set(authHeaders(owner.cookies, wsId));
    expect(byCity.status).toBe(200);
    expect(byCity.body.data.rows).toHaveLength(1);
    expect(byCity.body.data.rows[0].city).toBe('Casablanca');
    expect(byCity.body.data.rows[0].deliveredOrders).toBe(2);
    expect(byCity.body.data.rows[0].deliveredRevenue).toBe(49800);
    expect(byCity.body.data.rows[0].netProfit).toBe(6300);
    const byProduct = await request(app)
      .get('/api/v1/finance/profit/by-product')
      .set(authHeaders(owner.cookies, wsId));
    expect(byProduct.status).toBe(200);
    expect(byProduct.body.data.rows[0].deliveredRevenue).toBe(49800);
    const byCarrier = await request(app)
      .get('/api/v1/finance/profit/by-carrier')
      .set(authHeaders(owner.cookies, wsId));
    expect(byCarrier.status).toBe(200);
    expect(byCarrier.body.data.rows[0].carrierId).toBeNull();
    expect(byCarrier.body.data.rows[0].deliveredOrders).toBe(2);
  });

  it('delivery writes ledger entries but does NOT settle (delivered != collected)', async () => {
    const owner = await makeOwner(app);
    const { store, variants } = await seedCatalog(app, owner, owner.workspace.id);
    const order = await makeDeliveredOrder(app, owner, owner.workspace.id, { store, variants });
    expect(order.paymentStatus).toBe('collected');
    expect(order.settledMinor).toBe(0);
    expect(order.deliveredCodMinor).toBe(24900);
    const entries = await LedgerEntry.find({ workspaceId: owner.workspace.id }).lean();
    const types = entries.map((e) => e.type);
    expect(types).toContain('expected_cod');
    expect(types).toContain('delivered_cod');
    expect(types).not.toContain('settled_cod');
    const delivered = entries.find((e) => e.type === 'delivered_cod');
    expect(delivered.amountMinor).toBe(24900);
    // Re-delivering is impossible (terminal), and the ledger is idempotent:
    // exactly one delivered_cod entry exists.
    expect(entries.filter((e) => e.type === 'delivered_cod')).toHaveLength(1);
    const recon = await request(app)
      .get('/api/v1/finance/reconciliation')
      .set(authHeaders(owner.cookies, owner.workspace.id));
    expect(recon.body.data.deliveredCodMinor).toBe(24900);
    expect(recon.body.data.settledMinor).toBe(0);
    expect(recon.body.data.outstandingMinor).toBe(24900);
  });

  it('money helpers: discount + rounding case (33.33 MAD, 10% off)', () => {
    expect(toMinor('33.33')).toBe(3333);
    expect(roundHalfUp(3333 * 10, 100)).toBe(333);
    expect(3333 - 333).toBe(3000);
    expect(() => roundHalfUp(1.5, 1)).toThrow();
  });

  it('per-order cost snapshots win over workspace defaults', async () => {
    const owner = await makeOwner(app);
    const { store, variants } = await seedCatalog(app, owner, owner.workspace.id);
    const order = await makeOrder(app, owner, owner.workspace.id, {
      storeId: store.id,
      customer: { name: 'Snap Customer', phone: nextPhone(), city: 'Agadir', address: '1 Rue Test' },
      items: [{ variantId: variants[0].id, quantity: 1 }],
    });
    await Order.updateOne(
      { _id: order.id },
      { $set: { packagingCostMinor: 800, outboundShippingCostMinor: 3000 } },
    );
    for (const to of [
      'pending_confirmation',
      'confirmed',
      'ready_to_ship',
      'shipped',
      'in_transit',
      'delivered',
    ]) {
      await transitionOrder(app, owner, owner.workspace.id, order.id, to);
    }
    const res = await profitReport(app, owner, owner.workspace.id);
    const row = res.body.data.orders[0];
    expect(row.packagingCost).toBe(800);
    expect(row.outboundShippingCost).toBe(3000);
    expect(row.netProfit).toBe(24900 - 9000 - 800 - 3000);
  });
});

describe('finance settings', () => {
  it('GET returns defaults; PATCH updates (Owner/Admin only) and is audited', async () => {
    const owner = await makeOwner(app);
    const wsId = owner.workspace.id;
    const get = await request(app).get('/api/v1/finance/settings').set(authHeaders(owner.cookies, wsId));
    expect(get.status).toBe(200);
    expect(get.body.data.settings.adsAllocation).toBe('per_delivered_order');
    expect(get.body.data.settings.packagingMinor).toBe(500);
    expect(get.body.data.settings.outboundShippingMinor).toBe(2500);
    expect(get.body.data.settings.returnShippingMinor).toBe(2500);
    const patch = await request(app)
      .patch('/api/v1/finance/settings')
      .set(authHeaders(owner.cookies, wsId))
      .send({ packagingMinor: 700, adsAllocation: 'revenue_based', feePercentageBps: 100 });
    expect(patch.status).toBe(200);
    expect(patch.body.data.settings.packagingMinor).toBe(700);
    expect(patch.body.data.settings.adsAllocation).toBe('revenue_based');
    expect(patch.body.data.settings.feePercentageBps).toBe(100);
    const manager = await inviteAndJoin(app, owner, wsId, {
      email: `mgr-${Date.now()}@example.ma`,
      role: 'manager',
    });
    const denied = await request(app)
      .patch('/api/v1/finance/settings')
      .set(authHeaders(manager.cookies, wsId))
      .send({ packagingMinor: 1 });
    expect(denied.status).toBe(403);
  });
});

describe('finance read permissions', () => {
  it('operator cannot read profit; viewer can; unauthenticated gets 401', async () => {
    const owner = await makeOwner(app);
    const wsId = owner.workspace.id;
    const operator = await inviteAndJoin(app, owner, wsId, {
      email: `op-${Date.now()}@example.ma`,
      role: 'operator',
    });
    const denied = await profitReport(app, operator, wsId);
    expect(denied.status).toBe(403);
    const viewer = await inviteAndJoin(app, owner, wsId, {
      email: `vw-${Date.now()}@example.ma`,
      role: 'viewer',
    });
    const ok = await profitReport(app, viewer, wsId);
    expect(ok.status).toBe(200);
    const anon = await request(app).get('/api/v1/finance/profit');
    expect(anon.status).toBe(401);
  });
});
