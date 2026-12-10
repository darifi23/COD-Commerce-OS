// Sendit carrier adapter tests — live adapter against the documented
// Sendit API surface, tested with MOCKED HTTP only (no live Sendit
// calls, no real keys — placeholder keys SENDIT_PUBLIC_KEY_TEST /
// SENDIT_SECRET_KEY_TEST throughout).
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import {
  startTestDb,
  stopTestDb,
  clearDb,
  makeOwner,
  authHeaders,
} from './helpers.js';
import { seedCatalog, makeOrder, transitionOrder, orderPayload } from './phase2-helpers.js';
import { clearAllTimers } from '../src/jobs/inProcessQueue.js';
import {
  SenditCarrierAdapter,
  mapSenditStatus,
  normaliseDistricts,
  SENDIT_TEST_PARCEL_NAME,
} from '../src/adapters/carriers/sendit.js';
import { decryptCredentials } from '../src/utils/encryption.js';
import Integration from '../src/models/Integration.js';
import SenditDistrict from '../src/models/SenditDistrict.js';
import Shipment from '../src/models/Shipment.js';
import Order from '../src/models/Order.js';
import OrderEvent from '../src/models/OrderEvent.js';
import LedgerEntry from '../src/models/LedgerEntry.js';

let app;
let originalFetch;
let stub;

beforeAll(async () => {
  app = await startTestDb();
  originalFetch = globalThis.fetch;
});

afterAll(async () => {
  globalThis.fetch = originalFetch;
  await stopTestDb();
});

beforeEach(async () => {
  await clearDb();
  stub = createSenditStub();
  globalThis.fetch = stub.fetch;
});

afterEach(async () => {
  clearAllTimers();
  globalThis.fetch = originalFetch;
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

// ---------------------------------------------------------------------------
// Mocked Sendit HTTP (fetch-compatible stub). No live network, ever.
// ---------------------------------------------------------------------------

const TEST_KEYS = { publicKey: 'SENDIT_PUBLIC_KEY_TEST', secretKey: 'SENDIT_SECRET_KEY_TEST' };

const DEFAULT_DISTRICTS = [
  { id: 'D-CASA-MAARIF', name: 'Maarif', city: 'Casablanca', price: 19, delivery_time: '24h' },
  { id: 'D-CASA-AIN-SEBAA', name: 'Ain Sebaa', city: 'Casablanca', price: 19, delivery_time: '24h' },
  { id: 'D-RABAT-AGDAL', name: 'Agdal', city: 'Rabat', price: 35, delivery_time: '24-48h' },
  { id: 'D-FREE-ZONE', name: 'Free Zone', city: 'Freeville', price: 0, delivery_time: '48h' },
];

function makeResponse(status, body, contentType = 'application/json') {
  const text = Buffer.isBuffer(body) ? body.toString('utf8') : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name) => (String(name).toLowerCase() === 'content-type' ? contentType : null) },
    text: async () => text,
    json: async () => JSON.parse(text),
    arrayBuffer: async () => {
      const b = Buffer.isBuffer(body) ? body : Buffer.from(text);
      return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
    },
  };
}

function createSenditStub({ districts = DEFAULT_DISTRICTS } = {}) {
  const calls = [];
  const parcels = new Map();
  let tokenSeq = 0;
  let loginCount = 0;
  let failNextAuth = false;
  const stub = {
    calls,
    parcels,
    get loginCount() {
      return loginCount;
    },
    expireNextAuth() {
      failNextAuth = true;
    },
    postDeliveriesCount() {
      return calls.filter((c) => c.url.endsWith('/api/v1/deliveries') && c.method === 'POST').length;
    },
    async fetch(url, opts = {}) {
      const method = (opts.method || 'GET').toUpperCase();
      const u = new URL(url);
      const rawBody = opts.body ? JSON.parse(opts.body) : null;
      calls.push({ url, method, body: rawBody });
      const path = u.pathname;
      if (path === '/api/v1/login' && method === 'POST') {
        loginCount += 1;
        if (rawBody?.public_key !== TEST_KEYS.publicKey || rawBody?.secret_key !== TEST_KEYS.secretKey) {
          return makeResponse(401, { message: 'Invalid API keys' });
        }
        return makeResponse(200, { token: `session-token-${++tokenSeq}`, expires_in: 3600 });
      }
      const auth = opts.headers?.Authorization || '';
      if (!/^Bearer session-token-\d+$/.test(auth)) {
        return makeResponse(401, { message: 'Unauthorized' });
      }
      if (failNextAuth) {
        failNextAuth = false;
        return makeResponse(401, { message: 'Session expired' });
      }
      if (path === '/api/v1/districts' && method === 'GET') {
        return makeResponse(200, { data: districts });
      }
      if (path === '/api/v1/deliveries/getlabels' && method === 'GET') {
        const code = u.searchParams.get('code');
        if (!parcels.has(code)) return makeResponse(404, { message: 'Parcel not found' });
        return makeResponse(200, Buffer.from('%PDF-1.4 fake label'), 'application/pdf');
      }
      if (path === '/api/v1/deliveries' && method === 'GET') {
        const phone = u.searchParams.get('phone');
        const list = [...parcels.values()].filter((p) => !phone || p.phone === phone);
        return makeResponse(200, { data: list });
      }
      if (path === '/api/v1/deliveries' && method === 'POST') {
        const code = `SND-${String(parcels.size + 1).padStart(6, '0')}`;
        const parcel = { code, ...rawBody, status: 'created' };
        parcels.set(code, parcel);
        return makeResponse(200, { data: parcel });
      }
      const m = path.match(/^\/api\/v1\/deliveries\/([^/]+)$/);
      if (m) {
        const code = decodeURIComponent(m[1]);
        const parcel = parcels.get(code);
        if (!parcel) return makeResponse(404, { message: 'Parcel not found' });
        if (method === 'GET') return makeResponse(200, { data: parcel });
        if (method === 'PUT') {
          Object.assign(parcel, rawBody);
          return makeResponse(200, { data: parcel });
        }
      }
      return makeResponse(404, { message: 'Not found' });
    },
  };
  return stub;
}

