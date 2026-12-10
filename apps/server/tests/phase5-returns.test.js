// Phase 5 returns tests — full workflow (stock restored, finance once,
// order returned, settled reversal), exchange, reject, validation,
// permissions/isolation, and the Phase 3 endpoint still working.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { startTestDb, stopTestDb, clearDb, makeOwner, inviteAndJoin, authHeaders } from './helpers.js';
import { seedCatalog, makeOrder, transitionOrder, orderPayload } from './phase2-helpers.js';
import { makeDeliveredOrder, createPayout, profitReport, nextPhone } from './finance-helpers.js';
import Order from '../src/models/Order.js';
import ProductVariant from '../src/models/ProductVariant.js';
import StockMovement from '../src/models/StockMovement.js';
import LedgerEntry from '../src/models/LedgerEntry.js';

let app;
beforeAll(async () => {
  app = await startTestDb();
});
afterAll(stopTestDb);
beforeEach(clearDb);

function returnsBase(actor, wsId) {
  return {
    get: (p) => request(app).get(`/api/v1/returns${p}`).set(authHeaders(actor.cookies, wsId)),
    post: (p, body = {}) =>
      request(app).post(`/api/v1/returns${p}`).set(authHeaders(actor.cookies, wsId)).send(body),
  };
}

async function requestReturn(actor, wsId, orderId, body = {}) {
  return returnsBase(actor, wsId).post('/', { orderId, reason: 'customer_refused', ...body });
}

async function fullReturnToReceived(actor, wsId, order, { restock = true } = {}) {
  const req = await requestReturn(actor, wsId, order._id, { restock });
  expect(req.status).toBe(201);
  const id = req.body.data.return.id;
  const appr = await returnsBase(actor, wsId).post(`/${id}/approve`);
  expect(appr.status).toBe(200);
  const recv = await returnsBase(actor, wsId).post(`/${id}/receive`);
  expect(recv.status).toBe(200);
  return recv.body.data.return;
}

describe('returns full flow', () => {
  it('request → approve → receive restocks, refund returns the order with finance applied once', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const { store, variants } = await seedCatalog(app, owner, ws);
    const variantId = variants[0].id;
    const before = await ProductVariant.findById(variantId).lean();
    expect(before.stockQuantity).toBe(100);
    const order = await makeDeliveredOrder(app, owner, ws, { store, variants });
    const afterOrder = await ProductVariant.findById(variantId).lean();
    expect(afterOrder.stockQuantity).toBe(99);
    const ret = await fullReturnToReceived(owner, ws, order);
    expect(ret.status).toBe('restocked');
    const afterRestock = await ProductVariant.findById(variantId).lean();
    expect(afterRestock.stockQuantity).toBe(100);
    const moves = await StockMovement.find({ workspaceId: ws, variantId, reason: 'return_restock' }).lean();
    expect(moves).toHaveLength(1);
    expect(moves[0].delta).toBe(1);
    const freshOrder = await Order.findById(order._id).lean();
    expect(freshOrder.items[0].returnedQuantity).toBe(1);
    // Order is still delivered until the refund applies the finance effect.
    expect(freshOrder.status).toBe('delivered');
    const refund = await returnsBase(owner, ws).post(`/${ret.id}/refund`);
    expect(refund.status).toBe(200);
    expect(refund.body.data.return.status).toBe('refunded');
    const done = await Order.findById(order._id).lean();
    expect(done.status).toBe('returned');
    expect(done.deliveredCodMinor).toBe(0);
    expect(done.settledMinor).toBe(0);
    expect(done.paymentStatus).toBe('cod_pending');
    expect(done.returnShippingCostMinor).toBe(2500);
    const profit = await profitReport(app, owner, ws);
    expect(profit.body.data.revenue.delivered).toBe(0);
    expect(profit.body.data.costs.returnShippingCost).toBe(2500);
    const entries = await LedgerEntry.find({ workspaceId: ws, orderId: order._id }).lean();
    expect(entries.filter((e) => e.type === 'return_shipping_cost')).toHaveLength(1);
    expect(entries.filter((e) => e.type === 'delivered_cod' && e.amountMinor < 0)).toHaveLength(1);
  });

  it('return after settlement reverses the settlement and refunds payment', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const { store, variants } = await seedCatalog(app, owner, ws);
    const order = await makeDeliveredOrder(app, owner, ws, { store, variants });
    await createPayout(app, owner, ws, {
      carrierName: 'Amana',
      payoutReference: 'PAY-P5-RET',
      payoutDate: new Date().toISOString().slice(0, 10),
      amountMinor: 24900,
      allocations: [{ orderId: String(order._id), amountMinor: 24900 }],
    });
    expect((await Order.findById(order._id).lean()).paymentStatus).toBe('settled');
    const ret = await fullReturnToReceived(owner, ws, order);
    const refund = await returnsBase(owner, ws).post(`/${ret.id}/refund`);
    expect(refund.status).toBe(200);
    const done = await Order.findById(order._id).lean();
    expect(done.paymentStatus).toBe('refunded');
    expect(done.settledMinor).toBe(0);
    const settled = await LedgerEntry.find({
      workspaceId: ws,
      orderId: order._id,
      type: 'settled_cod',
    }).lean();
    expect(settled).toHaveLength(2);
    expect(settled.reduce((s, e) => s + e.amountMinor, 0)).toBe(0);
    const profit = await profitReport(app, owner, ws);
    expect(profit.body.data.revenue.settled).toBe(0);
  });

  it('exchange creates a linked replacement order and returns the original', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const { store, variants } = await seedCatalog(app, owner, ws);
    const order = await makeDeliveredOrder(app, owner, ws, { store, variants });
    const ret = await fullReturnToReceived(owner, ws, order);
    const exch = await returnsBase(owner, ws).post(`/${ret.id}/exchange`);
    expect(exch.status).toBe(200);
    expect(exch.body.data.return.status).toBe('exchanged');
    const replacement = exch.body.data.replacementOrder;
    expect(replacement).toBeTruthy();
    expect(replacement.status).toBe('new');
    expect(replacement.id).not.toBe(String(order._id));
    expect(replacement.items[0].quantity).toBe(1);
    expect(exch.body.data.return.replacementOrderId).toBe(replacement.id);
    const done = await Order.findById(order._id).lean();
    expect(done.status).toBe('returned');
    expect(done.deliveredCodMinor).toBe(0);
  });

  it('reject leaves the order delivered; receive without restock does not touch stock', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const { store, variants } = await seedCatalog(app, owner, ws);
    const order = await makeDeliveredOrder(app, owner, ws, { store, variants });
    const req = await requestReturn(owner, ws, order._id, { reason: 'damaged' });
    expect(req.status).toBe(201);
    const rejected = await returnsBase(owner, ws).post(`/${req.body.data.return.id}/reject`, {
      notes: 'Not eligible',
    });
    expect(rejected.status).toBe(200);
    expect(rejected.body.data.return.status).toBe('rejected');
    expect((await Order.findById(order._id).lean()).status).toBe('delivered');
    // Second return, no restock.
    const ret2 = await fullReturnToReceived(owner, ws, order, { restock: false });
    expect(ret2.status).toBe('received');
    expect(ret2.restock).toBe(false);
    const variant = await ProductVariant.findById(variants[0].id).lean();
    expect(variant.stockQuantity).toBe(99); // still reserved, not restocked
    expect(await StockMovement.countDocuments({ workspaceId: ws, reason: 'return_restock' })).toBe(0);
  });

  it('refund on an order already returned via the Phase 3 endpoint does not double-count finance', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const { store, variants } = await seedCatalog(app, owner, ws);
    const order = await makeDeliveredOrder(app, owner, ws, { store, variants });
    // Phase 3 endpoint still works.
    const legacy = await request(app)
      .post(`/api/v1/finance/returns/${order._id}`)
      .set(authHeaders(owner.cookies, ws))
      .send({});
    expect(legacy.status).toBe(200);
    expect(legacy.body.data.order.status).toBe('returned');
    // A Return can still be tracked for the already-returned order.
    const ret = await fullReturnToReceived(owner, ws, order);
    expect(ret.status).toBe('restocked');
    const refund = await returnsBase(owner, ws).post(`/${ret.id}/refund`);
    expect(refund.status).toBe(200);
    const entries = await LedgerEntry.find({ workspaceId: ws, orderId: order._id }).lean();
    expect(entries.filter((e) => e.type === 'return_shipping_cost')).toHaveLength(1);
    expect(entries.filter((e) => e.type === 'delivered_cod' && e.amountMinor < 0)).toHaveLength(1);
  });
});

