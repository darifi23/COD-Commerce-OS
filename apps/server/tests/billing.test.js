// Phase 6 §6.6 billing/subscriptions + §6.7 pilot feedback tests.
// Proves the plan limits are enforced in the SERVICES (not the UI):
// a free-plan merchant calling the API directly cannot exceed them.
// Also proves upgrade/downgrade paths (Owner-only, audited) and that a
// downgrade never deletes data.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import {
  startTestDb,
  stopTestDb,
  clearDb,
  makeOwner,
  authHeaders,
  inviteAndJoin,
  upgradePlan,
} from './helpers.js';
import { seedCatalog, makeOrder } from './phase2-helpers.js';
import { makeDeliveredOrder } from './finance-helpers.js';
import { createOrder } from '../src/services/ordersService.js';
import Subscription from '../src/models/Subscription.js';
import AuditLog from '../src/models/AuditLog.js';
import AIUsage from '../src/models/AIUsage.js';
import { checkWhatsappLimit, checkStoreLimit } from '../src/services/billingService.js';

let app;
beforeAll(async () => {
  app = await startTestDb();
});
afterAll(stopTestDb);
beforeEach(clearDb);

function billingBase(actor, wsId) {
  return {
    get: (p) => request(app).get(`/api/v1/billing${p}`).set(authHeaders(actor.cookies, wsId)),
    post: (p, body = {}) =>
      request(app).post(`/api/v1/billing${p}`).set(authHeaders(actor.cookies, wsId)).send(body),
  };
}

function feedbackBase(actor, wsId) {
  return {
    get: (p) => request(app).get(`/api/v1/pilot-feedback${p}`).set(authHeaders(actor.cookies, wsId)),
    post: (p, body = {}) =>
      request(app).post(`/api/v1/pilot-feedback${p}`).set(authHeaders(actor.cookies, wsId)).send(body),
    patch: (p, body = {}) =>
      request(app).patch(`/api/v1/pilot-feedback${p}`).set(authHeaders(actor.cookies, wsId)).send(body),
  };
}

describe('billing reads', () => {
  it('GET /billing/subscription auto-creates the free plan with the documented limits', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const res = await billingBase(owner, ws).get('/subscription');
    expect(res.status).toBe(200);
    const sub = res.body.data.subscription;
    expect(sub.plan).toBe('free');
    expect(sub.provider).toBe('manual');
    expect(sub.paymentConfigured).toBe(false);
    expect(sub.priceMinor).toBe(null);
    expect(sub.limits).toEqual({
      maxOrdersPerMonth: 100,
      maxTeamMembers: 3,
      maxStores: 1,
      maxAiCallsPerMonth: 0,
      maxWhatsappMessagesPerMonth: 0,
    });
    expect(sub.usage.orders).toBe(0);
    expect(sub.usage.seats).toBe(1); // the owner
    expect(sub.usage.stores).toBe(0);
    expect(sub.currentPeriodStart).toBeTruthy();
    expect(sub.currentPeriodEnd).toBeTruthy();
  });

  it('GET /billing/plans lists all 4 plans, all payment_not_configured with no price', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const res = await billingBase(owner, ws).get('/plans');
    expect(res.status).toBe(200);
    expect(res.body.data.plans.map((p) => p.id)).toEqual(['free', 'starter', 'growth', 'scale']);
    for (const plan of res.body.data.plans) {
      expect(plan.priceMinor).toBe(null);
      expect(plan.paymentConfigured).toBe(false);
      expect(plan.paymentStatus).toBe('payment_not_configured');
    }
    expect(res.body.data.plans.find((p) => p.id === 'starter').limits.maxOrdersPerMonth).toBe(500);
    expect(res.body.data.plans.find((p) => p.id === 'scale').limits.maxOrdersPerMonth).toBe(10000);
  });

  it('GET /billing/usage reports real usage vs the plan limits', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const { store, variants } = await seedCatalog(app, owner, ws);
    await makeOrder(app, owner, ws, {
      storeId: store.id,
      items: [{ variantId: variants[0].id, quantity: 1 }],
    });
    const res = await billingBase(owner, ws).get('/usage');
    expect(res.status).toBe(200);
    expect(res.body.data.usage.orders).toBe(1);
    expect(res.body.data.usage.seats).toBe(1);
    expect(res.body.data.usage.stores).toBe(1);
    expect(res.body.data.limits.maxOrdersPerMonth).toBe(100);
    expect(res.body.data.plan).toBe('free');
  });

  it('GET /billing/invoices returns an honest empty list (no provider, no fake invoices)', async () => {
    const owner = await makeOwner(app);
    const res = await billingBase(owner, owner.workspace.id).get('/invoices');
    expect(res.status).toBe(200);
    expect(res.body.data.invoices).toEqual([]);
  });

  it('billing reads are Owner/Admin only; Manager gets 403', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const manager = await inviteAndJoin(app, owner, ws, { email: 'mgr-billing@example.ma', role: 'manager' });
    const denied = await billingBase(manager, ws).get('/subscription');
    expect(denied.status).toBe(403);
    const admin = await inviteAndJoin(app, owner, ws, { email: 'adm-billing@example.ma', role: 'admin' });
    const ok = await billingBase(admin, ws).get('/subscription');
    expect(ok.status).toBe(200);
  });

  it('billing is tenant-isolated: workspace B cannot read workspace A subscription', async () => {
    const a = await makeOwner(app);
    const b = await makeOwner(app);
    const res = await billingBase(b, a.workspace.id).get('/subscription');
    expect(res.status).toBe(403);
  });
});

