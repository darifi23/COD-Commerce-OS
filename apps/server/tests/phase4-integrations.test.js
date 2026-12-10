// Phase 4 — Integrations tests (adapter framework, jobs, WhatsApp,
// mock carrier, webhooks, permissions, tenant isolation).
// Tests use mongodb-memory-server only; no live Atlas, no live provider.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import crypto from 'node:crypto';
import request from 'supertest';
import {
  startTestDb,
  stopTestDb,
  clearDb,
  makeOwner,
  inviteAndJoin,
  authHeaders,
  upgradePlan,
} from './helpers.js';
import { seedCatalog, makeOrder, transitionOrder, orderPayload } from './phase2-helpers.js';
import Integration from '../src/models/Integration.js';
import Message from '../src/models/Message.js';
import OrderEvent from '../src/models/OrderEvent.js';
import { encryptCredentials, decryptCredentials } from '../src/utils/encryption.js';
import { MetaCapiAdapter } from '../src/adapters/meta/capi.js';
import { YouCanAdapter, ShopifyAdapter } from '../src/adapters/ecommerce/base.js';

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

async function makeConsentedCustomer(owner, workspaceId, phone = '0612345678') {
  const res = await request(app)
    .post('/api/v1/customers')
    .set(authHeaders(owner.cookies, workspaceId))
    .send({ firstName: 'Fatima', lastName: 'Zahra', phone, whatsappConsent: 'granted' });
  if (res.status !== 201) throw new Error(`customer create failed: ${JSON.stringify(res.body)}`);
  return res.body.data.customer;
}

async function makeUnconsentedCustomer(owner, workspaceId, phone = '0699887766') {
  const res = await request(app)
    .post('/api/v1/customers')
    .set(authHeaders(owner.cookies, workspaceId))
    .send({ firstName: 'Karim', lastName: 'Bennis', phone });
  if (res.status !== 201) throw new Error(`customer create failed: ${JSON.stringify(res.body)}`);
  return res.body.data.customer;
}

async function createWhatsAppIntegration(owner, workspaceId, accessToken = 'mock-access-token-123') {
  const res = await request(app)
    .post('/api/v1/integrations')
    .set(authHeaders(owner.cookies, workspaceId))
    .send({
      provider: 'whatsapp',
      name: 'WhatsApp — Test',
      adapter: 'mock',
      credentials: { phoneNumberId: '123456789012345', accessToken, appSecret: 'test-app-secret' },
    });
  if (res.status !== 201) throw new Error(`integration create failed: ${JSON.stringify(res.body)}`);
  return res.body.data.integration;
}

async function healthCheck(owner, workspaceId, integrationId) {
  const res = await request(app)
    .post(`/api/v1/integrations/${integrationId}/health-check`)
    .set(authHeaders(owner.cookies, workspaceId))
    .send({});
  if (res.status !== 200) throw new Error(`health-check failed: ${JSON.stringify(res.body)}`);
  return res.body.data;
}

async function createTemplate(owner, workspaceId, name = 'order_confirmation') {
  const res = await request(app)
    .post('/api/v1/integrations/whatsapp/templates')
    .set(authHeaders(owner.cookies, workspaceId))
    .send({ name, language: 'en', category: 'utility', body: 'Hello {{1}}, your order {{2}} is confirmed.' });
  if (res.status !== 201) throw new Error(`template create failed: ${JSON.stringify(res.body)}`);
  return res.body.data.template;
}

async function seedReadyOrder(owner, workspaceId) {
  const { store, variants } = await seedCatalog(app, owner, workspaceId);
  const order = await makeOrder(app, owner, workspaceId, {
    storeId: store.id,
    items: orderPayload(variants[0].id, 1),
  });
  await transitionOrder(app, owner, workspaceId, order.id, 'confirmed');
  await transitionOrder(app, owner, workspaceId, order.id, 'ready_to_ship');
  return { store, variants, order };
}

