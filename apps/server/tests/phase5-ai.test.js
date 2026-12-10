// Phase 5 AI Gateway + features tests — limits (429), usage recording,
// deterministic vs mock labelling, features never mutating data.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { startTestDb, stopTestDb, clearDb, makeOwner, authHeaders, upgradePlan } from './helpers.js';
import { seedCatalog } from './phase2-helpers.js';
import { makeDeliveredOrder } from './finance-helpers.js';
import Order from '../src/models/Order.js';
import LedgerEntry from '../src/models/LedgerEntry.js';
import AIUsage from '../src/models/AIUsage.js';

let app;
beforeAll(async () => {
  app = await startTestDb();
});
afterAll(stopTestDb);
beforeEach(clearDb);

function aiBase(actor, wsId) {
  return {
    get: (p) => request(app).get(`/api/v1/ai${p}`).set(authHeaders(actor.cookies, wsId)),
    post: (p, body = {}) =>
      request(app).post(`/api/v1/ai${p}`).set(authHeaders(actor.cookies, wsId)).send(body),
    patch: (p, body = {}) =>
      request(app).patch(`/api/v1/ai${p}`).set(authHeaders(actor.cookies, wsId)).send(body),
  };
}

async function deliveredFixture() {
  const owner = await makeOwner(app);
  const ws = owner.workspace.id;
  // Phase 6 §6.6: the free plan allows 0 AI calls/month, so AI fixtures
  // run on the starter plan (100 calls/month). The free-plan block is
  // proven by apps/server/tests/billing.test.js.
  await upgradePlan(app, owner, ws, 'starter');
  const { store, variants } = await seedCatalog(app, owner, ws);
  const order = await makeDeliveredOrder(app, owner, ws, { store, variants });
  return { owner, ws, order };
}

describe('AI settings + gateway limits', () => {
  it('defaults to deterministic + enabled; patching provider + caps works', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const get = await aiBase(owner, ws).get('/settings');
    expect(get.status).toBe(200);
    expect(get.body.data.settings.provider).toBe('deterministic');
    expect(get.body.data.settings.enabled).toBe(true);
    const patched = await aiBase(owner, ws).patch('/settings', {
      provider: 'mock_llm',
      monthlyCallLimit: 10,
      monthlyLimitMinor: 1000,
    });
    expect(patched.status).toBe(200);
    expect(patched.body.data.settings.provider).toBe('mock_llm');
    expect(patched.body.data.settings.monthlyCallLimit).toBe(10);
  });

  it('monthly call cap → 429 AI_LIMIT_EXCEEDED on the second call, usage rows recorded', async () => {
    const { owner, ws, order } = await deliveredFixture();
    await aiBase(owner, ws).patch('/settings', { monthlyCallLimit: 1 });
    const first = await aiBase(owner, ws).post('/order-risk', { orderId: String(order._id) });
    expect(first.status).toBe(200);
    const second = await aiBase(owner, ws).post('/order-risk', { orderId: String(order._id) });
    expect(second.status).toBe(429);
    expect(second.body.error.code).toBe('AI_LIMIT_EXCEEDED');
    const usage = await aiBase(owner, ws).get('/usage');
    expect(usage.status).toBe(200);
    expect(usage.body.data.month.calls).toBe(2); // 1 completed + 1 limited
    const rows = await AIUsage.find({ workspaceId: ws }).lean();
    expect(rows.some((r) => r.status === 'completed')).toBe(true);
    expect(rows.some((r) => r.status === 'limited')).toBe(true);
  });

  it('monthly cost cap of 0 with mock provider → 429 on the first call', async () => {
    const { owner, ws, order } = await deliveredFixture();
    await aiBase(owner, ws).patch('/settings', { provider: 'mock_llm', monthlyLimitMinor: 0 });
    const res = await aiBase(owner, ws).post('/order-risk', { orderId: String(order._id) });
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('AI_LIMIT_EXCEEDED');
  });

  it('disabled AI → 422 AI_DISABLED', async () => {
    const { owner, ws, order } = await deliveredFixture();
    await aiBase(owner, ws).patch('/settings', { enabled: false });
    const res = await aiBase(owner, ws).post('/suggest-message', { orderId: String(order._id) });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('AI_DISABLED');
  });
});