function testAdapter() {
  return new SenditCarrierAdapter({
    credentials: { ...TEST_KEYS },
    config: {},
    workspaceId: 'test-workspace',
    fetchImpl: stub.fetch,
  });
}

function testOrder(overrides = {}) {
  return {
    orderNumber: 'CMD-000001',
    notes: '',
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// API helpers
// ---------------------------------------------------------------------------

async function connectSendit(owner, ws, extraConfig = {}) {
  const res = await request(app)
    .post('/api/v1/integrations/carrier:sendit/connect')
    .set(authHeaders(owner.cookies, ws))
    .send({ config: { ...TEST_KEYS, ...extraConfig } });
  if (res.status !== 200) throw new Error(`sendit connect failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.data;
}

async function makeSenditCarrier(owner, ws, integrationId) {
  const res = await request(app)
    .post('/api/v1/carriers')
    .set(authHeaders(owner.cookies, ws))
    .send({ name: 'Sendit', code: 'sendit', integrationId });
  if (res.status !== 201) throw new Error(`carrier create failed: ${JSON.stringify(res.body)}`);
  return res.body.data.carrier;
}

async function seedReadyOrder(owner, ws, { city = 'Casablanca', phone = '0612345678', qty = 1 } = {}) {
  const { store, variants } = await seedCatalog(app, owner, ws);
  const order = await makeOrder(app, owner, ws, {
    storeId: store.id,
    customer: { name: 'Fatima Zahra', phone, city, address: '12 Rue Test' },
    items: orderPayload(variants[0].id, qty),
  });
  await transitionOrder(app, owner, ws, order.id, 'confirmed');
  await transitionOrder(app, owner, ws, order.id, 'ready_to_ship');
  return { store, variants, order };
}

/** Connect Sendit, wait for the districts sync, create the Carrier row. */
async function seedSendit(owner, ws, extraConfig = {}) {
  const connected = await connectSendit(owner, ws, extraConfig);
  await waitFor(async () => {
    const n = await SenditDistrict.countDocuments({ workspaceId: ws });
    return n >= 4 ? true : null;
  });
  const carrier = await makeSenditCarrier(owner, ws, connected.integration.id);
  const webhookUrlRes = await request(app)
    .get('/api/v1/carriers/sendit/webhook-url')
    .set(authHeaders(owner.cookies, ws));
  const webhookUrl = webhookUrlRes.body.data.webhookUrl;
  const token = new URL(webhookUrl, 'http://localhost').searchParams.get('token');
  return { ...connected, carrier, webhookUrl, token };
}

async function shipOrder(owner, ws, carrierId, orderId, extra = {}) {
  const res = await request(app)
    .post('/api/v1/shipments')
    .set(authHeaders(owner.cookies, ws))
    .send({ orderId, carrierId, districtId: 'D-CASA-MAARIF', ...extra });
  if (res.status !== 201) throw new Error(`shipment failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.data.shipment;
}

async function senditWebhook(token, payload) {
  const qs = token ? `?token=${encodeURIComponent(token)}` : '';
  return request(app)
    .post(`/api/v1/webhooks/carriers/sendit${qs}`)
    .set('Content-Type', 'application/json')
    .send(payload);
}

// ---------------------------------------------------------------------------
// Adapter unit tests (mocked HTTP, no DB)
// ---------------------------------------------------------------------------

describe('Sendit adapter: session + health check', () => {
  it('login caches the session token (one login for two calls)', async () => {
    const adapter = testAdapter();
    await adapter.listDistricts();
    await adapter.listDistricts();
    expect(stub.loginCount).toBe(1);
  });

  it('a 401 refreshes the token and retries exactly once', async () => {
    const adapter = testAdapter();
    await adapter.listDistricts();
    stub.expireNextAuth();
    const districts = await adapter.listDistricts();
    expect(districts).toHaveLength(4);
    expect(stub.loginCount).toBe(2);
  });

  it('healthCheck is ok when login + districts succeed', async () => {
    const health = await testAdapter().healthCheck();
    expect(health.ok).toBe(true);
    expect(health.detail).toMatch(/4 district/);
  });

  it('healthCheck fails (no token leaked) with bad keys', async () => {
    const bad = new SenditCarrierAdapter({
      credentials: { publicKey: 'SENDIT_PUBLIC_KEY_TEST', secretKey: 'WRONG-SECRET-XYZ' },
      config: {},
      workspaceId: 'test-workspace',
      fetchImpl: stub.fetch,
    });
    const health = await bad.healthCheck();
    expect(health.ok).toBe(false);
    expect(health.error).not.toContain('WRONG-SECRET-XYZ');
  });

  it('districts normalise rates MAD → centimes and delivery windows', () => {
    const districts = normaliseDistricts({
      data: [
        { id: 'D1', name: 'Maarif', city: 'Casablanca', price: 19, delivery_time: '24h' },
        { id: 'D2', name: 'Agdal', city: 'Rabat', price: 35, delivery_time: '24-48h' },
        { id: 'D3', name: 'Centre', city: 'Tinghir', price: null, delivery_time: '48-96h' },
      ],
    });
    expect(districts).toHaveLength(3);
    expect(districts[0]).toMatchObject({
      districtId: 'D1',
      rateMinor: 1900,
      deliveryDaysMin: 1,
      deliveryDaysMax: 1,
      isNeighbourhood: true, // Casablanca districts are neighbourhoods
    });
    expect(districts[1]).toMatchObject({ rateMinor: 3500, deliveryDaysMin: 1, deliveryDaysMax: 2 });
    expect(districts[2]).toMatchObject({ rateMinor: null, deliveryDaysMin: 2, deliveryDaysMax: 4 });
  });
});

describe('Sendit adapter: parcel creation constraints', () => {
  const recipient = { name: 'Fatima Zahra', phone: '0612345678', address: '12 Rue Test', city: 'Casablanca' };
  const district = { districtId: 'D-CASA-MAARIF', name: 'Maarif' };

  it('rejects COD above 5,000 MAD with a plain message (never splits)', async () => {
    const adapter = testAdapter();
    await expect(
      adapter.createShipment({
        order: testOrder(),
        recipient,
        codAmountMinor: 500001,
        district,
        items: [{ name: 'Ruffle Abaya', quantity: 1 }],
      }),
    ).rejects.toMatchObject({ status: 422, code: 'SENDIT_COD_CAP_EXCEEDED' });
    expect(stub.postDeliveriesCount()).toBe(0);
  });

  it('accepts exactly 5,000 MAD', async () => {
    const adapter = testAdapter();
    const created = await adapter.createShipment({
      order: testOrder(),
      recipient,
      codAmountMinor: 500000,
      district,
      items: [{ name: 'Ruffle Abaya', quantity: 1 }],
    });
    expect(created.trackingNumber).toMatch(/^SND-/);
  });

  it('rejects a non-Moroccan phone', async () => {
    const adapter = testAdapter();
    await expect(
      adapter.createShipment({
        order: testOrder(),
        recipient: { ...recipient, phone: '+33612345678' },
        codAmountMinor: 24900,
        district,
        items: [],
      }),
    ).rejects.toMatchObject({ status: 422, code: 'SENDIT_INVALID_PHONE' });
    expect(stub.postDeliveriesCount()).toBe(0);
  });

  it('rejects a missing district', async () => {
    const adapter = testAdapter();
    await expect(
      adapter.createShipment({
        order: testOrder(),
        recipient,
        codAmountMinor: 24900,
        district: null,
        items: [],
      }),
    ).rejects.toMatchObject({ status: 422, code: 'SENDIT_DISTRICT_REQUIRED' });
    expect(stub.postDeliveriesCount()).toBe(0);
  });

  it('posts the documented parcel body (0-format phone, reference, items, MAD amount, options)', async () => {
    const adapter = testAdapter();
    const created = await adapter.createShipment({
      order: testOrder(),
      recipient,
      codAmountMinor: 24900,
      district,
      items: [{ name: 'Ruffle Abaya', quantity: 2 }],
      options: { allowTryOn: true, allowOpening: false },
    });
    expect(created.trackingNumber).toMatch(/^SND-/);
    const call = stub.calls.find((c) => c.url.endsWith('/api/v1/deliveries') && c.method === 'POST');
    expect(call.body).toMatchObject({
      name: 'Fatima Zahra',
      phone: '0612345678',
      address: '12 Rue Test',
      reference: 'CMD-000001',
      amount: 249,
      district_id: 'D-CASA-MAARIF',
      allow_try_on: true,
      allow_opening: false,
    });
    expect(call.body.items).toEqual([{ name: 'Ruffle Abaya', quantity: 2 }]);
  });

  it('normalises a +212 phone to 0XXXXXXXXX for Sendit', async () => {
    const adapter = testAdapter();
    await adapter.createShipment({
      order: testOrder(),
      recipient: { ...recipient, phone: '+212612345678' },
      codAmountMinor: 24900,
      district,
      items: [],
    });
    const call = stub.calls.find((c) => c.url.endsWith('/api/v1/deliveries') && c.method === 'POST');
    expect(call.body.phone).toBe('0612345678');
  });

  it('retry after a lost response finds the existing parcel (no duplicate)', async () => {
    const adapter = testAdapter();
    const first = await adapter.createShipment({
      order: testOrder(),
      recipient,
      codAmountMinor: 24900,
      district,
      items: [{ name: 'Ruffle Abaya', quantity: 1 }],
    });
    const second = await adapter.createShipment({
      order: testOrder(),
      recipient,
      codAmountMinor: 24900,
      district,
      items: [{ name: 'Ruffle Abaya', quantity: 1 }],
    });
    expect(second.trackingNumber).toBe(first.trackingNumber);
    expect(second.duplicate).toBe(true);
    expect(stub.postDeliveriesCount()).toBe(1);
  });

  it('getCodSettlementData throws NOT_IMPLEMENTED — there is no settlement API', async () => {
    await expect(testAdapter().getCodSettlementData({ trackingNumbers: ['SND-000001'] })).rejects.toMatchObject({
      status: 501,
      code: 'NOT_IMPLEMENTED',
    });
    await expect(testAdapter().getCodSettlementData({ trackingNumbers: [] })).rejects.toThrow(
      /no settlement API/i,
    );
  });

  it('maps French Sendit statuses to canonical shipment statuses', () => {
    expect(mapSenditStatus('Livré')).toBe('delivered');
    expect(mapSenditStatus('Annulé')).toBe('cancelled');
    expect(mapSenditStatus('Non joignable')).toBe('delivery_problem');
    expect(mapSenditStatus('Refusé')).toBe('returned_to_sender');
    expect(mapSenditStatus('En cours de livraison')).toBe('in_transit');
    expect(mapSenditStatus('Ramassé')).toBe('picked_up');
    expect(mapSenditStatus('Something unknown')).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Connect + credentials (gap #1, #2)
// ---------------------------------------------------------------------------

describe('Sendit connect: secrets never serialised, health check green', () => {
  it('connects with mocked HTTP, returns the token webhook URL, never serialises keys', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const { integration, health, webhookUrl } = await connectSendit(owner, ws);
    expect(health.status).toBe('connected');
    expect(integration.status).toBe('connected');
    expect(integration.adapter).toBe('sendit');
    expect(webhookUrl).toMatch(/^\/api\/v1\/webhooks\/carriers\/sendit\?token=[0-9a-f]{32}$/);

    const token = new URL(webhookUrl, 'http://localhost').searchParams.get('token');
    for (const res of [
      await request(app).get('/api/v1/integrations').set(authHeaders(owner.cookies, ws)),
      await request(app)
        .get(`/api/v1/integrations/${integration.id}`)
        .set(authHeaders(owner.cookies, ws)),
    ]) {
      expect(res.status).toBe(200);
      const body = JSON.stringify(res.body);
      expect(body).not.toContain('SENDIT_SECRET_KEY_TEST');
      expect(body).not.toContain('SENDIT_PUBLIC_KEY_TEST');
      expect(body).not.toContain(token);
      expect(body).not.toContain('credentialsCiphertext');
    }
    const raw = await Integration.findById(integration.id).select('+credentialsCiphertext').lean();
    expect(raw.credentialsCiphertext).toBeTruthy();
    expect(raw.credentialsCiphertext).not.toContain('SENDIT_SECRET_KEY_TEST');
    expect(raw.credentialsCiphertext).not.toContain('SENDIT_PUBLIC_KEY_TEST');
    expect(decryptCredentials(raw.credentialsCiphertext).secretKey).toBe('SENDIT_SECRET_KEY_TEST');
    expect(decryptCredentials(raw.credentialsCiphertext).webhookToken).toBe(token);
  });

  it('health check passes via the id-keyed route with mocked HTTP', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const { integration } = await connectSendit(owner, ws);
    const res = await request(app)
      .post(`/api/v1/integrations/${integration.id}/health-check`)
      .set(authHeaders(owner.cookies, ws))
      .send({});
    expect(res.status).toBe(200);
    expect(res.body.data.health.status).toBe('connected');
  });

  it('bad keys fail the health check with 502 and the integration stays error', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const res = await request(app)
      .post('/api/v1/integrations/carrier:sendit/connect')
      .set(authHeaders(owner.cookies, ws))
      .send({ config: { publicKey: 'SENDIT_PUBLIC_KEY_TEST', secretKey: 'WRONG-SECRET-XYZ' } });
    expect(res.status).toBe(502);
    expect(res.body.error.code).toBe('PROVIDER_ERROR');
    expect(JSON.stringify(res.body)).not.toContain('WRONG-SECRET-XYZ');
    const fetched = await request(app).get('/api/v1/integrations').set(authHeaders(owner.cookies, ws));
    expect(fetched.body.data.integrations[0].status).toBe('error');
  });

  it('Sendit credentials are required (missing keys → 400, nothing stored)', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const res = await request(app)
      .post('/api/v1/integrations/carrier:sendit/connect')
      .set(authHeaders(owner.cookies, ws))
      .send({ config: { publicKey: 'SENDIT_PUBLIC_KEY_TEST' } });
    expect(res.status).toBe(400);
    expect(await Integration.countDocuments({ workspaceId: ws })).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Districts sync + rates (gap #4)
// ---------------------------------------------------------------------------

describe('Sendit districts sync + rates', () => {
  it('auto-syncs districts on connect (source of truth, not a hardcoded tariff)', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    await connectSendit(owner, ws);
    await waitFor(async () => {
      const n = await SenditDistrict.countDocuments({ workspaceId: ws });
      return n === 4 ? true : null;
    });
    const maarif = await SenditDistrict.findOne({ workspaceId: ws, districtId: 'D-CASA-MAARIF' }).lean();
    expect(maarif.rateMinor).toBe(1900);
    expect(maarif.deliveryDaysMin).toBe(1);
    expect(maarif.isNeighbourhood).toBe(true);
  });

  it('lists districts and looks up rates by district and by city', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    await seedSendit(owner, ws);
    const list = await request(app)
      .get('/api/v1/carriers/sendit/districts')
      .set(authHeaders(owner.cookies, ws));
    expect(list.status).toBe(200);
    expect(list.body.data.districts).toHaveLength(4);
    const casa = await request(app)
      .get('/api/v1/carriers/sendit/districts?city=Casablanca')
      .set(authHeaders(owner.cookies, ws));
    expect(casa.body.data.districts).toHaveLength(2);

    const byId = await request(app)
      .get('/api/v1/carriers/sendit/rates?districtId=D-RABAT-AGDAL')
      .set(authHeaders(owner.cookies, ws));
    expect(byId.status).toBe(200);
    expect(byId.body.data.rate).toMatchObject({ districtId: 'D-RABAT-AGDAL', rateMinor: 3500 });

    const byCity = await request(app)
      .get('/api/v1/carriers/sendit/rates?city=Rabat')
      .set(authHeaders(owner.cookies, ws));
    expect(byCity.body.data.rate.districtId).toBe('D-RABAT-AGDAL');

    const noRate = await request(app)
      .get('/api/v1/carriers/sendit/rates')
      .set(authHeaders(owner.cookies, ws));
    expect(noRate.status).toBe(400);
  });

  it('manual districts sync trigger enqueues the job (Owner/Admin)', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    await seedSendit(owner, ws);
    const res = await request(app)
      .post('/api/v1/carriers/sendit/districts/sync')
      .set(authHeaders(owner.cookies, ws))
      .send({});
    expect(res.status).toBe(202);
    expect(res.body.data.job.name).toBe('sendit.districts_sync');
    await waitFor(async () => {
      const job = await request(app)
        .get(`/api/v1/jobs/${res.body.data.job.id}`)
        .set(authHeaders(owner.cookies, ws));
      return job.body.data.job.status === 'completed' ? true : null;
    });
  });

  it('provider-keyed sync with kind=districts refreshes the list', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    await seedSendit(owner, ws);
    await SenditDistrict.deleteOne({ workspaceId: ws, districtId: 'D-FREE-ZONE' });
    const res = await request(app)
      .post('/api/v1/integrations/carrier:sendit/sync')
      .set(authHeaders(owner.cookies, ws))
      .send({ kind: 'districts' });
    expect(res.status).toBe(202);
    await waitFor(async () => {
      const n = await SenditDistrict.countDocuments({ workspaceId: ws });
      return n === 4 ? true : null;
    });
  });

  it('webhook-url route returns the absolute token URL (Owner/Admin only)', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const { token } = await seedSendit(owner, ws);
    const res = await request(app)
      .get('/api/v1/carriers/sendit/webhook-url')
      .set(authHeaders(owner.cookies, ws));
    expect(res.status).toBe(200);
    expect(res.body.data.webhookUrl).toContain('/api/v1/webhooks/carriers/sendit?token=');
    expect(res.body.data.webhookUrl).toContain(token);
  });
});

// ---------------------------------------------------------------------------
// Shipments via Sendit (gaps #3, #5, #6)
// ---------------------------------------------------------------------------

describe('Sendit shipments', () => {
  it('creates a shipment with credentials + district from the request (gap #3, #6)', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const { carrier } = await seedSendit(owner, ws);
    const { order } = await seedReadyOrder(owner, ws);
    const res = await request(app)
      .post('/api/v1/shipments')
      .set(authHeaders(owner.cookies, ws))
      .send({ orderId: order.id, carrierId: carrier.id, districtId: 'D-CASA-MAARIF' });
    expect(res.status).toBe(201);
    const shipment = res.body.data.shipment;
    expect(shipment.trackingNumber).toMatch(/^SND-/);
    expect(shipment.status).toBe('created');
    expect(shipment.isTest).toBe(false);
    expect(shipment.senditDistrictId).toBe('D-CASA-MAARIF');
    expect(shipment.senditDistrictName).toBe('Maarif');
    // Shipping cost falls back to the synced district rate (1900), not
    // a hardcoded tariff and not a Sendit-reported value (stub sends none).
    expect(shipment.shippingCostMinor).toBe(1900);
    expect(res.body.data.order.status).toBe('shipped');
    expect(stub.postDeliveriesCount()).toBe(1);
  });

  it('exposes district/isTest/neighbourhood on the shipment (gap #5)', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const { carrier } = await seedSendit(owner, ws);
    const { order } = await seedReadyOrder(owner, ws);
    const shipment = await shipOrder(owner, ws, carrier.id, order.id, { neighbourhood: 'Maârif' });
    expect(shipment).toMatchObject({
      senditDistrictId: 'D-CASA-MAARIF',
      senditDistrictName: 'Maarif',
      neighbourhood: 'Maârif',
      isTest: false,
    });
    const fetched = await request(app)
      .get(`/api/v1/shipments/${shipment.id}`)
      .set(authHeaders(owner.cookies, ws));
    expect(fetched.body.data.shipment).toMatchObject({
      senditDistrictId: 'D-CASA-MAARIF',
      isTest: false,
    });
  });

  it('null rate stays null (not 0) when Sendit reports no cost and no rate exists (gap #5)', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const { carrier } = await seedSendit(owner, ws);
    await SenditDistrict.create({
      workspaceId: ws,
      districtId: 'D-TINGHIR-CENTRE',
      name: 'Centre',
      city: 'Tinghir',
      rateMinor: null,
      syncedAt: new Date(),
    });
    const { order } = await seedReadyOrder(owner, ws, { city: 'Tinghir' });
    const shipment = await shipOrder(owner, ws, carrier.id, order.id, { districtId: 'D-TINGHIR-CENTRE' });
    expect(shipment.shippingCostMinor).toBeNull();
    const stored = await Shipment.findById(shipment.id).lean();
    expect(stored.shippingCostMinor).toBeNull();
  });

  it('a real 0.00 MAD rate stays 0 (distinguishable from not reported)', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const { carrier } = await seedSendit(owner, ws);
    const { order } = await seedReadyOrder(owner, ws, { city: 'Freeville' });
    const shipment = await shipOrder(owner, ws, carrier.id, order.id, { districtId: 'D-FREE-ZONE' });
    expect(shipment.shippingCostMinor).toBe(0);
  });

  it('COD above 5,000 MAD is rejected 422 with a plain message, no parcel created', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const { carrier } = await seedSendit(owner, ws);
    const { order } = await seedReadyOrder(owner, ws, { qty: 21 }); // 21 × 249 MAD = 5,229 MAD
    const res = await request(app)
      .post('/api/v1/shipments')
      .set(authHeaders(owner.cookies, ws))
      .send({ orderId: order.id, carrierId: carrier.id, districtId: 'D-CASA-MAARIF' });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('SENDIT_COD_CAP_EXCEEDED');
    expect(res.body.error.message).toMatch(/5,000 MAD/);
    expect(stub.postDeliveriesCount()).toBe(0);
    expect(await Shipment.countDocuments({ workspaceId: ws })).toBe(0);
  });

  it('non-Moroccan phone is rejected 422', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const { carrier } = await seedSendit(owner, ws);
    const { order } = await seedReadyOrder(owner, ws);
    await Order.updateOne({ _id: order.id }, { $set: { 'customerSnapshot.phone': '0123456789' } });
    const res = await request(app)
      .post('/api/v1/shipments')
      .set(authHeaders(owner.cookies, ws))
      .send({ orderId: order.id, carrierId: carrier.id, districtId: 'D-CASA-MAARIF' });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('SENDIT_INVALID_PHONE');
    expect(stub.postDeliveriesCount()).toBe(0);
  });

  it('missing district is rejected 422 (unknown city, no synced district)', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const { carrier } = await seedSendit(owner, ws);
    const { order } = await seedReadyOrder(owner, ws, { city: 'Tinghir' });
    const res = await request(app)
      .post('/api/v1/shipments')
      .set(authHeaders(owner.cookies, ws))
      .send({ orderId: order.id, carrierId: carrier.id });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('SENDIT_DISTRICT_REQUIRED');
    expect(stub.postDeliveriesCount()).toBe(0);
  });

  it('ambiguous city without a district is rejected 422 (Casablanca has 2 districts)', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const { carrier } = await seedSendit(owner, ws);
    const { order } = await seedReadyOrder(owner, ws);
    const res = await request(app)
      .post('/api/v1/shipments')
      .set(authHeaders(owner.cookies, ws))
      .send({ orderId: order.id, carrierId: carrier.id });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('SENDIT_DISTRICT_REQUIRED');
  });

  it('neighbourhood is required for a non-neighbourhood Casablanca district', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const { carrier } = await seedSendit(owner, ws);
    await SenditDistrict.create({
      workspaceId: ws,
      districtId: 'D-CASA-CENTRE',
      name: 'Centre Ville',
      city: 'Casablanca',
      rateMinor: 1900,
      isNeighbourhood: false,
      syncedAt: new Date(),
    });
    const { order } = await seedReadyOrder(owner, ws);
    const noNeighbourhood = await request(app)
      .post('/api/v1/shipments')
      .set(authHeaders(owner.cookies, ws))
      .send({ orderId: order.id, carrierId: carrier.id, districtId: 'D-CASA-CENTRE' });
    expect(noNeighbourhood.status).toBe(422);
    expect(noNeighbourhood.body.error.code).toBe('SENDIT_DISTRICT_REQUIRED');
    const withNeighbourhood = await request(app)
      .post('/api/v1/shipments')
      .set(authHeaders(owner.cookies, ws))
      .send({
        orderId: order.id,
        carrierId: carrier.id,
        districtId: 'D-CASA-CENTRE',
        neighbourhood: 'Maârif',
      });
    expect(withNeighbourhood.status).toBe(201);
    expect(withNeighbourhood.body.data.shipment.neighbourhood).toBe('Maârif');
  });

  it('falls back to a unique city match when no district is supplied', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const { carrier } = await seedSendit(owner, ws);
    const { order } = await seedReadyOrder(owner, ws, { city: 'Rabat' });
    const res = await request(app)
      .post('/api/v1/shipments')
      .set(authHeaders(owner.cookies, ws))
      .send({ orderId: order.id, carrierId: carrier.id });
    expect(res.status).toBe(201);
    expect(res.body.data.shipment.senditDistrictId).toBe('D-RABAT-AGDAL');
    expect(res.body.data.shipment.shippingCostMinor).toBe(3500);
  });

  it('regression: creating twice with the same order → one parcel, same code', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const { carrier } = await seedSendit(owner, ws);
    const { order } = await seedReadyOrder(owner, ws);
    const first = await shipOrder(owner, ws, carrier.id, order.id);
    // Simulate a lost response: the order is back to ready_to_ship and
    // the client retries the same creation.
    await Order.updateOne(
      { _id: order.id },
      { $set: { status: 'ready_to_ship', shippingStatus: 'ready' } },
    );
    const second = await shipOrder(owner, ws, carrier.id, order.id);
    expect(second.trackingNumber).toBe(first.trackingNumber);
    expect(second.id).toBe(first.id);
    expect(stub.postDeliveriesCount()).toBe(1);
    expect(await Shipment.countDocuments({ workspaceId: ws, orderId: order.id })).toBe(1);
  });

  it('downloads the label as PDF bytes', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const { carrier } = await seedSendit(owner, ws);
    const { order } = await seedReadyOrder(owner, ws);
    const shipment = await shipOrder(owner, ws, carrier.id, order.id);
    const res = await request(app)
      .get(`/api/v1/shipments/${shipment.id}/label`)
      .set(authHeaders(owner.cookies, ws));
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/application\/pdf/);
    expect(Buffer.isBuffer(res.body) ? res.body.toString() : res.text).toContain('%PDF-1.4');
  });
});

