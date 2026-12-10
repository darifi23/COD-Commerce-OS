// Independent Sendit smoke — QA/DOCS integrator run (2026-12-10).
// Real server + mongodb-memory-server, HTTP only. No live Sendit calls:
// connect is NOT exercised (it would call app.sendit.ma); the webhook
// token row is seeded directly in the DB with placeholder keys.
import '../tests/setup.js';
import request from 'supertest';
import mongoose from 'mongoose';
import { startTestDb, stopTestDb, makeOwner, authHeaders } from '../tests/helpers.js';
import { seedCatalog, makeOrder, transitionOrder } from '../tests/phase2-helpers.js';
import Integration from '../src/models/Integration.js';
import Shipment from '../src/models/Shipment.js';
import Carrier from '../src/models/Carrier.js';
import { encryptCredentials } from '../src/utils/encryption.js';

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

const app = await startTestDb();
try {
  // 1. signup -> workspace
  const owner = await makeOwner(app);
  const ws = owner.workspace.id;
  const h = authHeaders(owner.cookies, ws);
  check('signup + workspace created', Boolean(owner.user?.id && ws));

  // 2. integrations list loads (Sendit config page data source)
  let r = await request(app).get('/api/v1/integrations').set(h);
  check(
    'GET /integrations 200, empty list',
    r.status === 200 && Array.isArray(r.body.data.integrations) && r.body.data.integrations.length === 0,
    `status=${r.status}`,
  );

  // 3. districts endpoints without keys
  r = await request(app).get('/api/v1/carriers/sendit/districts').set(h);
  check(
    'GET /carriers/sendit/districts 200, empty list, no keys needed',
    r.status === 200 && r.body.data.districts.length === 0 && r.body.data.meta.total === 0,
    `status=${r.status}`,
  );
  r = await request(app).get('/api/v1/carriers/sendit/rates').set(h);
  check(
    'GET /carriers/sendit/rates no params -> 400 (Zod validation)',
    r.status === 400,
    `status=${r.status}`,
  );
  r = await request(app).get('/api/v1/carriers/sendit/rates?city=Agadir').set(h);
  check(
    'GET /carriers/sendit/rates?city=Agadir, no districts synced -> 422 SENDIT_DISTRICT_REQUIRED',
    r.status === 422 && r.body.error?.code === 'SENDIT_DISTRICT_REQUIRED',
    `status=${r.status} code=${r.body.error?.code}`,
  );

  // 4. sync + test-parcel + webhook-url refuse without credentials
  r = await request(app).post('/api/v1/carriers/sendit/districts/sync').set(h);
  check(
    'POST /carriers/sendit/districts/sync without connection -> 422',
    r.status === 422,
    `status=${r.status} ${r.body.error?.message ?? ''}`,
  );
  r = await request(app)
    .post('/api/v1/carriers/sendit/test-parcel')
    .set(h)
    .send({ districtId: 'D1', phone: '0612345678' });
  check(
    'POST /carriers/sendit/test-parcel without connection -> 422',
    r.status === 422,
    `status=${r.status} ${r.body.error?.message ?? ''}`,
  );
  r = await request(app).get('/api/v1/carriers/sendit/webhook-url').set(h);
  check('GET /carriers/sendit/webhook-url without connection -> 404', r.status === 404, `status=${r.status}`);

  // 5. webhook: seed integration row with encrypted webhook token (placeholder keys)
  const token = 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6';
  const row = await Integration.create({
    workspaceId: ws,
    provider: 'carrier',
    name: 'Sendit',
    status: 'connected',
    adapter: 'sendit',
    config: { carrierCode: 'sendit', testMode: false },
    credentialsCiphertext: encryptCredentials({
      publicKey: 'SENDIT_PUBLIC_KEY_TEST',
      secretKey: 'SENDIT_SECRET_KEY_TEST',
      webhookToken: token,
    }),
  });
  check('seeded Sendit integration row with encrypted token', Boolean(row._id));

  r = await request(app).get('/api/v1/carriers/sendit/webhook-url').set(h);
  check(
    'GET /carriers/sendit/webhook-url returns tokenised URL',
    r.status === 200 &&
      typeof r.body.data.webhookUrl === 'string' &&
      r.body.data.webhookUrl.includes(`token=${token}`),
    `status=${r.status} url=${r.body.data.webhookUrl ?? ''}`,
  );

  const hookBody = { code: 'SENDIT-UNKNOWN-1', newStatus: 'Livré', reference: 'ORD-UNKNOWN' };
  r = await request(app).post('/api/v1/webhooks/carriers/sendit?token=wrongtoken').send(hookBody);
  check('webhook with wrong token -> 401', r.status === 401, `status=${r.status}`);
  r = await request(app).post('/api/v1/webhooks/carriers/sendit').send(hookBody);
  check('webhook with no token -> 401', r.status === 401, `status=${r.status}`);
  r = await request(app).post(`/api/v1/webhooks/carriers/sendit?token=${token}`).send(hookBody);
  check(
    'webhook with right token, unknown parcel -> 200 processed:false',
    r.status === 200 && r.body.data.processed === false,
    `status=${r.status} ${JSON.stringify(r.body.data)}`,
  );
  // duplicate delivery of the same unknown-parcel event is still processed:false (no claim made)
  r = await request(app).post(`/api/v1/webhooks/carriers/sendit?token=${token}`).send(hookBody);
  check(
    'webhook repeat, unknown parcel -> 200 processed:false (no retry storm)',
    r.status === 200 && r.body.data.processed === false,
    `status=${r.status}`,
  );

  // 6. settlement import with fixture CSV
  const catalog = await seedCatalog(app, owner, ws);
  const variantId = catalog.product.variants[0]._id ?? catalog.product.variants[0].id;
  const deliveredRaw = await makeOrder(app, owner, ws, {
    storeId: catalog.store._id ?? catalog.store.id,
    items: [{ variantId, quantity: 1 }],
  });
  const deliveredId = deliveredRaw.id ?? deliveredRaw._id;
  const delivered = { ...deliveredRaw, _id: deliveredId };
  await transitionOrder(app, owner, ws, deliveredId, 'confirmed');
  await transitionOrder(app, owner, ws, deliveredId, 'ready_to_ship');
  await transitionOrder(app, owner, ws, deliveredId, 'shipped');
  await transitionOrder(app, owner, ws, deliveredId, 'delivered');
  const orderNumber = delivered.orderNumber;
  // test-parcel shipment row (must be rejected by payout matching)
  const carrierRow = await Carrier.create({
    workspaceId: ws,
    name: 'Sendit',
    code: 'sendit',
    status: 'active',
  });
  await Shipment.create({
    workspaceId: ws,
    orderId: new mongoose.Types.ObjectId(),
    trackingNumber: 'SENDIT-TEST-1',
    status: 'created',
    isTest: true,
    carrierId: carrierRow._id,
    shipmentNumber: 'SHP-TEST-1',
    codAmountMinor: 100,
    recipientSnapshot: { name: 'Test Recipient', phone: '0612345678', address: 'Test', city: 'Agadir' },
  });
  const csv = [
    'deliveryCode,orderReference,amountMinor,payoutReference',
    `,${orderNumber},${delivered.codAmountMinor},SENDIT-REM-001`,
    'SENDIT-TEST-1,,100,SENDIT-REM-001',
    `,${orderNumber},99999999,SENDIT-REM-002`,
    ',ORD-DOES-NOT-EXIST,5000,SENDIT-REM-003',
  ].join('\n');
  r = await request(app)
    .post('/api/v1/finance/carrier-payouts/import/sendit')
    .set(h)
    .attach('file', Buffer.from(csv), 'sendit-remittance.csv');
  const d = r.body.data;
  console.log('EXCEPTIONS:', JSON.stringify(d?.exceptions, null, 2));
  check(
    'settlement import -> 202, 1 payout created',
    r.status === 202 && d.payouts.length === 1,
    `status=${r.status} payouts=${d?.payouts?.length} exceptions=${d?.exceptions?.length}`,
  );
  const types = (d?.exceptions ?? []).map((e) => e.type).sort();
  check(
    'settlement import exceptions: test_parcel + over_paid + unmatched',
    types.includes('test_parcel') && types.includes('over_paid') && types.includes('unmatched_payout_line'),
    `types=${types.join(',')}`,
  );
  // verify the payout actually settled the order
  const Order = (await import('../src/models/Order.js')).default;
  const after = await Order.findById(delivered._id).lean();
  check(
    'delivered order settledMinor == codAmountMinor after import',
    after.settledMinor === delivered.codAmountMinor,
    `settledMinor=${after.settledMinor} cod=${delivered.codAmountMinor}`,
  );

  // 7. cross-workspace isolation on Sendit routes
  const other = await makeOwner(app, { email: 'other@example.com' });
  const h2 = authHeaders(other.cookies, other.workspace.id);
  r = await request(app).get('/api/v1/carriers/sendit/districts').set(h2);
  check(
    'other workspace sees its own (empty) districts list',
    r.status === 200 && r.body.data.districts.length === 0,
    `status=${r.status}`,
  );
  r = await request(app).get('/api/v1/carriers/sendit/webhook-url').set(h2);
  check('other workspace webhook-url -> 404 (no token leak)', r.status === 404, `status=${r.status}`);
} finally {
  await stopTestDb();
}
const failed = results.filter((x) => !x.ok);
console.log(`\nSMOKE: ${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