describe('4.1 adapter framework + encrypted credentials', () => {
  it('encrypts credentials (AES-256-GCM round-trip; ciphertext carries no plaintext)', () => {
    const creds = { accessToken: 'super-secret-token-xyz', phoneNumberId: '12345' };
    const ciphertext = encryptCredentials(creds);
    expect(ciphertext).not.toContain('super-secret-token-xyz');
    expect(ciphertext.split('.')).toHaveLength(3);
    expect(decryptCredentials(ciphertext)).toEqual(creds);
  });

  it('stores credentials encrypted and never returns them via the API', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const integration = await createWhatsAppIntegration(owner, ws);
    expect(integration.status).toBe('pending_verification');
    expect(JSON.stringify(integration)).not.toContain('mock-access-token-123');

    const raw = await Integration.findById(integration.id).select('+credentialsCiphertext').lean();
    expect(raw.credentialsCiphertext).toBeTruthy();
    expect(raw.credentialsCiphertext).not.toContain('mock-access-token-123');
    expect(decryptCredentials(raw.credentialsCiphertext).accessToken).toBe('mock-access-token-123');

    const list = await request(app).get('/api/v1/integrations').set(authHeaders(owner.cookies, ws));
    expect(list.status).toBe(200);
    expect(JSON.stringify(list.body)).not.toContain('mock-access-token-123');
    expect(JSON.stringify(list.body)).not.toContain('credentialsCiphertext');
  });

  it('health-check gate: mock with bad credentials is NOT connected', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const integration = await createWhatsAppIntegration(owner, ws, 'bad');
    const { integration: checked, health } = await healthCheck(owner, ws, integration.id);
    expect(health.status).toBe('error');
    expect(checked.status).toBe('error');
    const fetched = await request(app)
      .get(`/api/v1/integrations/${integration.id}`)
      .set(authHeaders(owner.cookies, ws));
    expect(fetched.body.data.integration.status).toBe('error');
  });

  it('health-check gate: mock with valid credentials becomes connected', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const integration = await createWhatsAppIntegration(owner, ws);
    const { integration: checked, health } = await healthCheck(owner, ws, integration.id);
    expect(health.status).toBe('connected');
    expect(checked.status).toBe('connected');
  });

  it('disconnect clears credentials and sets not_connected', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const integration = await createWhatsAppIntegration(owner, ws);
    await healthCheck(owner, ws, integration.id);
    const res = await request(app)
      .post(`/api/v1/integrations/${integration.id}/disconnect`)
      .set(authHeaders(owner.cookies, ws))
      .send({});
    expect(res.status).toBe(200);
    expect(res.body.data.integration.status).toBe('not_connected');
    const raw = await Integration.findById(integration.id).select('+credentialsCiphertext').lean();
    expect(raw.credentialsCiphertext).toBeNull();
  });
});

describe('4.3 WhatsApp: consent gate, send, retry + dead-letter', () => {
  it('consent gate: no send without granted consent (422 CONSENT_REQUIRED, nothing queued)', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const integration = await createWhatsAppIntegration(owner, ws);
    await healthCheck(owner, ws, integration.id);
    await createTemplate(owner, ws);
    const customer = await makeUnconsentedCustomer(owner, ws);
    const res = await request(app)
      .post('/api/v1/integrations/whatsapp/send')
      .set(authHeaders(owner.cookies, ws))
      .send({ customerId: customer.id, template: 'order_confirmation', params: ['Fatima', 'CMD-000001'] });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('CONSENT_REQUIRED');
    expect(await Message.countDocuments({ workspaceId: ws })).toBe(0);
    const jobs = await request(app).get('/api/v1/jobs').set(authHeaders(owner.cookies, ws));
    expect(jobs.body.data.jobs).toHaveLength(0);
  });

  it('sends a template via the mock adapter: job completes, message sent with cost', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const integration = await createWhatsAppIntegration(owner, ws);
    await healthCheck(owner, ws, integration.id);
    await createTemplate(owner, ws);
    const customer = await makeConsentedCustomer(owner, ws);
    const res = await request(app)
      .post('/api/v1/integrations/whatsapp/send')
      .set(authHeaders(owner.cookies, ws))
      .send({ customerId: customer.id, template: 'order_confirmation', params: ['Fatima', 'CMD-000001'] });
    expect(res.status).toBe(202);
    expect(res.body.data.message.status).toBe('queued');
    const jobId = res.body.data.jobId;
    await waitFor(async () => {
      const job = await request(app).get(`/api/v1/jobs/${jobId}`).set(authHeaders(owner.cookies, ws));
      return job.body.data.job.status === 'completed' ? true : null;
    });
    const messages = await request(app)
      .get('/api/v1/integrations/whatsapp/messages')
      .set(authHeaders(owner.cookies, ws));
    expect(messages.body.data.messages).toHaveLength(1);
    const msg = messages.body.data.messages[0];
    expect(msg.status).toBe('sent');
    expect(msg.providerMessageId).toMatch(/^wamid\.mock_/);
    expect(msg.templateName).toBe('order_confirmation');
    expect(msg.costMinor).toBe(50);
  });

  it('send failure retries per policy then dead-letters; the message keeps its order context', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    // 'fail-…' token passes the mock health check (long enough) but
    // makes every mock send throw — the queue must retry then dead-letter.
    const integration = await createWhatsAppIntegration(owner, ws, 'fail-token-123456');
    await healthCheck(owner, ws, integration.id);
    await createTemplate(owner, ws);
    const customer = await makeConsentedCustomer(owner, ws);
    const { order } = await seedReadyOrder(owner, ws);
    const res = await request(app)
      .post('/api/v1/integrations/whatsapp/send')
      .set(authHeaders(owner.cookies, ws))
      .send({
        customerId: customer.id,
        template: 'order_confirmation',
        params: ['Fatima', order.orderNumber],
        orderId: order.id,
      });
    expect(res.status).toBe(202);
    const jobId = res.body.data.jobId;
    await waitFor(async () => {
      const job = await request(app).get(`/api/v1/jobs/${jobId}`).set(authHeaders(owner.cookies, ws));
      return job.body.data.job.status === 'dead' ? true : null;
    }, 15000);
    const job = await request(app).get(`/api/v1/jobs/${jobId}`).set(authHeaders(owner.cookies, ws));
    expect(job.body.data.job.attempts).toBe(3);
    expect(job.body.data.job.lastError).toMatch(/Mock WhatsApp provider failure/);
    const msg = await Message.findOne({ workspaceId: ws }).lean();
    expect(msg.status).toBe('failed');
    expect(msg.errorCode).toBe('PROVIDER_ERROR');
    expect(String(msg.orderId)).toBe(order.id);
  });
});