describe('AI features', () => {
  it('suggest-message is deterministic, labelled, cost 0, and never mutates orders/finance', async () => {
    const { owner, ws, order } = await deliveredFixture();
    const orderBefore = await Order.findById(order._id).lean();
    const ledgerBefore = await LedgerEntry.countDocuments({ workspaceId: ws });
    const res = await aiBase(owner, ws).post('/suggest-message', {
      orderId: String(order._id),
      tone: 'friendly',
    });
    expect(res.status).toBe(200);
    expect(res.body.data.message).toContain(order.orderNumber);
    expect(res.body.data.mode).toBe('deterministic');
    expect(res.body.data.provider).toBe('deterministic');
    expect(res.body.data.usage.costMinor).toBe(0);
    const orderAfter = await Order.findById(order._id).lean();
    expect(orderAfter).toEqual(orderBefore);
    expect(await LedgerEntry.countDocuments({ workspaceId: ws })).toBe(ledgerBefore);
    const rows = await AIUsage.find({ workspaceId: ws, feature: 'suggest_message' }).lean();
    expect(rows).toHaveLength(1);
    expect(rows[0].costMinor).toBe(0);
  });

  it('mock provider labels output [MOCK] and charges from the mock rate table', async () => {
    const { owner, ws, order } = await deliveredFixture();
    await aiBase(owner, ws).patch('/settings', { provider: 'mock_llm' });
    const res = await aiBase(owner, ws).post('/suggest-message', {
      orderId: String(order._id),
      tone: 'brief',
    });
    expect(res.status).toBe(200);
    expect(res.body.data.message).toContain('[MOCK]');
    expect(res.body.data.mode).toBe('mock');
    expect(res.body.data.provider).toBe('mock_llm');
    expect(res.body.data.usage.costMinor).toBeGreaterThan(0);
    const rows = await AIUsage.find({ workspaceId: ws, feature: 'suggest_message' }).lean();
    expect(rows).toHaveLength(1);
    expect(rows[0].costMinor).toBe(res.body.data.usage.costMinor);
  });

  it('order-risk scores from real history with reasons', async () => {
    const { owner, ws, order } = await deliveredFixture();
    // New customer, 249 MAD order, no delivered history before this one:
    // the delivered order itself counts, so the score is low/medium.
    const res = await aiBase(owner, ws).post('/order-risk', { orderId: String(order._id) });
    expect(res.status).toBe(200);
    expect(res.body.data.riskScore).toBeGreaterThanOrEqual(0);
    expect(res.body.data.riskScore).toBeLessThanOrEqual(100);
    expect(['low', 'medium', 'high']).toContain(res.body.data.level);
    expect(Array.isArray(res.body.data.reasons)).toBe(true);
    expect(res.body.data.reasons.length).toBeGreaterThan(0);
  });

  it('summary + explain-performance report real aggregates', async () => {
    const { owner, ws } = await deliveredFixture();
    const summary = await aiBase(owner, ws).post('/summary', {});
    expect(summary.status).toBe(200);
    expect(summary.body.data.summary).toContain('1 orders created');
    expect(summary.body.data.data.deliveredOrders).toBe(1);
    expect(summary.body.data.data.deliveredRevenueMinor).toBe(24900);
    expect(summary.body.data.mode).toBe('deterministic');
    const explain = await aiBase(owner, ws).post('/explain-performance', {});
    expect(explain.status).toBe(200);
    expect(explain.body.data.explanation).toContain('249.00 MAD');
    expect(explain.body.data.data.netProfitMinor).toBeGreaterThan(0);
    const rows = await AIUsage.find({ workspaceId: ws }).lean();
    expect(rows).toHaveLength(2);
  });

  it('suggest-message for an unknown order is 404 and records no usage', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const res = await aiBase(owner, ws).post('/suggest-message', {
      orderId: '000000000000000000000000',
    });
    expect(res.status).toBe(404);
    expect(await AIUsage.countDocuments({ workspaceId: ws })).toBe(0);
  });
});