describe('returns validation + permissions + isolation', () => {
  it('cannot request a return for a new order; cannot double-request; wrong order in flow is rejected', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const { store, variants } = await seedCatalog(app, owner, ws);
    const order = await makeOrder(app, owner, ws, {
      storeId: store.id,
      customer: { name: 'Fatima Zahra', phone: nextPhone(), city: 'Casablanca', address: '12 Rue Test' },
      items: orderPayload(variants[0].id, 1),
    });
    const bad = await requestReturn(owner, ws, order.id);
    expect(bad.status).toBe(422);
    const delivered = await makeDeliveredOrder(app, owner, ws, { store, variants });
    const first = await requestReturn(owner, ws, delivered._id);
    expect(first.status).toBe(201);
    const second = await requestReturn(owner, ws, delivered._id);
    expect(second.status).toBe(409);
    const id = first.body.data.return.id;
    // Receive before approve is rejected.
    const early = await returnsBase(owner, ws).post(`/${id}/receive`);
    expect(early.status).toBe(422);
    // Quantity above the ordered quantity is rejected.
    await returnsBase(owner, ws).post(`/${id}/reject`, {});
    const over = await requestReturn(owner, ws, delivered._id, {
      items: [{ variantId: variants[0].id, quantity: 99 }],
    });
    expect(over.status).toBe(422);
    void transitionOrder;
  });

  it('operator cannot manage returns; viewer can read; other workspace gets 403', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const { store, variants } = await seedCatalog(app, owner, ws);
    const order = await makeDeliveredOrder(app, owner, ws, { store, variants });
    const operator = await inviteAndJoin(app, owner, ws, {
      email: `op-${Date.now()}@example.ma`,
      role: 'operator',
      name: 'Op User',
    });
    const viewer = await inviteAndJoin(app, owner, ws, {
      email: `view-${Date.now()}@example.ma`,
      role: 'viewer',
      name: 'View User',
    });
    const opReq = await requestReturn(operator, ws, order._id);
    expect(opReq.status).toBe(403);
    const ok = await requestReturn(owner, ws, order._id);
    expect(ok.status).toBe(201);
    const viewerGet = await returnsBase(viewer, ws).get(`/${ok.body.data.return.id}`);
    expect(viewerGet.status).toBe(200);
    const other = await makeOwner(app);
    const cross = await returnsBase(other, ws).get(`/${ok.body.data.return.id}`);
    expect(cross.status).toBe(403);
  });
});