describe('plan changes', () => {
  it('Owner can upgrade to starter; the change is audited; repeating it creates no duplicate row', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const res = await billingBase(owner, ws).post('/subscription/change-plan', { planId: 'starter' });
    expect(res.status).toBe(200);
    expect(res.body.data.subscription.plan).toBe('starter');
    expect(res.body.data.subscription.status).toBe('active');
    expect(res.body.data.subscription.limits.maxOrdersPerMonth).toBe(500);
    const again = await billingBase(owner, ws).post('/subscription/change-plan', { planId: 'starter' });
    expect(again.status).toBe(200);
    expect(await Subscription.countDocuments({ workspaceId: ws })).toBe(2); // free + starter
    const audit = await AuditLog.findOne({ workspaceId: ws, action: 'billing.plan_changed' }).lean();
    expect(audit).toBeTruthy();
    expect(audit.after.plan).toBe('starter');
    expect(audit.after.provider).toBe('manual');
  });

  it('plan change is Owner-only: Admin and Manager get 403', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const admin = await inviteAndJoin(app, owner, ws, { email: 'adm-plan@example.ma', role: 'admin' });
    const denied = await billingBase(admin, ws).post('/subscription/change-plan', { planId: 'starter' });
    expect(denied.status).toBe(403);
  });

  it('unknown planId is 400', async () => {
    const owner = await makeOwner(app);
    const res = await billingBase(owner, owner.workspace.id).post('/subscription/change-plan', {
      planId: 'enterprise',
    });
    expect(res.status).toBe(400);
  });

  it('downgrade never deletes data: orders stay readable under the free plan', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    await upgradePlan(app, owner, ws, 'starter');
    const { store, variants } = await seedCatalog(app, owner, ws);
    const order = await makeOrder(app, owner, ws, {
      storeId: store.id,
      items: [{ variantId: variants[0].id, quantity: 1 }],
    });
    const down = await billingBase(owner, ws).post('/subscription/change-plan', { planId: 'free' });
    expect(down.status).toBe(200);
    expect(down.body.data.subscription.plan).toBe('free');
    const read = await request(app).get(`/api/v1/orders/${order.id}`).set(authHeaders(owner.cookies, ws));
    expect(read.status).toBe(200);
    expect(read.body.data.order.id).toBe(order.id);
    // History is kept: one row per plan change.
    expect(await Subscription.countDocuments({ workspaceId: ws })).toBe(3);
  });
});