// ---------------------------------------------------------------------------
// Webhooks (gap #4: token verification)
// ---------------------------------------------------------------------------

describe('Sendit webhooks: token, idempotency, status mapping', () => {
  it('delivered twice = one OrderEvent; delivered is collected, never settled', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const { carrier, token } = await seedSendit(owner, ws);
    const { order } = await seedReadyOrder(owner, ws);
    const shipment = await shipOrder(owner, ws, carrier.id, order.id);
    const payload = { code: shipment.trackingNumber, newStatus: 'Livré' };
    const first = await senditWebhook(token, payload);
    expect(first.status).toBe(200);
    expect(first.body.data.processed).toBe(true);
    expect(first.body.data.duplicate).toBe(false);
    const eventsAfterFirst = await OrderEvent.countDocuments({ workspaceId: ws, orderId: order.id });
    const second = await senditWebhook(token, payload);
    expect(second.status).toBe(200);
    expect(second.body.data.duplicate).toBe(true);
    expect(await OrderEvent.countDocuments({ workspaceId: ws, orderId: order.id })).toBe(eventsAfterFirst);
    const fetched = await Order.findById(order.id).lean();
    expect(fetched.status).toBe('delivered');
    expect(fetched.paymentStatus).toBe('collected'); // never settled
    expect(fetched.settledMinor).toBe(0);
  });

  it('rejects a wrong or missing token (401) when a token is configured', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const { carrier, token } = await seedSendit(owner, ws);
    const { order } = await seedReadyOrder(owner, ws);
    const shipment = await shipOrder(owner, ws, carrier.id, order.id);
    const wrong = await senditWebhook('deadbeefdeadbeefdeadbeefdeadbeef', {
      code: shipment.trackingNumber,
      newStatus: 'Livré',
    });
    expect(wrong.status).toBe(401);
    const missing = await senditWebhook(null, { code: shipment.trackingNumber, newStatus: 'Livré' });
    expect(missing.status).toBe(401);
    expect((await Order.findById(order.id).lean()).status).toBe('shipped');
    expect(token).toBeTruthy();
  });

  it('maps unreachable → delivery_problem, refused → returned, cancelled → cancelled', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const { carrier, token } = await seedSendit(owner, ws);
    const cases = [
      ['Non joignable', 'delivery_problem'],
      ['Refusé', 'returned_to_sender'],
      ['Annulé', 'cancelled'],
    ];
    for (const [senditStatus, expected] of cases) {
      const { order } = await seedReadyOrder(owner, ws);
      const shipment = await shipOrder(owner, ws, carrier.id, order.id);
      const res = await senditWebhook(token, { code: shipment.trackingNumber, newStatus: senditStatus });
      expect(res.status).toBe(200);
      expect(res.body.data.processed).toBe(true);
      const fresh = await Shipment.findById(shipment.id).lean();
      expect(fresh.status).toBe(expected);
    }
  });

  it('in-transit moves the order to in_transit; unknown code is 200 processed:false', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const { carrier, token } = await seedSendit(owner, ws);
    const { order } = await seedReadyOrder(owner, ws);
    const shipment = await shipOrder(owner, ws, carrier.id, order.id);
    const res = await senditWebhook(token, {
      code: shipment.trackingNumber,
      newStatus: 'En cours de livraison',
    });
    expect(res.status).toBe(200);
    expect((await Order.findById(order.id).lean()).status).toBe('in_transit');
    const unknown = await senditWebhook(token, { code: 'SND-999999', newStatus: 'Livré' });
    expect(unknown.status).toBe(200);
    expect(unknown.body.data.processed).toBe(false);
  });

  it('also reads reference/status and resolves the parcel by order reference', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const { carrier, token } = await seedSendit(owner, ws);
    const { order } = await seedReadyOrder(owner, ws);
    const shipment = await shipOrder(owner, ws, carrier.id, order.id);
    const res = await senditWebhook(token, { reference: order.orderNumber, status: 'delivered' });
    expect(res.status).toBe(200);
    expect(res.body.data.processed).toBe(true);
    expect((await Shipment.findById(shipment.id).lean()).status).toBe('delivered');
  });
});

