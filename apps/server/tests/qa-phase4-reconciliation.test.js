// QA reconciliation tests (Phase 4 integration pass, 2026-12-10).
// Regressions for the mismatches/bugs found when reconciling the
// parallel backend and frontend builds — NOT in the Phase 4 delivery
// file, so a failure here names the QA fix, not the original task.
// Tests use mongodb-memory-server only; no live Atlas, no live provider.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { startTestDb, stopTestDb, clearDb, makeOwner, authHeaders } from './helpers.js';
import { seedCatalog, makeOrder, transitionOrder, orderPayload } from './phase2-helpers.js';
import JobRecord from '../src/models/JobRecord.js';
import Expense from '../src/models/Expense.js';
import LedgerEntry from '../src/models/LedgerEntry.js';
import Order from '../src/models/Order.js';

let app;

beforeAll(async () => {
  app = await startTestDb();
});

afterAll(async () => {
  await stopTestDb();
});

beforeEach(async () => {
  await clearDb();
});

async function waitFor(fn, timeoutMs = 10000, intervalMs = 100) {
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

async function seedReadyOrder(owner, workspaceId) {
  const { store, variants } = await seedCatalog(app, owner, workspaceId);
  const order = await makeOrder(app, owner, workspaceId, {
    storeId: store.id,
    items: orderPayload(variants[0].id, 1),
  });
  await transitionOrder(app, owner, workspaceId, order.id, 'confirmed');
  await transitionOrder(app, owner, workspaceId, order.id, 'ready_to_ship');
  return order;
}

describe('QA: partial unique indexes (sparse-null 11000)', () => {
  it('two orders without externalOrderId in one workspace both succeed', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const { store, variants } = await seedCatalog(app, owner, ws);
    const o1 = await makeOrder(app, owner, ws, {
      storeId: store.id,
      customer: { name: 'A', phone: '0611111111', city: 'Agadir', address: '1 Rue' },
      items: orderPayload(variants[0].id, 1),
    });
    const o2 = await makeOrder(app, owner, ws, {
      storeId: store.id,
      customer: { name: 'B', phone: '0622222222', city: 'Agadir', address: '2 Rue' },
      items: orderPayload(variants[0].id, 1),
    });
    expect(o1.id).not.toBe(o2.id);
    // A real duplicate externalOrderId is still rejected.
    const dup = await request(app)
      .post('/api/v1/orders')
      .set(authHeaders(owner.cookies, ws))
      .send({
        storeId: store.id,
        customer: { name: 'C', phone: '0633333333', city: 'Agadir', address: '3 Rue' },
        items: orderPayload(variants[0].id, 1),
        externalOrderId: o1.externalOrderId ?? 'EXT-1',
      });
    // o1 has no externalOrderId, so EXT-1 is free the first time…
    expect(dup.status).toBe(201);
    const dup2 = await request(app)
      .post('/api/v1/orders')
      .set(authHeaders(owner.cookies, ws))
      .send({
        storeId: store.id,
        customer: { name: 'D', phone: '0644444444', city: 'Agadir', address: '4 Rue' },
        items: orderPayload(variants[0].id, 1),
        externalOrderId: 'EXT-1',
      });
    expect(dup2.status).toBe(409);
  });

  it('rows with a null idempotencyKey / providerMessageId do not collide', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    // JobRecords created without an idempotency key (carrier.sync jobs).
    await JobRecord.create({ workspaceId: ws, name: 'carrier.sync', payload: {} });
    await JobRecord.create({ workspaceId: ws, name: 'carrier.sync', payload: {} });
    expect(await JobRecord.countDocuments({ workspaceId: ws })).toBe(2);
    // Expenses / ledger entries without an idempotency key.
    await Expense.create({
      workspaceId: ws,
      type: 'other',
      amountMinor: 100,
      date: new Date(),
      createdBy: owner.user.id,
    });
    await Expense.create({
      workspaceId: ws,
      type: 'other',
      amountMinor: 200,
      date: new Date(),
      createdBy: owner.user.id,
    });
    await LedgerEntry.create({
      workspaceId: ws,
      type: 'other_expense',
      amountMinor: -100,
      date: new Date(),
      direction: 'debit',
    });
    await LedgerEntry.create({
      workspaceId: ws,
      type: 'other_expense',
      amountMinor: -200,
      date: new Date(),
      direction: 'debit',
    });
    // …but a real duplicate idempotency key is still rejected.
    await expect(
      Expense.create({
        workspaceId: ws,
        type: 'other',
        amountMinor: 100,
        date: new Date(),
        createdBy: owner.user.id,
        idempotencyKey: 'idem-1',
      }),
    ).resolves.toBeTruthy();
    await expect(
      Expense.create({
        workspaceId: ws,
        type: 'other',
        amountMinor: 100,
        date: new Date(),
        createdBy: owner.user.id,
        idempotencyKey: 'idem-1',
      }),
    ).rejects.toMatchObject({ code: 11000 });
    expect(await Order.countDocuments({ workspaceId: ws })).toBe(0);
  });
});

