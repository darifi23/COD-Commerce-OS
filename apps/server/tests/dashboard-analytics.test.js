// Phase 3 QA — dashboard overview, analytics, carriers (API docs §11, §9.1).
// Seeded on the TESTING_STRATEGY centime fixture: 2 delivered (24,900
// each), 1 returned (0 revenue, costs counted once), 1 cancelled (0/0),
// ads 5,000 → delivered revenue 49,800, net profit 6,300.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import { startTestDb, stopTestDb, clearDb, makeOwner, authHeaders, inviteAndJoin } from './helpers.js';
import { seedCatalog } from './phase2-helpers.js';
import { makeDeliveredOrder, makeCancelledOrder, createExpense, createPayout } from './finance-helpers.js';
import Order from '../src/models/Order.js';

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

function payoutBody(o1, o2, amount, ref = 'PAY-001') {
  return {
    carrierName: 'Amana',
    payoutReference: ref,
    payoutDate: new Date().toISOString().slice(0, 10),
    amountMinor: amount,
    allocations: [
      { orderId: String(o1._id), amountMinor: amount / 2 },
      ...(o2 ? [{ orderId: String(o2._id), amountMinor: amount / 2 }] : []),
    ],
  };
}

describe('dashboard overview', () => {
  it('returns the Dashboard KPI field names with real fixture values', async () => {
    const { owner, wsId } = await fixtureWorkspace();
    const res = await request(app)
      .get('/api/v1/dashboard/overview')
      .set(authHeaders(owner.cookies, wsId));
    expect(res.status).toBe(200);
    const d = res.body.data;
    expect(d.currency).toBe('MAD');
    expect(d.hasData).toBe(true);
    // Nothing settled yet: realised (settled-basis) profit is negative
    // (all costs sunk, 0 settled); expected profit is the unsettled
    // delivered revenue 49,800; delivered-basis net profit is 6,300.
    expect(d.kpis.realisedProfit).toBe(-43500);
    expect(d.kpis.expectedProfit).toBe(49800);
    expect(d.kpis.deliveredProfit).toBe(6300);
    expect(d.kpis.netProfit).toBe(6300);
    expect(d.kpis.outstandingCod).toBe(49800);
    expect(d.kpis.overdueCod).toBe(0);
    expect(d.kpis.deliveredRevenue).toBe(49800);
    expect(d.kpis.settledRevenue).toBe(0);
    expect(d.kpis.deliveredOrders).toBe(2);
    expect(d.kpis.totalOrders).toBe(4);
    expect(d.kpis.returnRate).toBeCloseTo(1 / 3, 4);
    expect(d.kpis.collectionRate).toBe(0);
    expect(d.funnel.delivered).toBe(2);
    expect(d.funnel.returned).toBe(1);
    expect(d.funnel.cancelled).toBe(1);
    expect(d.queues.confirmationQueue).toBe(0);
    expect(d.queues.reconciliationExceptions).toBe(0);
    expect(d.queues.lowStockCount).toBe(0);
    expect(d.topProducts).toHaveLength(1);
    expect(d.topProducts[0].deliveredRevenue).toBe(49800);
    expect(d.byCity).toHaveLength(1);
    expect(d.byCity[0].city).toBe('Casablanca');
  });

  it('realised profit becomes the net profit after a full payout', async () => {
    const { owner, wsId, o1, o2 } = await fixtureWorkspace();
    await createPayout(app, owner, wsId, payoutBody(o1, o2, 49800));
    const res = await request(app)
      .get('/api/v1/dashboard/overview')
      .set(authHeaders(owner.cookies, wsId));
    expect(res.status).toBe(200);
    expect(res.body.data.kpis.realisedProfit).toBe(6300);
    expect(res.body.data.kpis.expectedProfit).toBe(0);
    expect(res.body.data.kpis.outstandingCod).toBe(0);
    expect(res.body.data.kpis.collectionRate).toBe(1);
  });

  it('empty workspace returns zero KPIs and empty series, never fake data', async () => {
    const owner = await makeOwner(app);
    const res = await request(app)
      .get('/api/v1/dashboard/overview')
      .set(authHeaders(owner.cookies, owner.workspace.id));
    expect(res.status).toBe(200);
    expect(res.body.data.hasData).toBe(false);
    expect(res.body.data.kpis.deliveredProfit).toBe(0);
    expect(res.body.data.kpis.outstandingCod).toBe(0);
    expect(res.body.data.series).toHaveLength(30);
    expect(res.body.data.series.every((p) => p.deliveredRevenue === 0)).toBe(true);
  });

  it('rejects bad ranges; other workspace gets 403; operator gets 403; anon gets 401', async () => {
    const { owner, wsId } = await fixtureWorkspace();
    const badRange = await request(app)
      .get('/api/v1/dashboard/overview?startDate=2026-12-10&endDate=2026-12-01')
      .set(authHeaders(owner.cookies, wsId));
    expect(badRange.status).toBe(400);
    const tooLong = await request(app)
      .get('/api/v1/dashboard/overview?startDate=2025-01-01&endDate=2026-12-10')
      .set(authHeaders(owner.cookies, wsId));
    expect(tooLong.status).toBe(400);
    const other = await makeOwner(app);
    const cross = await request(app)
      .get('/api/v1/dashboard/overview')
      .set(authHeaders(other.cookies, wsId));
    expect(cross.status).toBe(403);
    const operator = await inviteAndJoin(app, owner, wsId, {
      email: `op-dash-${Date.now()}@example.ma`,
      role: 'operator',
    });
    const opDenied = await request(app)
      .get('/api/v1/dashboard/overview')
      .set(authHeaders(operator.cookies, wsId));
    expect(opDenied.status).toBe(403);
    const viewer = await inviteAndJoin(app, owner, wsId, {
      email: `vw-dash-${Date.now()}@example.ma`,
      role: 'viewer',
    });
    const viewerOk = await request(app)
      .get('/api/v1/dashboard/overview')
      .set(authHeaders(viewer.cookies, wsId));
    expect(viewerOk.status).toBe(200);
    const anon = await request(app).get('/api/v1/dashboard/overview');
    expect(anon.status).toBe(401);
  });
});