describe('4.4 mock carrier: shipment create / track / cancel', () => {
  it('creates a shipment via the mock adapter with a deterministic tracking number', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const { order } = await seedReadyOrder(owner, ws);
    const carrierRes = await request(app)
      .post('/api/v1/carriers')
      .set(authHeaders(owner.cookies, ws))
      .send({ name: 'Mock Carrier', code: 'mock' });
    expect(carrierRes.status).toBe(201);
    const res = await request(app)
      .post('/api/v1/shipments')
      .set(authHeaders(owner.cookies, ws))
      .send({ orderId: order.id, carrierId: carrierRes.body.data.carrier.id });
    expect(res.status).toBe(201);
    expect(res.body.data.shipment.trackingNumber).toBe(`MOCK-${order.orderNumber}`);
    expect(res.body.data.shipment.status).toBe('created');
    expect(res.body.data.shipment.shippingCostMinor).toBe(2500);
    const fetched = await request(app).get(`/api/v1/orders/${order.id}`).set(authHeaders(owner.cookies, ws));
    expect(fetched.body.data.order.status).toBe('shipped');
  });

  it('sync pulls tracking state; cancel returns the order to ready_to_ship', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const { order } = await seedReadyOrder(owner, ws);
    const create = await request(app)
      .post('/api/v1/shipments')
      .set(authHeaders(owner.cookies, ws))
      .send({ orderId: order.id });
    expect(create.status).toBe(201);
    const shipmentId = create.body.data.shipment.id;
    const sync = await request(app)
      .post(`/api/v1/shipments/${shipmentId}/sync`)
      .set(authHeaders(owner.cookies, ws))
      .send({});
    expect(sync.status).toBe(200);
    expect(sync.body.data.shipment.status).toBe('in_transit');
    const cancel = await request(app)
      .post(`/api/v1/shipments/${shipmentId}/cancel`)
      .set(authHeaders(owner.cookies, ws))
      .send({ reason: 'Customer asked to delay' });
    expect(cancel.status).toBe(200);
    expect(cancel.body.data.shipment.status).toBe('cancelled');
    const fetched = await request(app).get(`/api/v1/orders/${order.id}`).set(authHeaders(owner.cookies, ws));
    expect(fetched.body.data.order.status).toBe('ready_to_ship');
  });

  it('refuses a shipment for an order that is not ready_to_ship', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const { store, variants } = await seedCatalog(app, owner, ws);
    const order = await makeOrder(app, owner, ws, {
      storeId: store.id,
      items: orderPayload(variants[0].id, 1),
    });
    const res = await request(app)
      .post('/api/v1/shipments')
      .set(authHeaders(owner.cookies, ws))
      .send({ orderId: order.id });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('INVALID_TRANSITION');
  });

  it('GET /carriers lists the mock carrier once it is configured', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const empty = await request(app).get('/api/v1/carriers').set(authHeaders(owner.cookies, ws));
    expect(empty.body.data.carriers).toEqual([]);
    await request(app)
      .post('/api/v1/carriers')
      .set(authHeaders(owner.cookies, ws))
      .send({ name: 'Mock Carrier', code: 'mock' });
    const res = await request(app).get('/api/v1/carriers').set(authHeaders(owner.cookies, ws));
    expect(res.status).toBe(200);
    const mock = res.body.data.carriers.find((c) => c.code === 'mock');
    expect(mock).toBeTruthy();
    expect(mock.adapter).toBe('mock');
    expect(mock.name).toBe('Mock Carrier');
  });
});

