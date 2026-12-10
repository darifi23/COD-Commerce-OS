// Products, variants & inventory — DATABASE_SCHEMA.md §5–6.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { startTestDb, stopTestDb, clearDb, makeOwner, authHeaders, inviteAndJoin } from './helpers.js';
import { seedCatalog, makeProduct, makeOrder, transitionOrder } from './phase2-helpers.js';

let app;
beforeAll(async () => {
  app = await startTestDb();
});
afterAll(stopTestDb);
beforeEach(clearDb);

describe('products', () => {
  it('creates a product with variants; costs visible to owner', async () => {
    const owner = await makeOwner(app);
    const product = await makeProduct(app, owner, owner.workspace.id);
    expect(product.name).toBe('Ruffle Abaya');
    expect(product.slug).toBeTruthy();
    expect(product.variants).toHaveLength(2);
    expect(product.variants[0].sellingPriceMinor).toBe(24900);
    expect(product.variants[0].costPriceMinor).toBe(9000);
    expect(product.variants[0].stockQuantity).toBe(100);
  });

  it('operator cannot create products (403); viewer cannot see costs', async () => {
    const owner = await makeOwner(app);
    const operator = await inviteAndJoin(app, owner, owner.workspace.id, {
      email: 'op@example.ma',
      role: 'operator',
    });
    const viewer = await inviteAndJoin(app, owner, owner.workspace.id, {
      email: 'view@example.ma',
      role: 'viewer',
    });
    const denied = await request(app)
      .post('/api/v1/products')
      .set(authHeaders(operator.cookies, owner.workspace.id))
      .send({ name: 'Nope', variants: [] });
    expect(denied.status).toBe(403);

    const product = await makeProduct(app, owner, owner.workspace.id);
    const asViewer = await request(app)
      .get(`/api/v1/products/${product.id}`)
      .set(authHeaders(viewer.cookies, owner.workspace.id));
    expect(asViewer.status).toBe(200);
    expect(asViewer.body.data.product.variants[0].costPriceMinor).toBeUndefined();
    expect(asViewer.body.data.product.variants[0].sellingPriceMinor).toBe(24900);
    const asOperator = await request(app)
      .get(`/api/v1/products/${product.id}`)
      .set(authHeaders(operator.cookies, owner.workspace.id));
    expect(asOperator.body.data.product.variants[0].costPriceMinor).toBeUndefined();
  });

  it('duplicate SKU in one workspace → 409; same SKU in another workspace is fine', async () => {
    const a = await makeOwner(app);
    const b = await makeOwner(app);
    const productA = await makeProduct(app, a, a.workspace.id);
    const dup = await request(app)
      .post(`/api/v1/products/${productA.id}/variants`)
      .set(authHeaders(a.cookies, a.workspace.id))
      .send({
        sku: productA.variants[0].sku.toLowerCase(),
        sellingPriceMinor: 100,
        costPriceMinor: 50,
        stockQuantity: 1,
      });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('CONFLICT');
    const other = await makeProduct(app, b, b.workspace.id);
    expect(other.variants).toHaveLength(2);
  });

  it('PATCH variant price never rewrites past orders; stock correction writes a StockMovement', async () => {
    const owner = await makeOwner(app);
    const { store, variants } = await seedCatalog(app, owner, owner.workspace.id);
    const order = await makeOrder(app, owner, owner.workspace.id, {
      storeId: store.id,
      items: [{ variantId: variants[0].id, quantity: 1 }],
    });
    expect(order.items[0].unitPriceMinor).toBe(24900);
    const patched = await request(app)
      .patch(`/api/v1/products/${order.items[0].productId}/variants/${variants[0].id}`)
      .set(authHeaders(owner.cookies, owner.workspace.id))
      .send({ sellingPriceMinor: 29900, stockQuantity: 120 });
    expect(patched.status).toBe(200);
    expect(patched.body.data.variant.sellingPriceMinor).toBe(29900);
    expect(patched.body.data.variant.stockQuantity).toBe(120);
    const stock = await request(app)
      .get(`/api/v1/products/${order.items[0].productId}/variants/${variants[0].id}/stock`)
      .set(authHeaders(owner.cookies, owner.workspace.id));
    expect(stock.status).toBe(200);
    // 100 - 1 (order reservation) + 21 (correction to 120) = 120
    expect(stock.body.data.stockQuantity).toBe(120);
    const correction = stock.body.data.movements.find((m) => m.reason === 'correction');
    expect(correction).toBeTruthy();
    expect(correction.delta).toBe(21);
    const again = await request(app)
      .get(`/api/v1/orders/${order.id}`)
      .set(authHeaders(owner.cookies, owner.workspace.id));
    expect(again.body.data.order.items[0].unitPriceMinor).toBe(24900);
  });

  it('stock endpoint: restock increases stock with a movement; sale type is rejected', async () => {
    const owner = await makeOwner(app);
    const { product, variants } = await seedCatalog(app, owner, owner.workspace.id);
    const res = await request(app)
      .post(`/api/v1/products/${product.id}/variants/${variants[0].id}/stock`)
      .set(authHeaders(owner.cookies, owner.workspace.id))
      .send({ type: 'restock', qtyDelta: 5, reason: 'Supplier delivery' });
    expect(res.status).toBe(201);
    expect(res.body.data.stockQuantity).toBe(105);
    expect(res.body.data.movement.reason).toBe('restock');
    const bad = await request(app)
      .post(`/api/v1/products/${product.id}/variants/${variants[0].id}/stock`)
      .set(authHeaders(owner.cookies, owner.workspace.id))
      .send({ type: 'sale', qtyDelta: -1, reason: 'nope' });
    expect(bad.status).toBe(400);
  });

  it('low-stock list uses the per-variant threshold, else the workspace default', async () => {
    const owner = await makeOwner(app);
    const { product, variants } = await seedCatalog(app, owner, owner.workspace.id);
    // Variant 2 has 50 stock; set its threshold to 60 so it shows up.
    await request(app)
      .patch(`/api/v1/products/${product.id}/variants/${variants[1].id}`)
      .set(authHeaders(owner.cookies, owner.workspace.id))
      .send({ lowStockThreshold: 60 });
    const res = await request(app)
      .get('/api/v1/products/low-stock')
      .set(authHeaders(owner.cookies, owner.workspace.id));
    expect(res.status).toBe(200);
    expect(res.body.data.map((v) => v.sku)).toContain(variants[1].sku);
    expect(res.body.data.map((v) => v.sku)).not.toContain(variants[0].sku);
  });

  it('performance is delivered-basis: revenue only counts delivered orders', async () => {
    const owner = await makeOwner(app);
    const { store, product, variants } = await seedCatalog(app, owner, owner.workspace.id);
    const o1 = await makeOrder(app, owner, owner.workspace.id, {
      storeId: store.id,
      items: [{ variantId: variants[0].id, quantity: 2 }],
      customer: { name: 'A', phone: '0611111111', city: 'Agadir', address: '1 Rue' },
    });
    await makeOrder(app, owner, owner.workspace.id, {
      storeId: store.id,
      items: [{ variantId: variants[0].id, quantity: 1 }],
      customer: { name: 'B', phone: '0622222222', city: 'Agadir', address: '2 Rue' },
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
      .get(`/api/v1/products/${product.id}/performance`)
      .set(authHeaders(owner.cookies, owner.workspace.id));
    expect(res.status).toBe(200);
    const p = res.body.data.performance;
    expect(p.deliveredOrders).toBe(1);
    expect(p.deliveredRevenueMinor).toBe(49800);
    expect(p.deliveredCostMinor).toBe(18000);
    expect(p.grossProfitMinor).toBe(31800);
    expect(p.createdOrders).toBe(2);
  });

  it('deleting a product with orders → 409; without orders → soft-deleted', async () => {
    const owner = await makeOwner(app);
    const { store, product, variants } = await seedCatalog(app, owner, owner.workspace.id);
    await makeOrder(app, owner, owner.workspace.id, {
      storeId: store.id,
      items: [{ variantId: variants[0].id, quantity: 1 }],
    });
    const blocked = await request(app)
      .delete(`/api/v1/products/${product.id}`)
      .set(authHeaders(owner.cookies, owner.workspace.id));
    expect(blocked.status).toBe(409);
    const clean = await makeProduct(app, owner, owner.workspace.id, {
      name: 'Clean Product',
      variants: [{ sku: 'CLEAN-1', sellingPriceMinor: 10000, costPriceMinor: 4000, stockQuantity: 5 }],
    });
    const ok = await request(app)
      .delete(`/api/v1/products/${clean.id}`)
      .set(authHeaders(owner.cookies, owner.workspace.id));
    expect(ok.status).toBe(200);
    const list = await request(app)
      .get('/api/v1/products')
      .set(authHeaders(owner.cookies, owner.workspace.id));
    expect(list.body.data.find((p) => p.id === clean.id)).toBeUndefined();
  });

  it('isolation: workspace B cannot read or update workspace A products (404, never data)', async () => {
    const a = await makeOwner(app);
    const b = await makeOwner(app);
    const product = await makeProduct(app, a, a.workspace.id);
    const get = await request(app)
      .get(`/api/v1/products/${product.id}`)
      .set(authHeaders(b.cookies, b.workspace.id));
    expect(get.status).toBe(404);
    const patch = await request(app)
      .patch(`/api/v1/products/${product.id}`)
      .set(authHeaders(b.cookies, b.workspace.id))
      .send({ name: 'Hijacked' });
    expect(patch.status).toBe(404);
    const check = await request(app)
      .get(`/api/v1/products/${product.id}`)
      .set(authHeaders(a.cookies, a.workspace.id));
    expect(check.body.data.product.name).toBe('Ruffle Abaya');
  });
});
