// Date-range endDate is INCLUSIVE (end of day) — Phase 6 task 6.3
// regression test. The orders/products/finance list filters used to treat
// endDate as exclusive at midnight (`$lt: endDateT00:00`), so a range
// ending today excluded every row created today. That hid today's
// delivered orders from the Reconciliation page's unsettled list (its
// default range ends today), blocking the payout step of the critical
// journey. shipmentsService already had the inclusive behaviour.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { startTestDb, stopTestDb, clearDb, makeOwner, authHeaders } from './helpers.js';
import { seedCatalog, makeOrder, orderPayload } from './phase2-helpers.js';

let app;
beforeAll(async () => {
  app = await startTestDb();
});
afterAll(stopTestDb);
beforeEach(clearDb);

const today = new Date().toISOString().slice(0, 10);
const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

describe('date-range endDate is inclusive', () => {
  it('orders list with startDate=endDate=today includes an order created today', async () => {
    const owner = await makeOwner(app);
    const { variants } = await seedCatalog(app, owner, owner.workspace.id);
    const order = await makeOrder(app, owner, owner.workspace.id, {
      items: orderPayload(variants[0].id, 1),
    });

    const todayRes = await request(app)
      .get(`/api/v1/orders?startDate=${today}&endDate=${today}`)
      .set(authHeaders(owner.cookies, owner.workspace.id));
    expect(todayRes.status).toBe(200);
    expect(todayRes.body.data.map((o) => o.id)).toContain(order.id);

    const yesterdayRes = await request(app)
      .get(`/api/v1/orders?startDate=${yesterday}&endDate=${yesterday}`)
      .set(authHeaders(owner.cookies, owner.workspace.id));
    expect(yesterdayRes.status).toBe(200);
    expect(yesterdayRes.body.data.map((o) => o.id)).not.toContain(order.id);
  });

  it('expenses list with startDate=endDate=today includes an expense dated today', async () => {
    const owner = await makeOwner(app);
    const created = await request(app)
      .post('/api/v1/finance/expenses')
      .set(authHeaders(owner.cookies, owner.workspace.id))
      .send({ date: today, type: 'packaging', amountMinor: 5000, note: 'E2E date test' });
    expect(created.status).toBe(201);

    const todayRes = await request(app)
      .get(`/api/v1/finance/expenses?startDate=${today}&endDate=${today}`)
      .set(authHeaders(owner.cookies, owner.workspace.id));
    expect(todayRes.status).toBe(200);
    expect(todayRes.body.data.expenses).toHaveLength(1);

    const yesterdayRes = await request(app)
      .get(`/api/v1/finance/expenses?startDate=${yesterday}&endDate=${yesterday}`)
      .set(authHeaders(owner.cookies, owner.workspace.id));
    expect(yesterdayRes.status).toBe(200);
    expect(yesterdayRes.body.data.expenses).toHaveLength(0);
  });
});