describe('4.5 webhooks: signature, idempotency, carrier delivery', () => {
  it('carrier webhook delivered twice = one OrderEvent / one status change', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const { order } = await seedReadyOrder(owner, ws);
    const create = await request(app)
      .post('/api/v1/shipments')
      .set(authHeaders(owner.cookies, ws))
      .send({ orderId: order.id });
    const tracking = create.body.data.shipment.trackingNumber;
    const payload = { eventId: 'evt-delivered-1', trackingNumber: tracking, status: 'delivered' };
    const first = await request(app)
      .post('/api/v1/webhooks/carriers/mock')
      .set('Content-Type', 'application/json')
      .send(payload);
    expect(first.status).toBe(200);
    expect(first.body.data.processed).toBe(true);
    expect(first.body.data.duplicate).toBe(false);
    const eventsAfterFirst = await OrderEvent.countDocuments({ workspaceId: ws, orderId: order.id });
    const second = await request(app)
      .post('/api/v1/webhooks/carriers/mock')
      .set('Content-Type', 'application/json')
      .send(payload);
    expect(second.status).toBe(200);
    expect(second.body.data.duplicate).toBe(true);
    const eventsAfterSecond = await OrderEvent.countDocuments({ workspaceId: ws, orderId: order.id });
    expect(eventsAfterSecond).toBe(eventsAfterFirst);
    const fetched = await request(app).get(`/api/v1/orders/${order.id}`).set(authHeaders(owner.cookies, ws));
    expect(fetched.body.data.order.status).toBe('delivered');
    // Delivered ≠ settled: the webhook must never settle money.
    expect(fetched.body.data.order.paymentStatus).toBe('collected');
  });

  it('unknown tracking number returns 200 processed:false (no retry storm)', async () => {
    const res = await request(app)
      .post('/api/v1/webhooks/carriers/mock')
      .set('Content-Type', 'application/json')
      .send({ eventId: 'evt-unknown-1', trackingNumber: 'MOCK-NOPE-1', status: 'delivered' });
    expect(res.status).toBe(200);
    expect(res.body.data.processed).toBe(false);
  });

  it('forged carrier signature is rejected (401) when a secret is configured', async () => {
    process.env.CARRIER_WEBHOOK_SECRET = 'carrier-secret';
    try {
      const forged = await request(app)
        .post('/api/v1/webhooks/carriers/mock')
        .set('Content-Type', 'application/json')
        .set('X-Carrier-Signature', 'sha256=deadbeef')
        .send({ eventId: 'evt-forged-1', trackingNumber: 'MOCK-X', status: 'delivered' });
      expect(forged.status).toBe(401);
      const raw = JSON.stringify({ eventId: 'evt-signed-1', trackingNumber: 'MOCK-X', status: 'delivered' });
      const sig = `sha256=${crypto.createHmac('sha256', 'carrier-secret').update(raw).digest('hex')}`;
      const signed = await request(app)
        .post('/api/v1/webhooks/carriers/mock')
        .set('Content-Type', 'application/json')
        .set('X-Carrier-Signature', sig)
        .send(raw);
      expect(signed.status).toBe(200);
      expect(signed.body.data.processed).toBe(false); // unknown tracking, but signature passed
    } finally {
      delete process.env.CARRIER_WEBHOOK_SECRET;
    }
  });

  it('WhatsApp webhook: forged signature rejected; valid status update applied once', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const integration = await createWhatsAppIntegration(owner, ws);
    await healthCheck(owner, ws, integration.id);
    await createTemplate(owner, ws);
    const customer = await makeConsentedCustomer(owner, ws);
    const send = await request(app)
      .post('/api/v1/integrations/whatsapp/send')
      .set(authHeaders(owner.cookies, ws))
      .send({ customerId: customer.id, template: 'order_confirmation', params: ['Fatima', 'CMD-1'] });
    const jobId = send.body.data.jobId;
    await waitFor(async () => {
      const job = await request(app).get(`/api/v1/jobs/${jobId}`).set(authHeaders(owner.cookies, ws));
      return job.body.data.job.status === 'completed' ? true : null;
    });
    const msg = await Message.findOne({ workspaceId: ws }).lean();
    expect(msg.status).toBe('sent');

    process.env.WHATSAPP_APP_SECRET = 'test-app-secret';
    try {
      const payloadObj = {
        object: 'whatsapp_business_account',
        entry: [
          {
            id: 'waba-1',
            changes: [
              {
                value: {
                  messaging_product: 'whatsapp',
                  metadata: { phone_number_id: '123456789012345' },
                  statuses: [
                    {
                      id: msg.providerMessageId,
                      status: 'delivered',
                      timestamp: '1795000000',
                      recipient_id: '212612345678',
                    },
                  ],
                },
                field: 'messages',
              },
            ],
          },
        ],
      };
      const raw = JSON.stringify(payloadObj);
      const forged = await request(app)
        .post('/api/v1/webhooks/whatsapp')
        .set('Content-Type', 'application/json')
        .set('X-Hub-Signature-256', 'sha256=deadbeef')
        .send(raw);
      expect(forged.status).toBe(401);
      const sig = `sha256=${crypto.createHmac('sha256', 'test-app-secret').update(raw).digest('hex')}`;
      const ok = await request(app)
        .post('/api/v1/webhooks/whatsapp')
        .set('Content-Type', 'application/json')
        .set('X-Hub-Signature-256', sig)
        .send(raw);
      expect(ok.status).toBe(200);
      expect(ok.body.data.statusesUpdated).toBe(1);
      const updated = await Message.findById(msg._id).lean();
      expect(updated.status).toBe('delivered');
      const dup = await request(app)
        .post('/api/v1/webhooks/whatsapp')
        .set('Content-Type', 'application/json')
        .set('X-Hub-Signature-256', sig)
        .send(raw);
      expect(dup.status).toBe(200);
      expect(dup.body.data.duplicate).toBe(true);
      expect(dup.body.data.statusesUpdated).toBe(0);
    } finally {
      delete process.env.WHATSAPP_APP_SECRET;
    }
  });

  it('WhatsApp verification handshake echoes the challenge only with the right token', async () => {
    process.env.WHATSAPP_VERIFY_TOKEN = 'verify-me';
    try {
      const ok = await request(app)
        .get('/api/v1/webhooks/whatsapp')
        .query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'verify-me', 'hub.challenge': 'abc123' });
      expect(ok.status).toBe(200);
      expect(ok.text).toBe('abc123');
      const bad = await request(app)
        .get('/api/v1/webhooks/whatsapp')
        .query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'wrong', 'hub.challenge': 'abc123' });
      expect(bad.status).toBe(403);
    } finally {
      delete process.env.WHATSAPP_VERIFY_TOKEN;
    }
  });
});