// ---------------------------------------------------------------------------
// Test parcels + finance gating
// ---------------------------------------------------------------------------

describe('Sendit test parcels', () => {
  it('test-parcel endpoint creates the 1 MAD parcel with no local records', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    await seedSendit(owner, ws);
    const res = await request(app)
      .post('/api/v1/carriers/sendit/test-parcel')
      .set(authHeaders(owner.cookies, ws))
      .send({ districtId: 'D-CASA-MAARIF', phone: '0612345678' });
    expect(res.status).toBe(201);
    expect(res.body.data.testParcel.code).toMatch(/^SND-/);
    expect(res.body.data.testParcel.isTest).toBe(true);
    expect(res.body.data.testParcel.amountMinor).toBe(100);
    const call = stub.calls.find((c) => c.url.endsWith('/api/v1/deliveries') && c.method === 'POST');
    expect(call.body.amount).toBe(1);
    expect(call.body.name).toBe(SENDIT_TEST_PARCEL_NAME);
    expect(await Shipment.countDocuments({ workspaceId: ws })).toBe(0);
    expect(await LedgerEntry.countDocuments({ workspaceId: ws })).toBe(0);
  });

  it('test mode on the integration ships a TEST parcel that never enters finance', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const { carrier, token, integration } = await seedSendit(owner, ws);
    await request(app)
      .patch(`/api/v1/integrations/${integration.id}`)
      .set(authHeaders(owner.cookies, ws))
      .send({ config: { testMode: true } });
    const { order } = await seedReadyOrder(owner, ws);
    const shipment = await shipOrder(owner, ws, carrier.id, order.id);
    expect(shipment.isTest).toBe(true);
    expect(shipment.codAmountMinor).toBe(100);
    expect(shipment.shippingCostMinor).toBe(0);
    const delivered = await senditWebhook(token, { code: shipment.trackingNumber, newStatus: 'Livré' });
    expect(delivered.status).toBe(200);
    expect((await Shipment.findById(shipment.id).lean()).status).toBe('delivered');
    const freshOrder = await Order.findById(order.id).lean();
    expect(freshOrder.status).toBe('shipped'); // never moved to delivered
    expect(freshOrder.paymentStatus).toBe('cod_pending');
    expect(freshOrder.deliveredCodMinor).toBe(0);
    // No finance effect from the test parcel: no delivered_cod and no
    // settled_cod entries. (Order creation itself writes one
    // `expected_cod` entry — pre-existing behaviour, unrelated to the
    // parcel — so the count is scoped to delivery/settlement types.)
    expect(
      await LedgerEntry.countDocuments({
        workspaceId: ws,
        type: { $in: ['delivered_cod', 'settled_cod'] },
      }),
    ).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Settlement: remittance statement import
// ---------------------------------------------------------------------------

describe('Sendit settlement import (no settlement API — CSV only)', () => {
  async function deliverOrder(owner, ws, carrier, token) {
    const { order } = await seedReadyOrder(owner, ws);
    const shipment = await shipOrder(owner, ws, carrier.id, order.id);
    await senditWebhook(token, { code: shipment.trackingNumber, newStatus: 'Livré' });
    return { order, shipment };
  }

  it('settles a delivered order by delivery code, exactly like a CarrierPayout', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const { carrier, token } = await seedSendit(owner, ws);
    const { order, shipment } = await deliverOrder(owner, ws, carrier, token);
    const csv = `deliveryCode,amountMinor,payoutReference\n${shipment.trackingNumber},24900,REM-2026-001\n`;
    const res = await request(app)
      .post('/api/v1/finance/carrier-payouts/import/sendit')
      .set(authHeaders(owner.cookies, ws))
      .attach('file', Buffer.from(csv), 'statement.csv');
    expect(res.status).toBe(202);
    expect(res.body.data.payouts).toHaveLength(1);
    expect(res.body.data.exceptions).toHaveLength(0);
    expect(res.body.data.payouts[0].carrierName).toBe('Sendit');
    const fresh = await Order.findById(order.id).lean();
    expect(fresh.paymentStatus).toBe('settled');
    expect(fresh.settledMinor).toBe(24900);
    expect(await LedgerEntry.countDocuments({ workspaceId: ws, type: 'settled_cod' })).toBe(1);
  });

  it('re-importing the same statement never double-settles', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const { carrier, token } = await seedSendit(owner, ws);
    const { shipment } = await deliverOrder(owner, ws, carrier, token);
    const csv = `deliveryCode,amountMinor,payoutReference\n${shipment.trackingNumber},24900,REM-2026-002\n`;
    const first = await request(app)
      .post('/api/v1/finance/carrier-payouts/import/sendit')
      .set(authHeaders(owner.cookies, ws))
      .attach('file', Buffer.from(csv), 'statement.csv');
    expect(first.body.data.payouts).toHaveLength(1);
    const second = await request(app)
      .post('/api/v1/finance/carrier-payouts/import/sendit')
      .set(authHeaders(owner.cookies, ws))
      .attach('file', Buffer.from(csv), 'statement.csv');
    expect(second.status).toBe(202);
    expect(second.body.data.payouts).toHaveLength(0);
    expect(second.body.data.exceptions).toHaveLength(1);
    expect(await LedgerEntry.countDocuments({ workspaceId: ws, type: 'settled_cod' })).toBe(1);
  });

  it('over-settlement and test parcels are rejected as exceptions, never settled', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const { carrier, token, integration } = await seedSendit(owner, ws);
    const { order, shipment } = await deliverOrder(owner, ws, carrier, token);
    const overCsv = `deliveryCode,amountMinor,payoutReference\n${shipment.trackingNumber},30000,REM-2026-003\n`;
    const over = await request(app)
      .post('/api/v1/finance/carrier-payouts/import/sendit')
      .set(authHeaders(owner.cookies, ws))
      .attach('file', Buffer.from(overCsv), 'statement.csv');
    expect(over.body.data.payouts).toHaveLength(0);
    expect(over.body.data.exceptions[0].type).toBe('over_paid');
    expect((await Order.findById(order.id).lean()).paymentStatus).toBe('collected');

    // Test parcel line: never settled.
    await request(app)
      .patch(`/api/v1/integrations/${integration.id}`)
      .set(authHeaders(owner.cookies, ws))
      .send({ config: { testMode: true } });
    const testOrderSeed = await seedReadyOrder(owner, ws);
    const testShipment = await shipOrder(owner, ws, carrier.id, testOrderSeed.order.id);
    expect(testShipment.isTest).toBe(true);
    const testCsv = `deliveryCode,amountMinor,payoutReference\n${testShipment.trackingNumber},100,REM-2026-004\n`;
    const testRes = await request(app)
      .post('/api/v1/finance/carrier-payouts/import/sendit')
      .set(authHeaders(owner.cookies, ws))
      .attach('file', Buffer.from(testCsv), 'statement.csv');
    expect(testRes.body.data.payouts).toHaveLength(0);
    expect(testRes.body.data.exceptions[0].type).toBe('test_parcel');
  });
});

// ---------------------------------------------------------------------------
// Tenant isolation
// ---------------------------------------------------------------------------

describe('Sendit tenant isolation', () => {
  it('another workspace sees no districts, no webhook URL, and cannot use the carrier', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const { carrier } = await seedSendit(owner, ws);
    const other = await makeOwner(app);
    const ws2 = other.workspace.id;
    const districts = await request(app)
      .get('/api/v1/carriers/sendit/districts')
      .set(authHeaders(other.cookies, ws2));
    expect(districts.status).toBe(200);
    expect(districts.body.data.districts).toHaveLength(0);
    const webhookUrl = await request(app)
      .get('/api/v1/carriers/sendit/webhook-url')
      .set(authHeaders(other.cookies, ws2));
    expect(webhookUrl.status).toBe(404);
    const { order } = await seedReadyOrder(other, ws2);
    const ship = await request(app)
      .post('/api/v1/shipments')
      .set(authHeaders(other.cookies, ws2))
      .send({ orderId: order.id, carrierId: carrier.id, districtId: 'D-CASA-MAARIF' });
    expect(ship.status).toBe(404);
  });
});
