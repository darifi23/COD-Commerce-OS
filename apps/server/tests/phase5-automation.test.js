// Phase 5 automation tests — rules CRUD + permissions/isolation, trigger
// matching, loop guard + idempotency, retry/dead-letter, starter templates.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { startTestDb, stopTestDb, clearDb, makeOwner, inviteAndJoin, authHeaders } from './helpers.js';
import { seedCatalog, makeOrder, transitionOrder, orderPayload } from './phase2-helpers.js';
import { nextPhone } from './finance-helpers.js';
import AutomationRule from '../src/models/AutomationRule.js';
import AutomationRun from '../src/models/AutomationRun.js';
import AutomationTask from '../src/models/AutomationTask.js';
import Message from '../src/models/Message.js';
import Order from '../src/models/Order.js';
import { triggerAutomation } from '../src/services/automationService.js';

let app;
beforeAll(async () => {
  app = await startTestDb();
});
afterAll(stopTestDb);
beforeEach(clearDb);

async function waitFor(fn, timeoutMs = 15000, intervalMs = 100) {
  const deadline = Date.now() + timeoutMs;
  let last;
  for (;;) {
    try {
      const result = await fn();
      if (result) return result;
    } catch (err) {
      last = err;
    }
    if (Date.now() > deadline) throw last || new Error('waitFor timed out');
    await new Promise((r) => setTimeout(r, intervalMs));
  }
}

function createRule(agent, wsId, body) {
  return request(app).post('/api/v1/automation/rules').set(authHeaders(agent.cookies, wsId)).send(body);
}

const taskRule = (overrides = {}) => ({
  name: 'Test task rule',
  trigger: 'order_created',
  conditions: [],
  actions: [{ type: 'create_task', title: 'Follow up {{orderNumber}}', dueHours: 24 }],
  enabled: true,
  ...overrides,
});

describe('automation rules CRUD + permissions + isolation', () => {
  it('owner creates/lists/updates/deletes a rule; validation rejects risky actions', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const created = await createRule(owner, ws, taskRule());
    expect(created.status).toBe(201);
    expect(created.body.data.rule.id).toBeTruthy();
    expect(created.body.data.rule.enabled).toBe(true);
    const ruleId = created.body.data.rule.id;
    // A risky action type (change order status / money) is not a valid action.
    const risky = await createRule(owner, ws, {
      name: 'Risky',
      trigger: 'order_created',
      actions: [{ type: 'set_order_status', note: 'delivered' }],
      enabled: true,
    });
    expect(risky.status).toBe(400);
    const list = await request(app).get('/api/v1/automation/rules').set(authHeaders(owner.cookies, ws));
    expect(list.status).toBe(200);
    expect(list.body.data.rules).toHaveLength(1);
    const patched = await request(app)
      .patch(`/api/v1/automation/rules/${ruleId}`)
      .set(authHeaders(owner.cookies, ws))
      .send({ enabled: false });
    expect(patched.status).toBe(200);
    expect(patched.body.data.rule.enabled).toBe(false);
    const deleted = await request(app)
      .delete(`/api/v1/automation/rules/${ruleId}`)
      .set(authHeaders(owner.cookies, ws));
    expect(deleted.status).toBe(200);
    const gone = await request(app)
      .get(`/api/v1/automation/rules/${ruleId}`)
      .set(authHeaders(owner.cookies, ws));
    expect(gone.status).toBe(404);
  });

  it('operator cannot manage rules but can read runs; viewer can read rules; other workspace gets 403', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const created = await createRule(owner, ws, taskRule());
    expect(created.status).toBe(201);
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
    const opCreate = await createRule(operator, ws, taskRule({ name: 'Op rule' }));
    expect(opCreate.status).toBe(403);
    const opRuns = await request(app).get('/api/v1/automation/runs').set(authHeaders(operator.cookies, ws));
    expect(opRuns.status).toBe(200);
    const viewerList = await request(app)
      .get('/api/v1/automation/rules')
      .set(authHeaders(viewer.cookies, ws));
    expect(viewerList.status).toBe(200);
    const other = await makeOwner(app);
    const cross = await request(app).get('/api/v1/automation/rules').set(authHeaders(other.cookies, ws));
    expect(cross.status).toBe(403);
    const crossOne = await request(app)
      .get(`/api/v1/automation/rules/${created.body.data.rule.id}`)
      .set(authHeaders(other.cookies, ws));
    expect(crossOne.status).toBe(403);
  });
});