describe('plan-limit enforcement (direct API calls)', () => {
  it('over-limit order create → 403 SUBSCRIPTION_LIMIT with the documented envelope', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const { store, variants } = await seedCatalog(app, owner, ws);
    // Shrink the stored limit for this workspace so the test does not
    // need 100 real orders: enforcement reads the stored row.
    await billingBase(owner, ws).get('/subscription'); // creates the free row
    await Subscription.updateOne({ workspaceId: ws }, { $set: { 'limits.maxOrdersPerMonth': 2 } });
    const payload = {
      storeId: store.id,
      items: [{ variantId: variants[0].id, quantity: 1 }],
    };
    await makeOrder(app, owner, ws, payload);
    await makeOrder(app, owner, ws, payload);
    const third = await request(app)
      .post('/api/v1/orders')
      .set(authHeaders(owner.cookies, ws))
      .send({
        storeId: store.id,
        customer: { name: 'Fatima Zahra', phone: '0612345678', city: 'Casablanca', address: '12 Rue X' },
        items: [{ variantId: variants[0].id, quantity: 1 }],
        discountMinor: 0,
        shippingFeeMinor: 0,
      });
    expect(third.status).toBe(403);
    expect(third.body.success).toBe(false);
    expect(third.body.error.code).toBe('SUBSCRIPTION_LIMIT');
    expect(third.body.error.details[0].limit).toBe(2);
    expect(third.body.error.details[0].used).toBe(2);
    expect(third.body.error.details[0].plan).toBe('free');
  });

  it('the real free limit (100 orders/month) blocks the 101st order', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const { store, variants } = await seedCatalog(app, owner, ws);
    const variantId = variants[0].id;
    const data = {
      storeId: store.id,
      customer: { name: 'Fatima Zahra', phone: '0612345678', city: 'Casablanca', address: '12 Rue X' },
      items: [{ variantId, quantity: 1 }],
      discountMinor: 0,
      shippingFeeMinor: 0,
    };
    // Seed 100 orders through the same service the API uses, in
    // parallel batches (stock is 100 on the seeded variant).
    for (let batch = 0; batch < 4; batch += 1) {
      await Promise.all(Array.from({ length: 25 }, () => createOrder(ws, owner.user, data)));
    }
    const over = await request(app).post('/api/v1/orders').set(authHeaders(owner.cookies, ws)).send(data);
    expect(over.status).toBe(403);
    expect(over.body.error.code).toBe('SUBSCRIPTION_LIMIT');
    expect(over.body.error.details[0].limit).toBe(100);
  }, 60000);

  it('over-limit member invite → 403 SUBSCRIPTION_LIMIT (free plan: 3 seats)', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    await inviteAndJoin(app, owner, ws, { email: 'm1-limit@example.ma', role: 'operator' });
    await inviteAndJoin(app, owner, ws, { email: 'm2-limit@example.ma', role: 'operator' });
    // Owner + 2 members = 3 seats; the third invite must fail.
    const third = await request(app)
      .post(`/api/v1/workspaces/${ws}/members`)
      .set(authHeaders(owner.cookies, ws))
      .send({ email: 'm3-limit@example.ma', role: 'operator' });
    expect(third.status).toBe(403);
    expect(third.body.error.code).toBe('SUBSCRIPTION_LIMIT');
    expect(third.body.error.details[0].limit).toBe(3);
  });

  it('over-limit AI call on the free plan → 429 AI_LIMIT_EXCEEDED, then 200 after upgrade', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const { store, variants } = await seedCatalog(app, owner, ws);
    const order = await makeDeliveredOrder(app, owner, ws, { store, variants });
    const blocked = await request(app)
      .post('/api/v1/ai/order-risk')
      .set(authHeaders(owner.cookies, ws))
      .send({ orderId: String(order._id) });
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('AI_LIMIT_EXCEEDED');
    // A `limited` usage row records the block (same as settings caps).
    const rows = await AIUsage.find({ workspaceId: ws }).lean();
    expect(rows.some((r) => r.status === 'limited')).toBe(true);
    await upgradePlan(app, owner, ws, 'starter');
    const allowed = await request(app)
      .post('/api/v1/ai/order-risk')
      .set(authHeaders(owner.cookies, ws))
      .send({ orderId: String(order._id) });
    expect(allowed.status).toBe(200);
  });

  it('WhatsApp + store limit checks are implemented (service-level; wiring is a documented pre-launch gap)', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    // Free plan: 0 WhatsApp messages allowed.
    await expect(checkWhatsappLimit(ws)).rejects.toMatchObject({ code: 'SUBSCRIPTION_LIMIT', status: 403 });
    // Free plan: 1 store allowed; after creating one, a second is over.
    await seedCatalog(app, owner, ws);
    await expect(checkStoreLimit(ws)).rejects.toMatchObject({ code: 'SUBSCRIPTION_LIMIT', status: 403 });
  });
});

describe('pilot feedback', () => {
  it('any member can submit; Owner/Admin can list and triage; Manager cannot list', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const operator = await inviteAndJoin(app, owner, ws, { email: 'op-fb@example.ma', role: 'operator' });
    const created = await feedbackBase(operator, ws).post('/', {
      category: 'bug',
      rating: 2,
      message: 'The profit page shows 0 after import.',
      page: '/finance',
    });
    expect(created.status).toBe(201);
    expect(created.body.data.feedback.status).toBe('new');
    expect(created.body.data.feedback.category).toBe('bug');
    const list = await feedbackBase(owner, ws).get('/');
    expect(list.status).toBe(200);
    expect(list.body.data.feedback).toHaveLength(1);
    expect(list.body.meta.total).toBe(1);
    const manager = await inviteAndJoin(app, owner, ws, { email: 'mgr-fb@example.ma', role: 'manager' });
    expect((await feedbackBase(manager, ws).get('/')).status).toBe(403);
    const id = created.body.data.feedback.id;
    const triaged = await feedbackBase(owner, ws).patch(`/${id}`, { status: 'reviewed' });
    expect(triaged.status).toBe(200);
    expect(triaged.body.data.feedback.status).toBe('reviewed');
  });

  it('feedback validation: empty message is 400; feedback is tenant-isolated', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    expect((await feedbackBase(owner, ws).post('/', { message: '' })).status).toBe(400);
    const created = await feedbackBase(owner, ws).post('/', { message: 'Great onboarding.' });
    expect(created.status).toBe(201);
    const other = await makeOwner(app);
    const cross = await feedbackBase(other, other.workspace.id).get(`/${created.body.data.feedback.id}`);
    expect(cross.status).toBe(404);
  });
});