describe('analytics', () => {
  it('orders series totals match the fixture; buckets sum to the totals', async () => {
    const { owner, wsId } = await fixtureWorkspace();
    const res = await request(app)
      .get('/api/v1/analytics/orders')
      .set(authHeaders(owner.cookies, wsId));
    expect(res.status).toBe(200);
    const d = res.body.data;
    expect(d.groupBy).toBe('day');
    expect(d.totals).toEqual({ created: 4, delivered: 2, returned: 1, cancelled: 1 });
    expect(d.series).toHaveLength(30);
    expect(d.series.reduce((s, p) => s + p.created, 0)).toBe(4);
    expect(d.series.reduce((s, p) => s + p.delivered, 0)).toBe(2);
    expect(d.series.reduce((s, p) => s + p.returned, 0)).toBe(1);
    expect(d.series.reduce((s, p) => s + p.cancelled, 0)).toBe(1);
    const weekly = await request(app)
      .get('/api/v1/analytics/orders?groupBy=week')
      .set(authHeaders(owner.cookies, wsId));
    expect(weekly.status).toBe(200);
    expect(weekly.body.data.totals.created).toBe(4);
    const badGroup = await request(app)
      .get('/api/v1/analytics/orders?groupBy=hour')
      .set(authHeaders(owner.cookies, wsId));
    expect(badGroup.status).toBe(400);
  });

  it('revenue series totals match the profit report to the centime', async () => {
    const { owner, wsId } = await fixtureWorkspace();
    const res = await request(app)
      .get('/api/v1/analytics/revenue')
      .set(authHeaders(owner.cookies, wsId));
    expect(res.status).toBe(200);
    const d = res.body.data;
    expect(d.totals.deliveredRevenue).toBe(49800);
    expect(d.totals.settledRevenue).toBe(0);
    expect(d.totals.expectedRevenue).toBe(49800);
    expect(d.totals.netProfit).toBe(6300);
    expect(d.reportNetProfit).toBe(6300);
    expect(d.series.reduce((s, p) => s + p.netProfit, 0)).toBe(6300);
    // The Analytics page reads these exact keys.
    expect(d.series[0]).toHaveProperty('date');
    expect(d.series[0]).toHaveProperty('settledRevenue');
    expect(d.series[0]).toHaveProperty('expectedRevenue');
    expect(d.series[0]).toHaveProperty('netProfit');
  });

  it('delivery performance: rates and carrier/city rows from real orders', async () => {
    const { owner, wsId } = await fixtureWorkspace();
    const res = await request(app)
      .get('/api/v1/analytics/delivery-performance')
      .set(authHeaders(owner.cookies, wsId));
    expect(res.status).toBe(200);
    const d = res.body.data;
    expect(d.deliveredOrders).toBe(2);
    expect(d.totalOrders).toBe(4);
    expect(d.deliveryRate).toBe(0.5);
    expect(d.returnRate).toBeCloseTo(1 / 3, 4);
    expect(typeof d.avgDaysToDeliver).toBe('number');
    expect(d.avgDaysToDeliver).toBeGreaterThanOrEqual(0);
    expect(d.byCity).toHaveLength(1);
    expect(d.byCity[0].city).toBe('Casablanca');
    expect(d.byCity[0].deliveredOrders).toBe(2);
    expect(d.byCity[0].totalOrders).toBe(4);
    expect(d.byCity[0].deliveryRate).toBe(0.5);
    expect(d.byCarrier).toHaveLength(1);
    expect(d.byCarrier[0].carrierId).toBeNull();
    expect(d.byCarrier[0].deliveredOrders).toBe(2);
  });

  it('customers: repeat rate and top customers from real order history', async () => {
    const { owner, wsId } = await fixtureWorkspace();
    const res = await request(app)
      .get('/api/v1/analytics/customers')
      .set(authHeaders(owner.cookies, wsId));
    expect(res.status).toBe(200);
    const d = res.body.data;
    expect(d.totalCustomers).toBe(4);
    expect(d.repeatCustomers).toBe(0);
    expect(d.repeatRate).toBe(0);
    expect(d.topCustomers).toHaveLength(4);
    expect(d.topCustomers[0].deliveredRevenue).toBe(24900);
    expect(d.topCustomers[0].totalOrders).toBe(1);
  });

  it('analytics are workspace-scoped and operator-gated', async () => {
    const { owner, wsId } = await fixtureWorkspace();
    const other = await makeOwner(app);
    for (const path of ['/api/v1/analytics/orders', '/api/v1/analytics/revenue', '/api/v1/analytics/customers']) {
      const cross = await request(app).get(path).set(authHeaders(other.cookies, wsId));
      expect(cross.status).toBe(403);
    }
    const operator = await inviteAndJoin(app, owner, wsId, {
      email: `op-an-${Date.now()}@example.ma`,
      role: 'operator',
    });
    const denied = await request(app)
      .get('/api/v1/analytics/orders')
      .set(authHeaders(operator.cookies, wsId));
    expect(denied.status).toBe(403);
  });
});