describe('automation trigger matching', () => {
  it('fires when trigger + conditions match and creates the task; skips on non-matching conditions', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const { store, variants } = await seedCatalog(app, owner, ws);
    // Matching rule: Casablanca orders over 100 MAD.
    await createRule(owner, ws, {
      name: 'Casablanca big orders',
      trigger: 'order_created',
      conditions: [
        { field: 'city', operator: 'eq', value: 'Casablanca' },
        { field: 'totalMinor', operator: 'gte', value: 10000 },
      ],
      actions: [{ type: 'create_task', title: 'Call {{customerName}} for {{orderNumber}}' }],
      enabled: true,
    });
    // Non-matching rule: Rabat only.
    await createRule(owner, ws, {
      name: 'Rabat only',
      trigger: 'order_created',
      conditions: [{ field: 'city', operator: 'eq', value: 'Rabat' }],
      actions: [{ type: 'create_task', title: 'Rabat task {{orderNumber}}' }],
      enabled: true,
    });
    const order = await makeOrder(app, owner, ws, {
      storeId: store.id,
      customer: { name: 'Fatima Zahra', phone: nextPhone(), city: 'Casablanca', address: '12 Rue Test' },
      items: orderPayload(variants[0].id, 1),
    });
    const run = await waitFor(async () => {
      const r = await AutomationRun.findOne({
        workspaceId: ws,
        orderId: order.id,
        status: 'succeeded',
      }).lean();
      return r || null;
    });
    expect(run).toBeTruthy();
    const tasks = await AutomationTask.find({ workspaceId: ws }).lean();
    expect(tasks).toHaveLength(1);
    expect(tasks[0].title).toContain(order.orderNumber);
    expect(tasks[0].title).toContain('Fatima Zahra');
    // Exactly one run: the Rabat rule never fired.
    const allRuns = await AutomationRun.find({ workspaceId: ws }).lean();
    expect(allRuns).toHaveLength(1);
  });

  it('disabled rules never fire', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const { store, variants } = await seedCatalog(app, owner, ws);
    await createRule(owner, ws, taskRule({ enabled: false }));
    await makeOrder(app, owner, ws, {
      storeId: store.id,
      customer: { name: 'Fatima Zahra', phone: nextPhone(), city: 'Casablanca', address: '12 Rue Test' },
      items: orderPayload(variants[0].id, 1),
    });
    await new Promise((r) => setTimeout(r, 500));
    expect(await AutomationRun.countDocuments({ workspaceId: ws })).toBe(0);
    expect(await AutomationTask.countDocuments({ workspaceId: ws })).toBe(0);
  });
});

describe('automation loop guard + idempotency', () => {
  it('depth above 3 creates no runs', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const { store, variants } = await seedCatalog(app, owner, ws);
    const order = await makeOrder(app, owner, ws, {
      storeId: store.id,
      customer: { name: 'Fatima Zahra', phone: nextPhone(), city: 'Casablanca', address: '12 Rue Test' },
      items: orderPayload(variants[0].id, 1),
    });
    // Rule created AFTER the order, so the order creation fired nothing.
    await createRule(owner, ws, taskRule());
    const orderDoc = await Order.findById(order.id).lean();
    const result = await triggerAutomation(ws, 'order_created', orderDoc, {
      eventId: 'evt:depth-test',
      depth: 4,
    });
    expect(result.skipped).toBe('max_depth_exceeded');
    expect(await AutomationRun.countDocuments({ workspaceId: ws })).toBe(0);
  });

  it('same rule + order + event fires at most once', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const { store, variants } = await seedCatalog(app, owner, ws);
    await createRule(owner, ws, taskRule());
    const order = await makeOrder(app, owner, ws, {
      storeId: store.id,
      customer: { name: 'Fatima Zahra', phone: nextPhone(), city: 'Casablanca', address: '12 Rue Test' },
      items: orderPayload(variants[0].id, 1),
    });
    const orderDoc = await Order.findById(order.id).lean();
    // The order creation already fired once (eventId = its OrderEvent id).
    // Re-triggering with a fixed eventId twice must dedupe to one run.
    await triggerAutomation(ws, 'order_created', orderDoc, { eventId: 'evt:dedupe-1' });
    await triggerAutomation(ws, 'order_created', orderDoc, { eventId: 'evt:dedupe-1' });
    await triggerAutomation(ws, 'order_created', orderDoc, { eventId: 'evt:dedupe-1' });
    const runs = await AutomationRun.find({ workspaceId: ws, eventId: 'evt:dedupe-1' }).lean();
    expect(runs).toHaveLength(1);
  });
});