describe('4.2 jobs observability + 4.6/4.7 interfaces', () => {
  it('GET /jobs lists jobs workspace-scoped; GET /jobs/:id returns one', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const integration = await createWhatsAppIntegration(owner, ws);
    await healthCheck(owner, ws, integration.id);
    await createTemplate(owner, ws);
    const customer = await makeConsentedCustomer(owner, ws);
    const send = await request(app)
      .post('/api/v1/integrations/whatsapp/send')
      .set(authHeaders(owner.cookies, ws))
      .send({ customerId: customer.id, template: 'order_confirmation', params: ['Fatima', 'CMD-1'] });
    const list = await request(app).get('/api/v1/jobs').set(authHeaders(owner.cookies, ws));
    expect(list.status).toBe(200);
    expect(list.body.data.jobs.length).toBeGreaterThanOrEqual(1);
    expect(list.body.data.driver).toBe('in_process');
    const one = await request(app)
      .get(`/api/v1/jobs/${send.body.data.jobId}`)
      .set(authHeaders(owner.cookies, ws));
    expect(one.status).toBe(200);
    expect(one.body.data.job.name).toBe('whatsapp.send');
  });

  it('Meta Conversions API is a stub: sendEvent throws NOT_IMPLEMENTED', async () => {
    const adapter = new MetaCapiAdapter({ credentials: {}, config: {} });
    expect(adapter.isImplemented).toBe(false);
    await expect(
      adapter.sendEvent({ eventName: 'Purchase', order: { orderNumber: 'CMD-1' } }),
    ).rejects.toMatchObject({
      code: 'NOT_IMPLEMENTED',
      status: 501,
    });
    const health = await adapter.healthCheck();
    expect(health.ok).toBe(false);
  });

  it('YouCan / Shopify adapters are interfaces only (no live calls)', async () => {
    await expect(new YouCanAdapter({}).fetchOrders()).rejects.toMatchObject({ code: 'NOT_IMPLEMENTED' });
    await expect(new ShopifyAdapter({}).fetchOrders()).rejects.toMatchObject({ code: 'NOT_IMPLEMENTED' });
  });
});

