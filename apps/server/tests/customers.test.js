// Customers — DATABASE_SCHEMA.md §7. Phone is the dedup key; metrics are
// computed from Orders, never hand-entered.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { startTestDb, stopTestDb, clearDb, makeOwner, authHeaders, inviteAndJoin } from './helpers.js';
import { seedCatalog, makeOrder, transitionOrder } from './phase2-helpers.js';

let app;
beforeAll(async () => {
  app = await startTestDb();
});
afterAll(stopTestDb);
beforeEach(clearDb);

function createCustomer(app, owner, workspaceId, overrides = {}) {
  return request(app)
    .post('/api/v1/customers')
    .set(authHeaders(owner.cookies, workspaceId))
    .send({
      name: 'Fatima Zahra',
      phone: '0612345678',
      city: 'Casablanca',
      address: '12 Rue Moussa Bnou Noussair',
      ...overrides,
    });
}

describe('customers', () => {
  it('creates a customer with a normalised phone; duplicate phone → 409', async () => {
    const owner = await makeOwner(app);
    const res = await createCustomer(app, owner, owner.workspace.id);
    expect(res.status).toBe(201);
    expect(res.body.data.customer.phone).toBe('+212612345678');
    expect(res.body.data.customer.firstName).toBe('Fatima');
    expect(res.body.data.customer.lastName).toBe('Zahra');
    const dup = await createCustomer(app, owner, owner.workspace.id, { phone: '+212 612-34-56-78' });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('CONFLICT');
  });

  it('invalid phone → 422', async () => {
    const owner = await makeOwner(app);
    const res = await createCustomer(app, owner, owner.workspace.id, { phone: '12345' });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('UNPROCESSABLE');
  });

  it('list supports search by name/phone and tag filter', async () => {
    const owner = await makeOwner(app);
    await createCustomer(app, owner, owner.workspace.id, { tags: ['vip'] });
    await createCustomer(app, owner, owner.workspace.id, {
      name: 'Youssef Ali',
      phone: '0699887766',
      city: 'Rabat',
    });
    const byName = await request(app)
      .get('/api/v1/customers?search=youssef')
      .set(authHeaders(owner.cookies, owner.workspace.id));
    expect(byName.body.data).toHaveLength(1);
    expect(byName.body.data[0].firstName).toBe('Youssef');
    const byTag = await request(app)
      .get('/api/v1/customers?tag=vip')
      .set(authHeaders(owner.cookies, owner.workspace.id));
    expect(byTag.body.data).toHaveLength(1);
  });

  it('metrics are recomputed from orders: delivered revenue, return rate, first/last order', async () => {
    const owner = await makeOwner(app);
    const { store, variants } = await seedCatalog(app, owner, owner.workspace.id);
    const customer = { name: 'Fatima Zahra', phone: '0612345678', city: 'Casablanca', address: '12 Rue' };
    const o1 = await makeOrder(app, owner, owner.workspace.id, {
      storeId: store.id,
      items: [{ variantId: variants[0].id, quantity: 1 }],
      customer,
    });
    await makeOrder(app, owner, owner.workspace.id, {
      storeId: store.id,
      items: [{ variantId: variants[0].id, quantity: 1 }],
      customer,
    });
    for (const to of [
      'pending_confirmation',
      'confirmed',
      'ready_to_ship',
      'shipped',
      'in_transit',
      'delivered',
    ]) {
      await transitionOrder(app, owner, owner.workspace.id, o1.id, to, `go ${to}`);
    }
    const res = await request(app)
      .get(`/api/v1/customers/${o1.customerId}`)
      .set(authHeaders(owner.cookies, owner.workspace.id));
    expect(res.status).toBe(200);
    const m = res.body.data.customer.metrics;
    expect(m.totalOrders).toBe(2);
    expect(m.deliveredOrders).toBe(1);
    expect(m.totalDeliveredRevenueMinor).toBe(24900);
    expect(m.totalSpentMinor).toBe(49800);
    expect(m.returnRate).toBe(0);
    expect(m.firstOrderAt).toBeTruthy();
    expect(m.lastOrderAt).toBeTruthy();
    const history = await request(app)
      .get(`/api/v1/customers/${o1.customerId}/orders`)
      .set(authHeaders(owner.cookies, owner.workspace.id));
    expect(history.body.data).toHaveLength(2);
  });

  it('notes are append-only; tags add/remove', async () => {
    const owner = await makeOwner(app);
    const created = await createCustomer(app, owner, owner.workspace.id);
    const id = created.body.data.customer.id;
    const noted = await request(app)
      .post(`/api/v1/customers/${id}/notes`)
      .set(authHeaders(owner.cookies, owner.workspace.id))
      .send({ text: 'Prefers morning calls' });
    expect(noted.status).toBe(201);
    expect(noted.body.data.customer.notes).toContain('Prefers morning calls');
    const tagged = await request(app)
      .post(`/api/v1/customers/${id}/tags`)
      .set(authHeaders(owner.cookies, owner.workspace.id))
      .send({ tag: 'vip' });
    expect(tagged.body.data.customer.tags).toContain('vip');
    const untagged = await request(app)
      .delete(`/api/v1/customers/${id}/tags/vip`)
      .set(authHeaders(owner.cookies, owner.workspace.id));
    expect(untagged.body.data.customer.tags).not.toContain('vip');
  });

  it('anonymise (Owner) scrubs the customer and order snapshots; operator cannot', async () => {
    const owner = await makeOwner(app);
    const operator = await inviteAndJoin(app, owner, owner.workspace.id, {
      email: 'op@example.ma',
      role: 'operator',
    });
    const { store, variants } = await seedCatalog(app, owner, owner.workspace.id);
    const order = await makeOrder(app, owner, owner.workspace.id, {
      storeId: store.id,
      items: [{ variantId: variants[0].id, quantity: 1 }],
    });
    const denied = await request(app)
      .delete(`/api/v1/customers/${order.customerId}`)
      .set(authHeaders(operator.cookies, owner.workspace.id));
    expect(denied.status).toBe(403);
    const res = await request(app)
      .delete(`/api/v1/customers/${order.customerId}`)
      .set(authHeaders(owner.cookies, owner.workspace.id));
    expect(res.status).toBe(200);
    expect(res.body.data.anonymised).toBe(true);
    const customer = await request(app)
      .get(`/api/v1/customers/${order.customerId}`)
      .set(authHeaders(owner.cookies, owner.workspace.id));
    expect(customer.body.data.customer.firstName).toBe('Anonymised');
    expect(customer.body.data.customer.phone).not.toBe('+212612345678');
    // The order (a financial record) is retained with an anonymised snapshot.
    const kept = await request(app)
      .get(`/api/v1/orders/${order.id}`)
      .set(authHeaders(owner.cookies, owner.workspace.id));
    expect(kept.status).toBe(200);
    expect(kept.body.data.order.customerSnapshot.firstName).toBe('Anonymised');
    expect(kept.body.data.order.totalMinor).toBe(24900);
  });

  it('isolation: workspace B cannot read workspace A customers (404, never data)', async () => {
    const a = await makeOwner(app);
    const b = await makeOwner(app);
    const created = await createCustomer(app, a, a.workspace.id);
    const id = created.body.data.customer.id;
    const get = await request(app).get(`/api/v1/customers/${id}`).set(authHeaders(b.cookies, b.workspace.id));
    expect(get.status).toBe(404);
    const list = await request(app).get('/api/v1/customers').set(authHeaders(b.cookies, b.workspace.id));
    expect(list.body.data).toHaveLength(0);
  });
});
