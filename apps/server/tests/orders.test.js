// Orders — creation, pricing, duplicates, editing, bulk, export, duplicates queue.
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

function orderBody(storeId, variantId, overrides = {}) {
  return {
    storeId,
    customer: { name: 'Fatima Zahra', phone: '0612345678', city: 'Casablanca', address: '12 Rue' },
    items: [{ variantId, quantity: 1 }],
    discountMinor: 0,
    shippingFeeMinor: 0,
    ...overrides,
  };
}

describe('orders: creation', () => {
  it('creates an order: sequential number, server-computed totals, stock reserved, customer auto-created', async () => {
    const owner = await makeOwner(app);
    const { store, variants } = await seedCatalog(app, owner, owner.workspace.id);
    const res = await request(app)
      .post('/api/v1/orders')
      .set(authHeaders(owner.cookies, owner.workspace.id))
      .send(orderBody(store.id, variants[0].id, { discountMinor: 1000, shippingFeeMinor: 500 }));
    expect(res.status).toBe(201);
    const order = res.body.data.order;
    expect(order.orderNumber).toBe('CMD-000001');
    expect(order.status).toBe('new');
    expect(order.paymentStatus).toBe('cod_pending');
    expect(order.shippingStatus).toBe('not_shipped');
    expect(order.subtotalMinor).toBe(24900);
    expect(order.totalMinor).toBe(24400);
    expect(order.codAmountMinor).toBe(24400);
    expect(order.expectedCodMinor).toBe(24400);
    expect(order.items[0].unitPriceMinor).toBe(24900);
    expect(order.items[0].lineTotalMinor).toBe(24900);
    expect(order.customerSnapshot.phone).toBe('+212612345678');
    expect(res.body.data.warnings).toEqual([]);
    // Stock reserved: 100 -> 99.
    const stock = await request(app)
      .get(`/api/v1/products/${order.items[0].productId}/variants/${variants[0].id}/stock`)
      .set(authHeaders(owner.cookies, owner.workspace.id));
    expect(stock.body.data.stockQuantity).toBe(99);
    expect(stock.body.data.movements[0].reason).toBe('order_created');
    // Customer auto-created.
    const customer = await request(app)
      .get(`/api/v1/customers/${order.customerId}`)
      .set(authHeaders(owner.cookies, owner.workspace.id));
    expect(customer.body.data.customer.metrics.totalOrders).toBe(1);
    // Second order gets the next number.
    const second = await request(app)
      .post('/api/v1/orders')
      .set(authHeaders(owner.cookies, owner.workspace.id))
      .send(
        orderBody(store.id, variants[0].id, {
          customer: { name: 'Other', phone: '0699887766', city: 'Rabat', address: '5 Ave' },
        }),
      );
    expect(second.body.data.order.orderNumber).toBe('CMD-000002');
  });

  it('rejects client-supplied prices with 422', async () => {
    const owner = await makeOwner(app);
    const { store, variants } = await seedCatalog(app, owner, owner.workspace.id);
    const withItemPrice = await request(app)
      .post('/api/v1/orders')
      .set(authHeaders(owner.cookies, owner.workspace.id))
      .send(
        orderBody(store.id, variants[0].id, {
          items: [{ variantId: variants[0].id, quantity: 1, unitPriceMinor: 1 }],
        }),
      );
    expect(withItemPrice.status).toBe(422);
    expect(withItemPrice.body.error.code).toBe('UNPROCESSABLE');
    const withTotal = await request(app)
      .post('/api/v1/orders')
      .set(authHeaders(owner.cookies, owner.workspace.id))
      .send(orderBody(store.id, variants[0].id, { codAmountMinor: 1 }));
    expect(withTotal.status).toBe(422);
  });

  it('insufficient stock → 409 INSUFFICIENT_STOCK and no order is created', async () => {
    const owner = await makeOwner(app);
    const { store, variants } = await seedCatalog(app, owner, owner.workspace.id);
    const res = await request(app)
      .post('/api/v1/orders')
      .set(authHeaders(owner.cookies, owner.workspace.id))
      .send(orderBody(store.id, variants[0].id, { items: [{ variantId: variants[0].id, quantity: 101 }] }));
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('INSUFFICIENT_STOCK');
    const list = await request(app).get('/api/v1/orders').set(authHeaders(owner.cookies, owner.workspace.id));
    expect(list.body.data).toHaveLength(0);
  });

  it('same externalOrderId → 409 DUPLICATE_ORDER', async () => {
    const owner = await makeOwner(app);
    const { store, variants } = await seedCatalog(app, owner, owner.workspace.id);
    await makeOrder(app, owner, owner.workspace.id, {
      storeId: store.id,
      items: [{ variantId: variants[0].id, quantity: 1 }],
      externalOrderId: 'YC-1',
    });
    const res = await request(app)
      .post('/api/v1/orders')
      .set(authHeaders(owner.cookies, owner.workspace.id))
      .send(orderBody(store.id, variants[0].id, { externalOrderId: 'YC-1' }));
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('DUPLICATE_ORDER');
  });

  it('same phone + items + total within 24h → created with a POSSIBLE_DUPLICATE warning', async () => {
    const owner = await makeOwner(app);
    const { store, variants } = await seedCatalog(app, owner, owner.workspace.id);
    const first = await makeOrder(app, owner, owner.workspace.id, {
      storeId: store.id,
      items: [{ variantId: variants[0].id, quantity: 1 }],
    });
    const res = await request(app)
      .post('/api/v1/orders')
      .set(authHeaders(owner.cookies, owner.workspace.id))
      .send(orderBody(store.id, variants[0].id));
    expect(res.status).toBe(201);
    expect(res.body.data.warnings[0].code).toBe('POSSIBLE_DUPLICATE');
    expect(res.body.data.warnings[0].orderId).toBe(first.id);
    expect(res.body.data.order.duplicateOfOrderId).toBe(first.id);
    const queue = await request(app)
      .get('/api/v1/orders/duplicates')
      .set(authHeaders(owner.cookies, owner.workspace.id));
    expect(queue.body.data.map((o) => o.id)).toContain(res.body.data.order.id);
  });

  it('list filters by status/city/search; get returns the order with its events', async () => {
    const owner = await makeOwner(app);
    const { store, variants } = await seedCatalog(app, owner, owner.workspace.id);
    const order = await makeOrder(app, owner, owner.workspace.id, {
      storeId: store.id,
      items: [{ variantId: variants[0].id, quantity: 1 }],
    });
    const byCity = await request(app)
      .get('/api/v1/orders?city=Casablanca')
      .set(authHeaders(owner.cookies, owner.workspace.id));
    expect(byCity.body.data).toHaveLength(1);
    const bySearch = await request(app)
      .get(`/api/v1/orders?search=${order.orderNumber}`)
      .set(authHeaders(owner.cookies, owner.workspace.id));
    expect(bySearch.body.data).toHaveLength(1);
    const byPhone = await request(app)
      .get('/api/v1/orders?search=0612345678')
      .set(authHeaders(owner.cookies, owner.workspace.id));
    expect(byPhone.body.data).toHaveLength(1);
    const get = await request(app)
      .get(`/api/v1/orders/${order.id}`)
      .set(authHeaders(owner.cookies, owner.workspace.id));
    expect(get.body.data.order.id).toBe(order.id);
    expect(get.body.data.events).toHaveLength(1);
    expect(get.body.data.events[0].type).toBe('created');
  });
});