describe('carriers', () => {
  it('empty list when nothing seen; payout carrier appears by name', async () => {
    const { owner, wsId, o1, o2 } = await fixtureWorkspace();
    const empty = await request(app).get('/api/v1/carriers').set(authHeaders(owner.cookies, wsId));
    expect(empty.status).toBe(200);
    expect(empty.body.data.carriers).toEqual([]);
    await createPayout(app, owner, wsId, payoutBody(o1, o2, 49800));
    const res = await request(app).get('/api/v1/carriers').set(authHeaders(owner.cookies, wsId));
    expect(res.status).toBe(200);
    expect(res.body.data.carriers).toHaveLength(1);
    const carrier = res.body.data.carriers[0];
    expect(carrier.name).toBe('Amana');
    expect(carrier.carrierName).toBe('Amana');
    expect(carrier.carrierId).toBeNull();
    expect(carrier.id).toBe('name:Amana');
    expect(carrier.source).toBe('payout');
    expect(carrier.payoutCount).toBe(1);
  });

  it('carriers are workspace-scoped and operator-gated', async () => {
    const { wsId } = await fixtureWorkspace();
    const other = await makeOwner(app);
    const cross = await request(app).get('/api/v1/carriers').set(authHeaders(other.cookies, wsId));
    expect(cross.status).toBe(403);
    const anon = await request(app).get('/api/v1/carriers');
    expect(anon.status).toBe(401);
  });
});

describe('profit by-carrier names', () => {
  it('carrier rows show the payout carrierName, not the raw carrierId', async () => {
    const { owner, wsId, o1, o2 } = await fixtureWorkspace();
    // Give the delivered orders a carrierId, then settle them with a
    // payout carrying that same carrierId string + the name 'Amana'.
    const carrierId = new mongoose.Types.ObjectId();
    await Order.updateMany(
      { workspaceId: wsId, status: 'delivered' },
      { $set: { carrierId } },
    );
    await createPayout(app, owner, wsId, {
      ...payoutBody(o1, o2, 49800),
      carrierId: String(carrierId),
    });
    const res = await request(app)
      .get('/api/v1/finance/profit/by-carrier')
      .set(authHeaders(owner.cookies, wsId));
    expect(res.status).toBe(200);
    // Two rows: the carrier's delivered orders, plus the unassigned
    // returned/cancelled orders.
    expect(res.body.data.rows).toHaveLength(2);
    const carrierRow = res.body.data.rows.find((r) => r.carrierId === String(carrierId));
    expect(carrierRow).toBeDefined();
    expect(carrierRow.name).toBe('Amana');
    expect(carrierRow).toHaveProperty('returnRate');
    expect(carrierRow).not.toHaveProperty('deliveryRate');
  });
});