describe('QA: provider-keyed integration routes (§12.2)', () => {
  it('connects WhatsApp by provider key, health reports connected', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const connect = await request(app)
      .post('/api/v1/integrations/whatsapp/connect')
      .set(authHeaders(owner.cookies, ws))
      .send({
        config: {
          accessToken: 'mock-access-token-123',
          phoneNumberId: '123456789012345',
          businessAccountId: '987654321098765',
        },
      });
    expect(connect.status).toBe(200);
    expect(connect.body.data.integration.status).toBe('connected');
    expect(connect.body.data.integration.provider).toBe('whatsapp');
    expect(connect.body.data.health.status).toBe('connected');
    expect(JSON.stringify(connect.body)).not.toContain('mock-access-token-123');

    const health = await request(app)
      .get('/api/v1/integrations/whatsapp/health')
      .set(authHeaders(owner.cookies, ws));
    expect(health.status).toBe(200);
    expect(health.body.data.status).toBe('connected');

    const list = await request(app).get('/api/v1/integrations').set(authHeaders(owner.cookies, ws));
    expect(list.body.data.integrations).toHaveLength(1);
    expect(list.body.data.integrations[0].config.phoneNumberId).toBe('123456789012345');
  });

  it('failed health check on connect returns 502 and stays unconnected', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const connect = await request(app)
      .post('/api/v1/integrations/whatsapp/connect')
      .set(authHeaders(owner.cookies, ws))
      .send({ config: { accessToken: 'bad', phoneNumberId: '123456789012345' } });
    expect(connect.status).toBe(502);
    expect(connect.body.error.code).toBe('PROVIDER_ERROR');
    const list = await request(app).get('/api/v1/integrations').set(authHeaders(owner.cookies, ws));
    expect(list.body.data.integrations[0].status).toBe('error');
  });

  it('connects the mock carrier by provider key carrier:mock, then disconnects it', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const connect = await request(app)
      .post('/api/v1/integrations/carrier:mock/connect')
      .set(authHeaders(owner.cookies, ws))
      .send({ config: {} });
    expect(connect.status).toBe(200);
    expect(connect.body.data.integration.status).toBe('connected');
    expect(connect.body.data.integration.provider).toBe('carrier');
    expect(connect.body.data.integration.config.carrierCode).toBe('mock');

    const health = await request(app)
      .get('/api/v1/integrations/carrier:mock/health')
      .set(authHeaders(owner.cookies, ws));
    expect(health.body.data.status).toBe('connected');

    const disconnect = await request(app)
      .post('/api/v1/integrations/carrier:mock/disconnect')
      .set(authHeaders(owner.cookies, ws))
      .send({});
    expect(disconnect.status).toBe(200);
    expect(disconnect.body.data.integration.status).toBe('not_connected');
  });

  it('unknown provider key is 404; meta_capi connect is 501; health of a missing integration is not_connected', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const unknown = await request(app)
      .post('/api/v1/integrations/nope/connect')
      .set(authHeaders(owner.cookies, ws))
      .send({ config: {} });
    expect(unknown.status).toBe(404);
    const capi = await request(app)
      .post('/api/v1/integrations/meta_capi/connect')
      .set(authHeaders(owner.cookies, ws))
      .send({ config: {} });
    expect(capi.status).toBe(501);
    const health = await request(app)
      .get('/api/v1/integrations/whatsapp/health')
      .set(authHeaders(owner.cookies, ws));
    expect(health.status).toBe(200);
    expect(health.body.data.status).toBe('not_connected');
  });

  it('id-keyed disconnect still works (route-ordering fall-through)', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const connect = await request(app)
      .post('/api/v1/integrations/whatsapp/connect')
      .set(authHeaders(owner.cookies, ws))
      .send({ config: { accessToken: 'mock-access-token-123', phoneNumberId: '123456789012345' } });
    const id = connect.body.data.integration.id;
    const disconnect = await request(app)
      .post(`/api/v1/integrations/${id}/disconnect`)
      .set(authHeaders(owner.cookies, ws))
      .send({});
    expect(disconnect.status).toBe(200);
    expect(disconnect.body.data.integration.status).toBe('not_connected');
  });

  it('sync enqueues an integration.sync job (202) and the job completes', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    await request(app)
      .post('/api/v1/integrations/whatsapp/connect')
      .set(authHeaders(owner.cookies, ws))
      .send({ config: { accessToken: 'mock-access-token-123', phoneNumberId: '123456789012345' } });
    const sync = await request(app)
      .post('/api/v1/integrations/whatsapp/sync')
      .set(authHeaders(owner.cookies, ws))
      .send({});
    expect(sync.status).toBe(202);
    expect(sync.body.data.job.name).toBe('integration.sync');
    await waitFor(async () => {
      const job = await request(app)
        .get(`/api/v1/jobs/${sync.body.data.job.id}`)
        .set(authHeaders(owner.cookies, ws));
      return job.body.data.job.status === 'completed' ? true : null;
    });
  });

  it('meta-capi webhook is an honest 501, not a fake accept', async () => {
    const res = await request(app).post('/api/v1/webhooks/meta-capi').send({});
    expect(res.status).toBe(501);
    expect(res.body.error.code).toBe('NOT_IMPLEMENTED');
  });

  it('sync without a connected integration is 422 and creates no job', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const sync = await request(app)
      .post('/api/v1/integrations/carrier:mock/sync')
      .set(authHeaders(owner.cookies, ws))
      .send({});
    expect(sync.status).toBe(422);
    const jobs = await request(app).get('/api/v1/jobs').set(authHeaders(owner.cookies, ws));
    expect(jobs.body.data.jobs).toHaveLength(0);
  });

  it('logs return the provider audit trail (connect event present)', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    await request(app)
      .post('/api/v1/integrations/whatsapp/connect')
      .set(authHeaders(owner.cookies, ws))
      .send({ config: { accessToken: 'mock-access-token-123', phoneNumberId: '123456789012345' } });
    const logs = await request(app)
      .get('/api/v1/integrations/whatsapp/logs')
      .set(authHeaders(owner.cookies, ws));
    expect(logs.status).toBe(200);
    expect(logs.body.data.logs.length).toBeGreaterThanOrEqual(1);
    expect(logs.body.data.logs.some((l) => l.event === 'integration.connected')).toBe(true);
    expect(JSON.stringify(logs.body)).not.toContain('mock-access-token-123');
  });
});

