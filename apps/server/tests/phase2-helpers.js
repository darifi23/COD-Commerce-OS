// Phase 2 test helpers — seed stores/products/orders via the API.
import request from 'supertest';
import { authHeaders } from './helpers.js';

export async function makeStore(app, owner, workspaceId, name = 'Website') {
  const res = await request(app)
    .post('/api/v1/stores')
    .set(authHeaders(owner.cookies, workspaceId))
    .send({ name });
  if (res.status !== 201) throw new Error(`store create failed: ${JSON.stringify(res.body)}`);
  return res.body.data.store;
}

export async function makeProduct(app, owner, workspaceId, overrides = {}) {
  // SKUs are unique per workspace, so each seeded product gets a random
  // suffix — tests that need a known SKU read it back from the response.
  const suffix = Math.random().toString(36).slice(2, 6).toUpperCase();
  const body = {
    name: overrides.name || 'Ruffle Abaya',
    status: 'active',
    variants: overrides.variants || [
      {
        sku: `RUFFLE-BORD-S-${suffix}`,
        attributes: { colour: 'Bordeaux', size: 'S' },
        sellingPriceMinor: 24900,
        costPriceMinor: 9000,
        stockQuantity: 100,
      },
      {
        sku: `RUFFLE-BLACK-M-${suffix}`,
        attributes: { colour: 'Black', size: 'M' },
        sellingPriceMinor: 24900,
        costPriceMinor: 9000,
        stockQuantity: 50,
      },
    ],
  };
  const res = await request(app)
    .post('/api/v1/products')
    .set(authHeaders(owner.cookies, workspaceId))
    .send(body);
  if (res.status !== 201) throw new Error(`product create failed: ${JSON.stringify(res.body)}`);
  return res.body.data.product;
}

/** Seed a store + a product with two variants. Returns { store, product, variants }. */
export async function seedCatalog(app, owner, workspaceId) {
  const store = await makeStore(app, owner, workspaceId);
  const product = await makeProduct(app, owner, workspaceId);
  return { store, product, variants: product.variants };
}

export async function makeOrder(app, actor, workspaceId, overrides = {}) {
  const body = {
    storeId: overrides.storeId,
    customer: overrides.customer || {
      name: 'Fatima Zahra',
      phone: '0612345678',
      city: 'Casablanca',
      address: '12 Rue Moussa Bnou Noussair',
    },
    items: overrides.items,
    discountMinor: overrides.discountMinor ?? 0,
    shippingFeeMinor: overrides.shippingFeeMinor ?? 0,
    ...(overrides.externalOrderId ? { externalOrderId: overrides.externalOrderId } : {}),
    ...(overrides.notes ? { notes: overrides.notes } : {}),
  };
  const res = await request(app)
    .post('/api/v1/orders')
    .set(authHeaders(actor.cookies, workspaceId))
    .send(body);
  if (res.status !== 201) throw new Error(`order create failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.data.order;
}

export async function transitionOrder(app, actor, workspaceId, orderId, to, note = 'test transition') {
  const res = await request(app)
    .post(`/api/v1/orders/${orderId}/transition`)
    .set(authHeaders(actor.cookies, workspaceId))
    .send({ to, note });
  if (res.status !== 200)
    throw new Error(`transition to ${to} failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.data.order;
}

export function orderPayload(variantId, qty = 1) {
  return [{ variantId, quantity: qty }];
}