describe('orders: editing, notes, bulk, export, duplicates', () => {
  it('PATCH works while new, is rejected after shipping (409)', async () => {
    const owner = await makeOwner(app);
    const { store, variants } = await seedCatalog(app, owner, owner.workspace.id);
    const order = await makeOrder(app, owner, owner.workspace.id, {
      storeId: store.id,
      items: [{ variantId: variants[0].id, quantity: 1 }],
    });
    const ok = await request(app)
      .patch(`/api/v1/orders/${order.id}`)
      .set(authHeaders(owner.cookies, owner.workspace.id))
      .send({ address: '99 New Street', notes: 'Gate code 1234' });
    expect(ok.status).toBe(200);
    expect(ok.body.data.order.address).toBe('99 New Street');
    for (const to of ['pending_confirmation', 'confirmed', 'ready_to_ship', 'shipped']) {
      await transitionOrder(app, owner, owner.workspace.id, order.id, to, `go ${to}`);
    }
    const late = await request(app)
      .patch(`/api/v1/orders/${order.id}`)
      .set(authHeaders(owner.cookies, owner.workspace.id))
      .send({ address: 'Too late' });
    expect(late.status).toBe(409);
    expect(late.body.error.code).toBe('INVALID_TRANSITION');
  });

  it('PATCH items re-reserves stock and recomputes totals', async () => {
    const owner = await makeOwner(app);
    const { store, product, variants } = await seedCatalog(app, owner, owner.workspace.id);
    const order = await makeOrder(app, owner, owner.workspace.id, {
      storeId: store.id,
      items: [{ variantId: variants[0].id, quantity: 1 }],
    });
    const res = await request(app)
      .patch(`/api/v1/orders/${order.id}`)
      .set(authHeaders(owner.cookies, owner.workspace.id))
      .send({ items: [{ variantId: variants[1].id, quantity: 2 }] });
    expect(res.status).toBe(200);
    expect(res.body.data.order.totalMinor).toBe(49800);
    expect(res.body.data.order.items[0].variantId).toBe(variants[1].id);
    const stockA = await request(app)
      .get(`/api/v1/products/${product.id}/variants/${variants[0].id}/stock`)
      .set(authHeaders(owner.cookies, owner.workspace.id));
    expect(stockA.body.data.stockQuantity).toBe(100); // released
    const stockB = await request(app)
      .get(`/api/v1/products/${product.id}/variants/${variants[1].id}/stock`)
      .set(authHeaders(owner.cookies, owner.workspace.id));
    expect(stockB.body.data.stockQuantity).toBe(48); // 50 - 2
  });

  it('notes endpoint writes an OrderEvent; events list is paginated history', async () => {
    const owner = await makeOwner(app);
    const { store, variants } = await seedCatalog(app, owner, owner.workspace.id);
    const order = await makeOrder(app, owner, owner.workspace.id, {
      storeId: store.id,
      items: [{ variantId: variants[0].id, quantity: 1 }],
    });
    const noted = await request(app)
      .post(`/api/v1/orders/${order.id}/notes`)
      .set(authHeaders(owner.cookies, owner.workspace.id))
      .send({ text: 'Customer asked for morning delivery' });
    expect(noted.status).toBe(201);
    expect(noted.body.data.note.type).toBe('note_added');
    const events = await request(app)
      .get(`/api/v1/orders/${order.id}/events`)
      .set(authHeaders(owner.cookies, owner.workspace.id));
    expect(events.body.data.map((e) => e.type)).toContain('note_added');
    expect(events.body.meta.total).toBe(2);
  });

  it('bulk confirm/cancel/add_tag/assign_carrier/export report per-order results', async () => {
    const owner = await makeOwner(app);
    const { store, variants } = await seedCatalog(app, owner, owner.workspace.id);
    const o1 = await makeOrder(app, owner, owner.workspace.id, {
      storeId: store.id,
      items: [{ variantId: variants[0].id, quantity: 1 }],
      customer: { name: 'A', phone: '0611111111', city: 'Agadir', address: '1 Rue' },
    });
    const o2 = await makeOrder(app, owner, owner.workspace.id, {
      storeId: store.id,
      items: [{ variantId: variants[0].id, quantity: 1 }],
      customer: { name: 'B', phone: '0622222222', city: 'Agadir', address: '2 Rue' },
    });
    const bulk = await request(app)
      .post('/api/v1/orders/bulk')
      .set(authHeaders(owner.cookies, owner.workspace.id))
      .send({ action: 'confirm', orderIds: [o1.id, o2.id, '000000000000000000000000'] });
    expect(bulk.status).toBe(200);
    expect(bulk.body.data.summary).toEqual({ succeeded: 2, failed: 1 });
    expect(bulk.body.data.results.find((r) => r.orderId === '000000000000000000000000').success).toBe(false);
    const tagged = await request(app)
      .post('/api/v1/orders/bulk')
      .set(authHeaders(owner.cookies, owner.workspace.id))
      .send({ action: 'add_tag', orderIds: [o1.id], params: { tag: 'priority' } });
    expect(tagged.body.data.summary.succeeded).toBe(1);
    const check = await request(app)
      .get(`/api/v1/orders/${o1.id}`)
      .set(authHeaders(owner.cookies, owner.workspace.id));
    expect(check.body.data.order.tags).toContain('priority');
    expect(check.body.data.order.status).toBe('confirmed');
    const exported = await request(app)
      .post('/api/v1/orders/bulk')
      .set(authHeaders(owner.cookies, owner.workspace.id))
      .send({ action: 'export', orderIds: [o1.id, o2.id] });
    expect(exported.body.data.csv).toContain('orderNumber');
    expect(exported.body.data.csv).toContain(o1.orderNumber);
    const assigned = await request(app)
      .post('/api/v1/orders/bulk')
      .set(authHeaders(owner.cookies, owner.workspace.id))
      .send({
        action: 'assign_carrier',
        orderIds: [o1.id],
        params: { carrierId: '000000000000000000000001' },
      });
    expect(assigned.body.data.summary.succeeded).toBe(1);
    const operator = await inviteAndJoin(app, owner, owner.workspace.id, {
      email: 'op@example.ma',
      role: 'operator',
    });
    const denied = await request(app)
      .post('/api/v1/orders/bulk')
      .set(authHeaders(operator.cookies, owner.workspace.id))
      .send({ action: 'confirm', orderIds: [o1.id] });
    expect(denied.status).toBe(403);
  });

  it('export streams CSV honouring filters; operator is denied', async () => {
    const owner = await makeOwner(app);
    const operator = await inviteAndJoin(app, owner, owner.workspace.id, {
      email: 'op@example.ma',
      role: 'operator',
    });
    const { store, variants } = await seedCatalog(app, owner, owner.workspace.id);
    await makeOrder(app, owner, owner.workspace.id, {
      storeId: store.id,
      items: [{ variantId: variants[0].id, quantity: 1 }],
    });
    const res = await request(app)
      .get('/api/v1/orders/export?city=Casablanca')
      .set(authHeaders(owner.cookies, owner.workspace.id));
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.text).toContain('orderNumber,createdAt,status');
    expect(res.text).toContain('CMD-000001');
    expect(res.text).toContain('249.00'); // formatted MAD total
    const empty = await request(app)
      .get('/api/v1/orders/export?city=Rabat')
      .set(authHeaders(owner.cookies, owner.workspace.id));
    expect(empty.text.trim().split('\n')).toHaveLength(1); // header only
    const denied = await request(app)
      .get('/api/v1/orders/export')
      .set(authHeaders(operator.cookies, owner.workspace.id));
    expect(denied.status).toBe(403);
  });

  it('duplicate resolution: not_duplicate clears the queue; duplicate_cancel cancels the order', async () => {
    const owner = await makeOwner(app);
    const { store, variants } = await seedCatalog(app, owner, owner.workspace.id);
    const first = await makeOrder(app, owner, owner.workspace.id, {
      storeId: store.id,
      items: [{ variantId: variants[0].id, quantity: 1 }],
    });
    const second = await request(app)
      .post('/api/v1/orders')
      .set(authHeaders(owner.cookies, owner.workspace.id))
      .send(orderBody(store.id, variants[0].id));
    expect(second.status).toBe(201);
    const third = await request(app)
      .post('/api/v1/orders')
      .set(authHeaders(owner.cookies, owner.workspace.id))
      .send(orderBody(store.id, variants[0].id));
    const notDup = await request(app)
      .post(`/api/v1/orders/${second.body.data.order.id}/duplicates/resolve`)
      .set(authHeaders(owner.cookies, owner.workspace.id))
      .send({ resolution: 'not_duplicate' });
    expect(notDup.status).toBe(200);
    expect(notDup.body.data.order.duplicateResolution).toBe('not_duplicate');
    const cancelled = await request(app)
      .post(`/api/v1/orders/${third.body.data.order.id}/duplicates/resolve`)
      .set(authHeaders(owner.cookies, owner.workspace.id))
      .send({ resolution: 'duplicate_cancel' });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.data.order.status).toBe('cancelled');
    expect(cancelled.body.data.order.duplicateResolution).toBe('duplicate_cancel');
    const queue = await request(app)
      .get('/api/v1/orders/duplicates')
      .set(authHeaders(owner.cookies, owner.workspace.id));
    expect(queue.body.data).toHaveLength(0);
    expect(first.id).toBeTruthy();
  });

  it('costs are hidden from Operator/Viewer on orders', async () => {
    const owner = await makeOwner(app);
    const viewer = await inviteAndJoin(app, owner, owner.workspace.id, {
      email: 'view@example.ma',
      role: 'viewer',
    });
    const { store, variants } = await seedCatalog(app, owner, owner.workspace.id);
    const order = await makeOrder(app, owner, owner.workspace.id, {
      storeId: store.id,
      items: [{ variantId: variants[0].id, quantity: 1 }],
    });
    const asViewer = await request(app)
      .get(`/api/v1/orders/${order.id}`)
      .set(authHeaders(viewer.cookies, owner.workspace.id));
    expect(asViewer.body.data.order.productCostMinor).toBeUndefined();
    expect(asViewer.body.data.order.items[0].unitCostMinor).toBeUndefined();
    expect(asViewer.body.data.order.totalMinor).toBe(24900);
    const asOwner = await request(app)
      .get(`/api/v1/orders/${order.id}`)
      .set(authHeaders(owner.cookies, owner.workspace.id));
    expect(asOwner.body.data.order.productCostMinor).toBe(9000);
  });

  it('isolation: workspace B cannot read, update, or transition workspace A orders (404, never data)', async () => {
    const a = await makeOwner(app);
    const b = await makeOwner(app);
    const { store, variants } = await seedCatalog(app, a, a.workspace.id);
    const order = await makeOrder(app, a, a.workspace.id, {
      storeId: store.id,
      items: [{ variantId: variants[0].id, quantity: 1 }],
    });
    const get = await request(app)
      .get(`/api/v1/orders/${order.id}`)
      .set(authHeaders(b.cookies, b.workspace.id));
    expect(get.status).toBe(404);
    const patch = await request(app)
      .patch(`/api/v1/orders/${order.id}`)
      .set(authHeaders(b.cookies, b.workspace.id))
      .send({ notes: 'Hijacked' });
    expect(patch.status).toBe(404);
    const transition = await request(app)
      .post(`/api/v1/orders/${order.id}/transition`)
      .set(authHeaders(b.cookies, b.workspace.id))
      .send({ to: 'cancelled', note: 'Hijacked' });
    expect(transition.status).toBe(404);
    const check = await request(app)
      .get(`/api/v1/orders/${order.id}`)
      .set(authHeaders(a.cookies, a.workspace.id));
    expect(check.body.data.order.status).toBe('new');
  });
});
