// Phase 6.2 performance fixture + measurement (NOT a test suite file).
// Run:  node scripts/perf-10k.mjs
// Seeds 10,500 orders via the real Mongoose models into an in-memory
// MongoDB (mongodb-memory-server, never Atlas), then measures the real
// hot paths through the HTTP API (supertest + a real registered user, so
// auth + workspaceScope + validation are in the measured path) and prints
// median timings + index/explain verification. Results go to
// docs/PERFORMANCE.md — this script prints the numbers, it does not
// invent them.
//
// Seeding uses the models directly (insertMany) on purpose: the order
// service path (createOrder) does ~15 writes + automation per order and
// is capped at 100 orders/month on the free plan, so 10,500 orders
// through the service would take hours. A small number of orders IS
// created through the service in the security suite; here the fixture
// only needs realistic stored documents for the read paths under test.
process.env.NODE_ENV = 'test';
process.env.CLIENT_URL = 'http://localhost:5173';
process.env.PORT = '5000';
process.env.JWT_ACCESS_SECRET = 'test-access-secret-that-is-long-enough-0123456789';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-that-is-long-enough-0123456789';
process.env.JWT_ACCESS_EXPIRES_IN = '15m';
process.env.JWT_REFRESH_EXPIRES_DAYS = '7';
process.env.BCRYPT_COST = '12';
process.env.LOG_LEVEL = 'error';
process.env.INTEGRATION_ENCRYPTION_KEY =
  '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
process.env.RATE_LIMIT_AUTH_MAX = '200';
process.env.RATE_LIMIT_API_MAX = '10000';
delete process.env.MONGODB_URI;

import fs from 'node:fs';
import path from 'node:path';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

const ORDER_COUNT = 10_500;
const CUSTOMER_COUNT = 200;

// Deterministic pseudo-random (LCG) so the fixture is reproducible.
let seed = 20261210;
function rnd() {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
}
function pick(arr) {
  return arr[Math.floor(rnd() * arr.length)];
}

const STATUSES = [
  ...Array(5500).fill('delivered'),
  ...Array(1200).fill('new'),
  ...Array(800).fill('pending_confirmation'),
  ...Array(700).fill('confirmed'),
  ...Array(400).fill('ready_to_ship'),
  ...Array(500).fill('shipped'),
  ...Array(400).fill('in_transit'),
  ...Array(100).fill('delivery_problem'),
  ...Array(500).fill('returned'),
  ...Array(300).fill('cancelled'),
  ...Array(100).fill('no_answer'),
];
const CITIES = ['Casablanca', 'Rabat', 'Marrakech', 'Agadir', 'Tangier', 'Fes', 'Meknes', 'Oujda'];
const FIRST = ['Fatima', 'Youssef', 'Khadija', 'Omar', 'Salma', 'Hassan', 'Aicha', 'Mehdi', 'Sara', 'Karim'];
const LAST = ['Zahra', 'Benali', 'El Fassi', 'Alaoui', 'Idrissi', 'Berrada', 'Tazi', 'Chraibi'];

const results = {};
function record(name, ms, extra = {}) {
  results[name] = { ms: Math.round(ms * 10) / 10, ...extra };
  console.log(`  ${name}: ${ms.toFixed(1)} ms${extra.note ? ` (${extra.note})` : ''}`);
}

async function timeMedian(label, fn, runs = 3) {
  await fn(); // warm-up (JIT, index/plan cache, connection pool)
  const times = [];
  let last;
  for (let i = 0; i < runs; i += 1) {
    const t0 = performance.now();
    last = await fn();
    times.push(performance.now() - t0);
  }
  times.sort((a, b) => a - b);
  record(label, times[Math.floor(times.length / 2)], { min: +times[0].toFixed(1), max: +times[times.length - 1].toFixed(1) });
  return last;
}