describe('Phase 4 permissions + tenant isolation', () => {
  it('Viewer cannot create integrations; Operator cannot read jobs; Manager can read jobs', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    // Phase 6 §6.6: 3 invites + owner = 4 seats, over the free plan's 3.
    await upgradePlan(app, owner, ws, 'starter');
    const viewer = await inviteAndJoin(app, owner, ws, { email: 'viewer-p4@example.ma', role: 'viewer' });
    const operator = await inviteAndJoin(app, owner, ws, {
      email: 'operator-p4@example.ma',
      role: 'operator',
    });
    const manager = await inviteAndJoin(app, owner, ws, { email: 'manager-p4@example.ma', role: 'manager' });

    const create = await request(app)
      .post('/api/v1/integrations')
      .set(authHeaders(viewer.cookies, ws))
      .send({
        provider: 'whatsapp',
        name: 'X',
        credentials: { phoneNumberId: '1', accessToken: 'token-12345678' },
      });
    expect(create.status).toBe(403);

    const jobsAsOperator = await request(app).get('/api/v1/jobs').set(authHeaders(operator.cookies, ws));
    expect(jobsAsOperator.status).toBe(403);

    const jobsAsManager = await request(app).get('/api/v1/jobs').set(authHeaders(manager.cookies, ws));
    expect(jobsAsManager.status).toBe(200);

    const carriersAsViewer = await request(app).get('/api/v1/carriers').set(authHeaders(viewer.cookies, ws));
    expect(carriersAsViewer.status).toBe(200);
  });

  it('tenant isolation: workspace B sees none of workspace A integrations, shipments, or jobs', async () => {
    const ownerA = await makeOwner(app);
    const wsA = ownerA.workspace.id;
    const integration = await createWhatsAppIntegration(ownerA, wsA);
    await healthCheck(ownerA, wsA, integration.id);
    await createTemplate(ownerA, wsA);
    const customer = await makeConsentedCustomer(ownerA, wsA);
    const send = await request(app)
      .post('/api/v1/integrations/whatsapp/send')
      .set(authHeaders(ownerA.cookies, wsA))
      .send({ customerId: customer.id, template: 'order_confirmation', params: ['Fatima', 'CMD-1'] });
    expect(send.status).toBe(202);

    const ownerB = await makeOwner(app);
    const wsB = ownerB.workspace.id;

    const listB = await request(app).get('/api/v1/integrations').set(authHeaders(ownerB.cookies, wsB));
    expect(listB.status).toBe(200);
    expect(listB.body.data.integrations).toHaveLength(0);

    const jobB = await request(app)
      .get(`/api/v1/jobs/${send.body.data.jobId}`)
      .set(authHeaders(ownerB.cookies, wsB));
    expect(jobB.status).toBe(404);

    const otherWsHeader = await request(app)
      .get(`/api/v1/integrations/${integration.id}`)
      .set(authHeaders(ownerB.cookies, wsA));
    expect(otherWsHeader.status).toBe(403);

    const noHeader = await request(app)
      .get('/api/v1/integrations')
      .set({ Cookie: `cco_token=${ownerA.cookies.cco_token}` });
    expect(noHeader.status).toBe(400);
    expect(noHeader.body.error.code).toBe('WORKSPACE_REQUIRED');
  });

  it('unauthenticated access to Phase 4 routes is 401', async () => {
    const res = await request(app).get('/api/v1/jobs');
    expect(res.status).toBe(401);
  });
});