describe('QA: shipments detail, search and date filters (§9.1)', () => {
  it('GET /shipments/:id returns the shipment AND its tracking events', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const order = await seedReadyOrder(owner, ws);
    const create = await request(app)
      .post('/api/v1/shipments')
      .set(authHeaders(owner.cookies, ws))
      .send({ orderId: order.id });
    expect(create.status).toBe(201);
    const detail = await request(app)
      .get(`/api/v1/shipments/${create.body.data.shipment.id}`)
      .set(authHeaders(owner.cookies, ws));
    expect(detail.status).toBe(200);
    expect(detail.body.data.shipment.trackingNumber).toBe(`MOCK-${order.orderNumber}`);
    expect(Array.isArray(detail.body.data.events)).toBe(true);
    expect(detail.body.data.events.length).toBeGreaterThanOrEqual(1);
    expect(detail.body.data.events[0].type).toBe('shipment_created');
  });

  it('list honours search (tracking / order number) and startDate/endDate', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const order = await seedReadyOrder(owner, ws);
    const create = await request(app)
      .post('/api/v1/shipments')
      .set(authHeaders(owner.cookies, ws))
      .send({ orderId: order.id });
    const tracking = create.body.data.shipment.trackingNumber;
    const today = new Date().toISOString().slice(0, 10);
    const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);

    const byTracking = await request(app)
      .get(`/api/v1/shipments?search=${tracking}`)
      .set(authHeaders(owner.cookies, ws));
    expect(byTracking.body.data.shipments).toHaveLength(1);

    const byOrder = await request(app)
      .get(`/api/v1/shipments?search=${order.orderNumber}`)
      .set(authHeaders(owner.cookies, ws));
    expect(byOrder.body.data.shipments).toHaveLength(1);

    const noMatch = await request(app)
      .get('/api/v1/shipments?search=MOCK-NOPE')
      .set(authHeaders(owner.cookies, ws));
    expect(noMatch.body.data.shipments).toHaveLength(0);

    const inRange = await request(app)
      .get(`/api/v1/shipments?startDate=${today}&endDate=${today}`)
      .set(authHeaders(owner.cookies, ws));
    expect(inRange.body.data.shipments).toHaveLength(1);

    const outOfRange = await request(app)
      .get(`/api/v1/shipments?startDate=${tomorrow}&endDate=${tomorrow}`)
      .set(authHeaders(owner.cookies, ws));
    expect(outOfRange.body.data.shipments).toHaveLength(0);
  });
});