async function main() {
  const dbPath = path.join(process.cwd(), '.test-dbs', `perf-${Date.now().toString(36)}`);
  fs.mkdirSync(dbPath, { recursive: true });
  const mongod = await MongoMemoryServer.create({ instance: { dbPath } });
  await mongoose.connect(mongod.getUri());
  await Promise.all(Object.values(mongoose.models).map((m) => m.init()));

  const { createApp } = await import('../src/app.js');
  const request = (await import('supertest')).default;
  const Order = (await import('../src/models/Order.js')).default;
  const Customer = (await import('../src/models/Customer.js')).default;
  const Expense = (await import('../src/models/Expense.js')).default;
  const Product = (await import('../src/models/Product.js')).default;
  const ProductVariant = (await import('../src/models/ProductVariant.js')).default;
  const Store = (await import('../src/models/Store.js')).default;
  const Workspace = (await import('../src/models/Workspace.js')).default;
  const app = createApp();

  // --- register a real user (real auth path for every measured call) ---
  const t0 = performance.now();
  const reg = await request(app)
    .post('/api/v1/auth/register')
    .send({ name: 'Perf Owner', email: 'perf@example.ma', password: 'Password123', workspaceName: 'Perf Shop' });
  if (reg.status !== 201) throw new Error(`register failed: ${reg.status} ${JSON.stringify(reg.body)}`);
  const cookies = (reg.headers['set-cookie'] || []).map((c) => c.split(';')[0]).join('; ');
  const wsId = reg.body.data.workspace.id;
  const ownerId = new mongoose.Types.ObjectId(reg.body.data.user.id);
  const wsObjectId = new mongoose.Types.ObjectId(wsId);
  console.log(`register: ${(performance.now() - t0).toFixed(0)} ms`);

  const store = await Store.create({ workspaceId: wsObjectId, name: 'Website', slug: 'website', isDefault: true, status: 'active' });
  const product = await Product.create({
    workspaceId: wsObjectId, storeId: store._id, name: 'Ruffle Abaya', slug: 'ruffle-abaya', status: 'active',
  });
  const variants = await ProductVariant.insertMany([
    { workspaceId: wsObjectId, productId: product._id, sku: 'RUFFLE-BORD-S', name: 'Ruffle Abaya Bordeaux S', attributes: { colour: 'Bordeaux', size: 'S' }, sellingPriceMinor: 24900, costPriceMinor: 9000, stockQuantity: 100000, status: 'active' },
    { workspaceId: wsObjectId, productId: product._id, sku: 'RUFFLE-BLACK-M', name: 'Ruffle Abaya Black M', attributes: { colour: 'Black', size: 'M' }, sellingPriceMinor: 24900, costPriceMinor: 9000, stockQuantity: 100000, status: 'active' },
  ]);

  // --- 200 customers ---
  const customers = [];
  for (let i = 0; i < CUSTOMER_COUNT; i += 1) {
    const phone = `+2126${String(10000000 + i * 37).slice(0, 8)}`;
    customers.push({
      workspaceId: wsObjectId,
      firstName: pick(FIRST),
      lastName: pick(LAST),
      phone,
      phoneRaw: `06${phone.slice(5)}`,
      city: pick(CITIES),
      address: `${i + 1} Rue Test, ${pick(CITIES)}`,
      whatsappConsent: 'unknown',
      metrics: { totalOrders: 0, deliveredOrders: 0, cancelledOrders: 0, returnedOrders: 0, noAnswerOrders: 0, returnRate: 0, totalDeliveredRevenueMinor: 0, totalSpentMinor: 0 },
    });
  }
  const createdCustomers = await Customer.insertMany(customers);
  console.log(`seeded ${createdCustomers.length} customers`);

  // --- 10,500 orders over the last 60 days ---
  const now = Date.now();
  const dayMs = 24 * 60 * 60 * 1000;
  const orders = [];
  for (let i = 0; i < ORDER_COUNT; i += 1) {
    const status = STATUSES[i];
    const cust = createdCustomers[i % CUSTOMER_COUNT];
    const variant = variants[i % 2];
    const qty = 1 + Math.floor(rnd() * 2);
    const totalMinor = 24900 * qty;
    const createdAt = new Date(now - Math.floor(rnd() * 60) * dayMs - Math.floor(rnd() * dayMs));
    const delivered = status === 'delivered';
    const returned = status === 'returned';
    orders.push({
      workspaceId: wsObjectId,
      storeId: store._id,
      customerId: cust._id,
      orderNumber: `CMD-${String(100000 + i)}`,
      externalOrderId: null,
      source: 'manual',
      status,
      paymentStatus: delivered ? 'collected' : 'cod_pending',
      shippingStatus: delivered ? 'delivered' : returned ? 'returned_to_sender' : 'not_shipped',
      customerSnapshot: {
        firstName: cust.firstName, lastName: cust.lastName, phone: cust.phone,
        phoneRaw: cust.phoneRaw, email: null, city: cust.city, address: cust.address, notes: '',
      },
      city: cust.city,
      address: cust.address,
      notes: '',
      customerNotes: '',
      items: [{
        productId: product._id, variantId: variant._id, sku: variant.sku, name: variant.name,
        attributesSnapshot: variant.attributes, quantity: qty,
        unitPriceMinor: 24900, unitCostMinor: 9000, discountMinor: 0,
        lineTotalMinor: 24900 * qty, currency: 'MAD', returnedQuantity: 0,
      }],
      subtotalMinor: totalMinor,
      discountMinor: 0,
      shippingFeeMinor: 0,
      totalMinor,
      currency: 'MAD',
      codAmountMinor: totalMinor,
      productCostMinor: 9000 * qty,
      packagingCostMinor: 500,
      outboundShippingCostMinor: 2500,
      returnShippingCostMinor: returned ? 2500 : 0,
      expectedCodMinor: totalMinor,
      deliveredCodMinor: delivered ? totalMinor : 0,
      settledMinor: 0,
      duplicateKey: `perf-${i}`,
      duplicateOfOrderId: null,
      duplicateResolution: null,
      tags: [],
      createdAt,
      updatedAt: createdAt,
    });
  }
  const tSeed = performance.now();
  for (let i = 0; i < orders.length; i += 1500) {
    await Order.insertMany(orders.slice(i, i + 1500), { ordered: false });
  }
  console.log(`seeded ${ORDER_COUNT} orders in ${(performance.now() - tSeed).toFixed(0)} ms`);

  // --- a few expenses so the profit report has ad allocation work ---
  await Expense.insertMany([
    { workspaceId: wsObjectId, type: 'advertising', amountMinor: 120000, currency: 'MAD', date: new Date(now - 10 * dayMs), description: 'Meta ads', status: 'active', createdBy: ownerId },
    { workspaceId: wsObjectId, type: 'advertising', amountMinor: 80000, currency: 'MAD', date: new Date(now - 40 * dayMs), description: 'Meta ads', status: 'active', createdBy: ownerId },
    { workspaceId: wsObjectId, type: 'fees', amountMinor: 15000, currency: 'MAD', date: new Date(now - 5 * dayMs), description: 'Fees', status: 'active', createdBy: ownerId },
    { workspaceId: wsObjectId, type: 'other', amountMinor: 30000, currency: 'MAD', date: new Date(now - 20 * dayMs), description: 'Packaging bulk', status: 'active', createdBy: ownerId },
  ]);

  const totalInDb = await Order.countDocuments({ workspaceId: wsObjectId });
  console.log(`orders in DB: ${totalInDb}`);
  const h = { Cookie: cookies, 'x-workspace-id': wsId };

  // --- measurements (HTTP, median of 3 after a warm-up) ---
  console.log('\n-- orders list --');
  const p1 = await timeMedian('orders list page 1 (limit 20)', async () => {
    const r = await request(app).get('/api/v1/orders?page=1&limit=20').set(h);
    if (r.status !== 200) throw new Error(`list p1: ${r.status}`);
    return r;
  });
  console.log(`  page 1 total: ${p1.body.meta.total}`);
  await timeMedian('orders list middle page (page 250)', async () => {
    const r = await request(app).get('/api/v1/orders?page=250&limit=20').set(h);
    if (r.status !== 200) throw new Error(`list mid: ${r.status}`);
    return r;
  });
  const lastPage = Math.ceil(totalInDb / 20);
  await timeMedian(`orders list last page (page ${lastPage})`, async () => {
    const r = await request(app).get(`/api/v1/orders?page=${lastPage}&limit=20`).set(h);
    if (r.status !== 200) throw new Error(`list last: ${r.status}`);
    return r;
  });
  await timeMedian('orders list filtered status=delivered page 1', async () => {
    const r = await request(app).get('/api/v1/orders?status=delivered&page=1&limit=20').set(h);
    if (r.status !== 200) throw new Error(`list filtered: ${r.status}`);
    return r;
  });
  await timeMedian('orders list search "Fatima" page 1', async () => {
    const r = await request(app).get('/api/v1/orders?search=Fatima&page=1&limit=20').set(h);
    if (r.status !== 200) throw new Error(`list search: ${r.status}`);
    return r;
  });

  console.log('\n-- dashboard / profit / customers --');
  const dash = await timeMedian('dashboard overview (default 30d period)', async () => {
    const r = await request(app).get('/api/v1/dashboard/overview').set(h);
    if (r.status !== 200) throw new Error(`dashboard: ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`);
    return r;
  });
  console.log(`  dashboard totalOrders: ${dash.body.data.kpis.totalOrders}`);
  const start60 = new Date(now - 60 * dayMs).toISOString().slice(0, 10);
  const endToday = new Date(now).toISOString().slice(0, 10);
  const profit = await timeMedian('profit report (60d range, all orders)', async () => {
    const r = await request(app).get(`/api/v1/finance/profit?startDate=${start60}&endDate=${endToday}`).set(h);
    if (r.status !== 200) throw new Error(`profit: ${r.status}`);
    return r;
  });
  console.log(`  profit totalOrders: ${profit.body.data.totalOrders}, netProfit: ${profit.body.data.profit.netProfit}`);
  await timeMedian('customers list page 1 (limit 20)', async () => {
    const r = await request(app).get('/api/v1/customers?page=1&limit=20').set(h);
    if (r.status !== 200) throw new Error(`customers: ${r.status}`);
    return r;
  });
  await timeMedian('customers list search "Fatima"', async () => {
    const r = await request(app).get('/api/v1/customers?search=Fatima&page=1&limit=20').set(h);
    if (r.status !== 200) throw new Error(`customers search: ${r.status}`);
    return r;
  });

  // --- index verification + explain ---
  console.log('\n-- indexes --');
  for (const [name, model] of [['Order', Order], ['Customer', Customer], ['Expense', Expense]]) {
    const idx = await model.collection.getIndexes();
    console.log(`  ${name}: ${Object.keys(idx).join(', ')}`);
    results[`${name} indexes`] = Object.keys(idx);
  }
  const explain = await Order.find({ workspaceId: wsObjectId, deletedAt: null })
    .sort({ createdAt: -1 }).limit(20).explain('executionStats');
  const exec = explain.executionStats;
  console.log(`  orders list explain: winningPlan=${explain.queryPlanner.winningPlan.inputStage?.stage || explain.queryPlanner.winningPlan.stage}, docsExamined=${exec.totalDocsExamined}, keysExamined=${exec.totalKeysExamined}, nReturned=${exec.nReturned}, ms=${exec.executionTimeMillis}`);
  results.explain = {
    winningPlan: explain.queryPlanner.winningPlan.inputStage?.stage || explain.queryPlanner.winningPlan.stage,
    indexName: explain.queryPlanner.winningPlan.inputStage?.indexName,
    totalDocsExamined: exec.totalDocsExamined,
    totalKeysExamined: exec.totalKeysExamined,
    nReturned: exec.nReturned,
    executionTimeMillis: exec.executionTimeMillis,
  };

  console.log('\n=== SUMMARY (median ms) ===');
  console.log(JSON.stringify(results, null, 2));

  await mongoose.disconnect();
  await mongod.stop();
  fs.rmSync(dbPath, { recursive: true, force: true });
  const ws = await Workspace.findById(wsId).lean().catch(() => null);
  void ws;
  process.exit(0);
}

main().catch((err) => {
  console.error('PERF RUN FAILED:', err);
  process.exit(1);
});