describe('automation retry / dead-letter', () => {
  it('a run with an unknown action fails visibly, retries, then goes dead', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const { store, variants } = await seedCatalog(app, owner, ws);
    const created = await createRule(owner, ws, taskRule());
    const ruleId = created.body.data.rule.id;
    // Unknown action types cannot pass API validation — simulate a bad
    // rule reaching the DB (e.g. a manual edit) and prove the run fails
    // loudly instead of silently pretending it ran.
    await AutomationRule.updateOne(
      { _id: ruleId },
      { $set: { actions: [{ type: 'bogus_action', note: 'boom' }] } },
    );
    const order = await makeOrder(app, owner, ws, {
      storeId: store.id,
      customer: { name: 'Fatima Zahra', phone: nextPhone(), city: 'Casablanca', address: '12 Rue Test' },
      items: orderPayload(variants[0].id, 1),
    });
    const dead = await waitFor(async () => {
      const r = await AutomationRun.findOne({ workspaceId: ws, orderId: order.id, status: 'dead' }).lean();
      return r || null;
    });
    expect(dead).toBeTruthy();
    expect(dead.attempts).toBe(3);
    expect(dead.error).toMatch(/Unknown automation action type/);
    const viaApi = await request(app)
      .get(`/api/v1/automation/runs?status=dead`)
      .set(authHeaders(owner.cookies, ws));
    expect(viaApi.status).toBe(200);
    expect(viaApi.body.data.runs.some((r) => r.id === String(dead._id))).toBe(true);
  });
});

