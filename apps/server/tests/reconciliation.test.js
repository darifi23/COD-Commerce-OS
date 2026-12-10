// Phase 3 reconciliation — settlement ONLY via an explicit CarrierPayout.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { startTestDb, stopTestDb, clearDb, makeOwner, authHeaders, inviteAndJoin } from './helpers.js';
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

async function twoDelivered() {
  const owner = await makeOwner(app);
  const { store, variants } = await seedCatalog(app, owner, owner.workspace.id);
  const wsId = owner.workspace.id;
  const o1 = await makeDeliveredOrder(app, owner, wsId, { store, variants });
  const o2 = await makeDeliveredOrder(app, owner, wsId, { store, variants });
  return { owner, wsId, o1, o2 };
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

describe('reconciliation', () => {
  it('outstanding is 49,800 before payout and 0 after a full payout', async () => {
    const { owner, wsId, o1, o2 } = await twoDelivered();
    const before = await request(app)
      .get('/api/v1/finance/reconciliation')
      .set(authHeaders(owner.cookies, wsId));
    expect(before.body.data.expectedCodMinor).toBe(49800);
    expect(before.body.data.deliveredCodMinor).toBe(49800);
    expect(before.body.data.settledMinor).toBe(0);
    expect(before.body.data.outstandingMinor).toBe(49800);
    const payout = await createPayout(app, owner, wsId, payoutBody(o1, o2, 49800));
    expect(payout.status).toBe('received');
    expect(payout.outstandingMinor).toBe(0);
    const after = await request(app)
      .get('/api/v1/finance/reconciliation')
      .set(authHeaders(owner.cookies, wsId));
    expect(after.body.data.settledMinor).toBe(49800);
    expect(after.body.data.outstandingMinor).toBe(0);
    const orders = await Order.find({ workspaceId: wsId }).lean();
    for (const o of orders) {
      expect(o.paymentStatus).toBe('settled');
      expect(o.settledMinor).toBe(24900);
    }
    const settled = await LedgerEntry.find({ workspaceId: wsId, type: 'settled_cod' }).lean();
    expect(settled).toHaveLength(2);
    expect(settled.reduce((s, e) => s + e.amountMinor, 0)).toBe(49800);
    // Profit report now shows settled revenue separately from delivered.
    const profit = await profitReport(app, owner, wsId);
    expect(profit.body.data.revenue.settled).toBe(49800);
    expect(profit.body.data.revenue.delivered).toBe(49800);
  });

  it('partial payout leaves the remainder outstanding (24,900 of 49,800)', async () => {
    const { owner, wsId, o1 } = await twoDelivered();
    await createPayout(app, owner, wsId, {
      carrierName: 'Amana',
      payoutReference: 'PAY-PARTIAL',
      payoutDate: new Date().toISOString().slice(0, 10),
      amountMinor: 24900,
      allocations: [{ orderId: String(o1._id), amountMinor: 24900 }],
    });
    const recon = await request(app)
      .get('/api/v1/finance/reconciliation')
      .set(authHeaders(owner.cookies, wsId));
    expect(recon.body.data.settledMinor).toBe(24900);
    expect(recon.body.data.outstandingMinor).toBe(24900);
    const o1After = await Order.findById(o1._id).lean();
    expect(o1After.paymentStatus).toBe('settled');
    expect(o1After.settledMinor).toBe(24900);
    const exceptions = await request(app)
      .get('/api/v1/finance/reconciliation/exceptions')
      .set(authHeaders(owner.cookies, wsId));
    expect(exceptions.body.data.exceptions.some((e) => e.type === 'short_paid')).toBe(false); // not overdue yet
  });

  it('double-settle is rejected: same order twice, over-allocation, sum mismatch', async () => {
    const { owner, wsId, o1, o2 } = await twoDelivered();
    await createPayout(app, owner, wsId, payoutBody(o1, o2, 49800));
    const again = await request(app)
      .post('/api/v1/finance/carrier-payouts')
      .set(authHeaders(owner.cookies, wsId))
      .send(payoutBody(o1, o2, 49800, 'PAY-002'));
    expect(again.status).toBe(422);
    const over = await request(app)
      .post('/api/v1/finance/carrier-payouts')
      .set(authHeaders(owner.cookies, wsId))
      .send({
        carrierName: 'Amana',
        payoutReference: 'PAY-003',
        payoutDate: new Date().toISOString().slice(0, 10),
        amountMinor: 25000,
        allocations: [{ orderId: String(o1._id), amountMinor: 25000 }],
      });
    expect(over.status).toBe(422);
    const mismatch = await request(app)
      .post('/api/v1/finance/carrier-payouts')
      .set(authHeaders(owner.cookies, wsId))
      .send({
        carrierName: 'Amana',
        payoutReference: 'PAY-004',
        payoutDate: new Date().toISOString().slice(0, 10),
        amountMinor: 49800,
        allocations: [{ orderId: String(o1._id), amountMinor: 100 }],
      });
    expect(mismatch.status).toBe(422);
    // A non-delivered order can never be settled.
    const dup = await request(app)
      .post('/api/v1/finance/carrier-payouts')
      .set(authHeaders(owner.cookies, wsId))
      .send({
        carrierName: 'Amana',
        payoutReference: 'PAY-005',
        payoutDate: new Date().toISOString().slice(0, 10),
        amountMinor: 24900,
        allocations: [{ orderId: String(o1._id), amountMinor: 24900 }],
      });
    expect(dup.status).toBe(422);
    // Duplicate payout reference → 409.
    const refDup = await request(app)
      .post('/api/v1/finance/carrier-payouts')
      .set(authHeaders(owner.cookies, wsId))
      .send(payoutBody(o1, o2, 49800, 'PAY-001'));
    expect(refDup.status).toBe(409);
  });

  it('disputing a payout reverses the settlement with reversal ledger entries', async () => {
    const { owner, wsId, o1, o2 } = await twoDelivered();
    const payout = await createPayout(app, owner, wsId, payoutBody(o1, o2, 49800));
    const disputed = await request(app)
      .patch(`/api/v1/finance/carrier-payouts/${payout.id}`)
      .set(authHeaders(owner.cookies, wsId))
      .send({ status: 'disputed' });
    expect(disputed.status).toBe(200);
    expect(disputed.body.data.payout.status).toBe('disputed');
    const recon = await request(app)
      .get('/api/v1/finance/reconciliation')
      .set(authHeaders(owner.cookies, wsId));
    expect(recon.body.data.settledMinor).toBe(0);
    expect(recon.body.data.outstandingMinor).toBe(49800);
    const orders = await Order.find({ workspaceId: wsId }).lean();
    for (const o of orders) {
      expect(o.paymentStatus).toBe('collected');
      expect(o.settledMinor).toBe(0);
    }
    const reversals = await LedgerEntry.find({
      workspaceId: wsId,
      type: 'settled_cod',
      amountMinor: { $lt: 0 },
    }).lean();
    expect(reversals).toHaveLength(2);
    expect(reversals.every((e) => e.reversesEntryId)).toBe(true);
    // The original payout record still exists (never edited, only status).
    const kept = await request(app)
      .get(`/api/v1/finance/carrier-payouts/${payout.id}`)
      .set(authHeaders(owner.cookies, wsId));
    expect(kept.status).toBe(200);
    expect(kept.body.data.payout.amountMinor).toBe(49800);
  });

  it('payouts are Owner/Admin only; Manager gets 403', async () => {
    const { owner, wsId, o1, o2 } = await twoDelivered();
    const manager = await inviteAndJoin(app, owner, wsId, {
      email: `mgr-${Date.now()}@example.ma`,
      role: 'manager',
    });
    const denied = await request(app)
      .post('/api/v1/finance/carrier-payouts')
      .set(authHeaders(manager.cookies, wsId))
      .send(payoutBody(o1, o2, 49800));
    expect(denied.status).toBe(403);
  });

  it('reconciliation alias /api/v1/reconciliation returns the same summary', async () => {
    const { owner, wsId } = await twoDelivered();
    const res = await request(app).get('/api/v1/reconciliation').set(authHeaders(owner.cookies, wsId));
    expect(res.status).toBe(200);
    expect(res.body.data.outstandingMinor).toBe(49800);
    expect(res.body.meta.basis).toBe('settled_vs_expected');
  });

  it('payout CSV import matches by order number; unmatched lines become exceptions', async () => {
    const { owner, wsId, o1 } = await twoDelivered();
    const csv = `payoutReference,orderNumber,amountMinor\nPAY-CSV-1,${o1.orderNumber},24900\nPAY-CSV-1,CMD-999999,1000\n`;
    const res = await request(app)
      .post('/api/v1/finance/carrier-payouts/import?carrierName=Amana')
      .set(authHeaders(owner.cookies, wsId))
      .attach('file', Buffer.from(csv), 'payout.csv');
    expect(res.status).toBe(202);
    expect(res.body.data.payouts).toHaveLength(1);
    expect(res.body.data.payouts[0].amountMinor).toBe(24900);
    expect(res.body.data.exceptions).toHaveLength(1);
    expect(res.body.data.exceptions[0].type).toBe('unmatched_payout_line');
    const recon = await request(app)
      .get('/api/v1/finance/reconciliation')
      .set(authHeaders(owner.cookies, wsId));
    expect(recon.body.data.settledMinor).toBe(24900);
  });

  it('workspace B cannot read workspace A finance (404, record unchanged)', async () => {
    const { owner, wsId, o1, o2 } = await twoDelivered();
    const payout = await createPayout(app, owner, wsId, payoutBody(o1, o2, 49800));
    const other = await makeOwner(app);
    const otherWs = other.workspace.id;
    const get = await request(app)
      .get(`/api/v1/finance/carrier-payouts/${payout.id}`)
      .set(authHeaders(other.cookies, otherWs));
    expect(get.status).toBe(404);
    const list = await request(app).get('/api/v1/finance/expenses').set(authHeaders(other.cookies, otherWs));
    expect(list.status).toBe(200);
    expect(list.body.data.expenses).toHaveLength(0);
    const profit = await profitReport(app, other, otherWs);
    expect(profit.body.data.totalOrders).toBe(0);
    const kept = await Order.findById(o1._id).lean();
    expect(kept.paymentStatus).toBe('settled');
  });
});
