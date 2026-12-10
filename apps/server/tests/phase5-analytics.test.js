// Phase 5 advanced analytics tests — cohorts / cities / products /
// carriers aggregates and the read-only natural-language endpoint.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { startTestDb, stopTestDb, clearDb, makeOwner, authHeaders } from './helpers.js';
import { seedCatalog } from './phase2-helpers.js';
import { makeDeliveredOrder, nextPhone } from './finance-helpers.js';

let app;
beforeAll(async () => {
  app = await startTestDb();
});
afterAll(stopTestDb);
beforeEach(clearDb);

async function fixture() {
  const owner = await makeOwner(app);
  const ws = owner.workspace.id;
  const { store, variants } = await seedCatalog(app, owner, ws);
  const o1 = await makeDeliveredOrder(app, owner, ws, { store, variants, city: 'Casablanca' });
  const o2 = await makeDeliveredOrder(app, owner, ws, { store, variants, city: 'Rabat' });
  const o3 = await makeDeliveredOrder(app, owner, ws, { store, variants, city: 'Casablanca' });
  // Return o3 via the Phase 3 finance endpoint (kept working).
  const ret = await request(app)
    .post(`/api/v1/finance/returns/${o3._id}`)
    .set(authHeaders(owner.cookies, ws))
    .send({});
  expect(ret.status).toBe(200);
  return { owner, ws, o1, o2, o3 };
}

function analyticsBase(actor, wsId) {
  return {
    get: (p) => request(app).get(`/api/v1/analytics${p}`).set(authHeaders(actor.cookies, wsId)),
    post: (p, body = {}) =>
      request(app).post(`/api/v1/analytics${p}`).set(authHeaders(actor.cookies, wsId)).send(body),
  };
}

describe('advanced analytics aggregates', () => {
  it('cohorts group by first-order month with real counts', async () => {
    const { owner, ws } = await fixture();
    const res = await analyticsBase(owner, ws).get('/cohorts');
    expect(res.status).toBe(200);
    expect(res.body.data.cohorts).toHaveLength(1);
    const cohort = res.body.data.cohorts[0];
    expect(cohort.cohortMonth).toBe(new Date().toISOString().slice(0, 7));
    expect(cohort.customers).toBe(3);
    expect(cohort.orders).toBe(3);
    expect(cohort.deliveredOrders).toBe(2);
    expect(cohort.returnedOrders).toBe(1);
    expect(cohort.deliveredRevenueMinor).toBe(49800);
    void nextPhone;
  });

  it('cities split delivered revenue per city', async () => {
    const { owner, ws } = await fixture();
    const res = await analyticsBase(owner, ws).get('/cities');
    expect(res.status).toBe(200);
    const byCity = new Map(res.body.data.cities.map((c) => [c.city, c]));
    expect(byCity.get('Casablanca').orders).toBe(2);
    expect(byCity.get('Casablanca').deliveredOrders).toBe(1);
    expect(byCity.get('Casablanca').deliveredRevenueMinor).toBe(24900);
    expect(byCity.get('Rabat').deliveredRevenueMinor).toBe(24900);
    expect(byCity.get('Casablanca').returnRate).toBe(0.5);
  });

  it('products aggregate per line item', async () => {
    const { owner, ws } = await fixture();
    const res = await analyticsBase(owner, ws).get('/products');
    expect(res.status).toBe(200);
    expect(res.body.data.products).toHaveLength(1);
    const product = res.body.data.products[0];
    expect(product.name).toContain('Ruffle Abaya');
    expect(product.orders).toBe(3);
    expect(product.deliveredOrders).toBe(2);
    expect(product.deliveredRevenueMinor).toBe(49800);
    expect(product.quantity).toBe(3);
  });

  it('carriers report the unassigned bucket when no carrier is set', async () => {
    const { owner, ws } = await fixture();
    const res = await analyticsBase(owner, ws).get('/carriers');
    expect(res.status).toBe(200);
    expect(res.body.data.carriers).toHaveLength(1);
    const row = res.body.data.carriers[0];
    expect(row.carrierId).toBeNull();
    expect(row.orders).toBe(3);
    expect(row.deliveredOrders).toBe(2);
    expect(row.deliveredRevenueMinor).toBe(49800);
    expect(row.settledMinor).toBe(0);
    expect(row.outstandingMinor).toBe(49800);
  });
});

describe('natural-language analytics (read-only)', () => {
  it('answers delivered revenue, profit, return rate, top products/cities/carriers, order counts', async () => {
    const { owner, ws } = await fixture();
    const api = analyticsBase(owner, ws);
    const revenue = await api.post('/natural-language', {
      query: 'What is the delivered revenue this month?',
    });
    expect(revenue.status).toBe(200);
    expect(revenue.body.data.understood.intent).toBe('delivered_revenue');
    expect(revenue.body.data.data.deliveredRevenueMinor).toBe(49800);
    expect(revenue.body.data.answer).toContain('498.00 MAD');
    const profit = await api.post('/natural-language', { query: 'What is the profit last 30 days?' });
    expect(profit.status).toBe(200);
    expect(profit.body.data.understood.intent).toBe('profit');
    expect(profit.body.data.data.netProfitMinor).toBeGreaterThan(0);
    const rate = await api.post('/natural-language', { query: 'What is the return rate this month?' });
    expect(rate.status).toBe(200);
    expect(rate.body.data.understood.intent).toBe('return_rate');
    expect(rate.body.data.data.returnRate).toBeCloseTo(1 / 3, 4);
    const topProducts = await api.post('/natural-language', { query: 'Show me the top products this month' });
    expect(topProducts.status).toBe(200);
    expect(topProducts.body.data.understood.intent).toBe('top_products');
    expect(topProducts.body.data.data.products[0].name).toContain('Ruffle Abaya');
    const topCities = await api.post('/natural-language', { query: 'What are the top cities this month?' });
    expect(topCities.status).toBe(200);
    expect(topCities.body.data.understood.intent).toBe('top_cities');
    const counts = await api.post('/natural-language', { query: 'How many delivered orders this month?' });
    expect(counts.status).toBe(200);
    expect(counts.body.data.understood.intent).toBe('orders_by_status');
    expect(counts.body.data.data.total).toBe(2);
    const cityCounts = await api.post('/natural-language', {
      query: 'How many orders in Casablanca this month?',
    });
    expect(cityCounts.status).toBe(200);
    expect(cityCounts.body.data.data.total).toBe(2);
    expect(cityCounts.body.data.understood.city).toBe('Casablanca');
  });

  it('rejects unknown queries and write/action requests with 422 and writes nothing', async () => {
    const { owner, ws } = await fixture();
    const api = analyticsBase(owner, ws);
    const unknown = await api.post('/natural-language', { query: 'What is the weather in Agadir?' });
    expect(unknown.status).toBe(422);
    const write = await api.post('/natural-language', { query: 'Cancel the order CMD-000001' });
    expect(write.status).toBe(422);
    const send = await api.post('/natural-language', { query: 'Send a message to the customer' });
    expect(send.status).toBe(422);
    // Nothing was written by any of the rejected queries.
    const cohorts = await api.get('/cohorts');
    expect(cohorts.body.data.cohorts[0].orders).toBe(3);
  });
});