describe('starter templates', () => {
  it('seed is idempotent and templates are disabled by default', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const first = await request(app)
      .post('/api/v1/automation/rules/templates/seed')
      .set(authHeaders(owner.cookies, ws))
      .send({});
    expect(first.status).toBe(201);
    expect(first.body.data.seeded).toBe(3);
    expect(first.body.data.created).toHaveLength(3);
    expect(first.body.data.created.every((r) => r.enabled === false)).toBe(true);
    const second = await request(app)
      .post('/api/v1/automation/rules/templates/seed')
      .set(authHeaders(owner.cookies, ws))
      .send({});
    expect(second.status).toBe(201);
    expect(second.body.data.seeded).toBe(0);
    expect(second.body.data.skipped).toHaveLength(3);
    const list = await request(app).get('/api/v1/automation/rules').set(authHeaders(owner.cookies, ws));
    expect(list.body.data.rules).toHaveLength(3);
  });

  it('high-value template creates a follow-up task when enabled', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const { store, variants } = await seedCatalog(app, owner, ws);
    await request(app)
      .post('/api/v1/automation/rules/templates/seed')
      .set(authHeaders(owner.cookies, ws))
      .send({});
    const rules = await request(app).get('/api/v1/automation/rules').set(authHeaders(owner.cookies, ws));
    const highValue = rules.body.data.rules.find((r) => r.templateKey === 'starter:high_value_follow_up');
    expect(highValue).toBeTruthy();
    await request(app)
      .post(`/api/v1/automation/rules/${highValue.id}/enable`)
      .set(authHeaders(owner.cookies, ws))
      .send({});
    // 3 × 249 MAD = 747 MAD ≥ 500 MAD threshold.
    const order = await makeOrder(app, owner, ws, {
      storeId: store.id,
      customer: { name: 'Fatima Zahra', phone: nextPhone(), city: 'Casablanca', address: '12 Rue Test' },
      items: orderPayload(variants[0].id, 3),
    });
    const task = await waitFor(async () => {
      const t = await AutomationTask.findOne({ workspaceId: ws, orderId: order.id }).lean();
      return t || null;
    });
    expect(task.title).toContain(order.orderNumber);
    expect(task.title).toContain('747.00');
  });

  it('no-answer template creates a retry task on the no_answer transition', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const { store, variants } = await seedCatalog(app, owner, ws);
    await request(app)
      .post('/api/v1/automation/rules/templates/seed')
      .set(authHeaders(owner.cookies, ws))
      .send({});
    const rules = await request(app).get('/api/v1/automation/rules').set(authHeaders(owner.cookies, ws));
    const noAnswer = rules.body.data.rules.find((r) => r.templateKey === 'starter:no_answer_retry');
    await request(app)
      .post(`/api/v1/automation/rules/${noAnswer.id}/enable`)
      .set(authHeaders(owner.cookies, ws))
      .send({});
    const order = await makeOrder(app, owner, ws, {
      storeId: store.id,
      customer: { name: 'Fatima Zahra', phone: nextPhone(), city: 'Casablanca', address: '12 Rue Test' },
      items: orderPayload(variants[0].id, 1),
    });
    await transitionOrder(app, owner, ws, order.id, 'pending_confirmation');
    await transitionOrder(app, owner, ws, order.id, 'no_answer');
    const task = await waitFor(async () => {
      const t = await AutomationTask.findOne({ workspaceId: ws, orderId: order.id }).lean();
      return t || null;
    });
    expect(task.title).toMatch(/Retry call/);
    expect(task.title).toContain(order.orderNumber);
  });

  it('new-order confirmation template sends a WhatsApp message when enabled + consented + connected', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const phone = nextPhone();
    // Consented customer first — order creation reuses this customer.
    const cust = await request(app)
      .post('/api/v1/customers')
      .set(authHeaders(owner.cookies, ws))
      .send({ firstName: 'Fatima', lastName: 'Zahra', phone, whatsappConsent: 'granted' });
    expect(cust.status).toBe(201);
    const integ = await request(app)
      .post('/api/v1/integrations')
      .set(authHeaders(owner.cookies, ws))
      .send({
        provider: 'whatsapp',
        name: 'WhatsApp — Test',
        adapter: 'mock',
        credentials: {
          phoneNumberId: '123456789012345',
          accessToken: 'mock-access-token-123',
          appSecret: 'x',
        },
      });
    expect(integ.status).toBe(201);
    const health = await request(app)
      .post(`/api/v1/integrations/${integ.body.data.integration.id}/health-check`)
      .set(authHeaders(owner.cookies, ws))
      .send({});
    expect(health.status).toBe(200);
    const tpl = await request(app)
      .post('/api/v1/integrations/whatsapp/templates')
      .set(authHeaders(owner.cookies, ws))
      .send({
        name: 'order_confirmation',
        language: 'en',
        category: 'utility',
        body: 'Hello {{1}}, order {{2}}.',
      });
    expect(tpl.status).toBe(201);
    await request(app)
      .post('/api/v1/automation/rules/templates/seed')
      .set(authHeaders(owner.cookies, ws))
      .send({});
    const rules = await request(app).get('/api/v1/automation/rules').set(authHeaders(owner.cookies, ws));
    const confirm = rules.body.data.rules.find((r) => r.templateKey === 'starter:new_order_confirmation');
    await request(app)
      .post(`/api/v1/automation/rules/${confirm.id}/enable`)
      .set(authHeaders(owner.cookies, ws))
      .send({});
    const { store, variants } = await seedCatalog(app, owner, ws);
    const order = await makeOrder(app, owner, ws, {
      storeId: store.id,
      customer: { name: 'Fatima Zahra', phone, city: 'Casablanca', address: '12 Rue Test' },
      items: orderPayload(variants[0].id, 1),
    });
    const msg = await waitFor(async () => {
      const m = await Message.findOne({ workspaceId: ws, orderId: order.id, status: 'sent' }).lean();
      return m || null;
    });
    expect(msg.templateName).toBe('order_confirmation');
    const run = await AutomationRun.findOne({
      workspaceId: ws,
      orderId: order.id,
      status: 'succeeded',
    }).lean();
    expect(run).toBeTruthy();
  });
});
