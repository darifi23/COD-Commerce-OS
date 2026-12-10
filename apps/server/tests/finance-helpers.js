// Phase 3 finance test helpers — seed delivered/returned/cancelled orders
// via the API (never by faking a transition the state machine forbids).
import request from 'supertest';
import Order from '../src/models/Order.js';
import { authHeaders } from './helpers.js';
import { makeOrder, transitionOrder } from './phase2-helpers.js';

let phoneCounter = 0;
export function nextPhone() {
  phoneCounter += 1;
  return `06${String(10000000 + phoneCounter).padStart(8, '0')}`;
}

export async function makeDeliveredOrder(
  app,
  actor,
  workspaceId,
  { store, variants, qty = 1, variantIndex = 0, city = 'Casablanca' } = {},
) {
  const order = await makeOrder(app, actor, workspaceId, {
    storeId: store.id,
    customer: { name: 'Fatima Zahra', phone: nextPhone(), city, address: '12 Rue Test' },
    items: [{ variantId: variants[variantIndex].id, quantity: qty }],
  });
  for (const to of [
    'pending_confirmation',
    'confirmed',
    'ready_to_ship',
    'shipped',
    'in_transit',
    'delivered',
  ]) {
    await transitionOrder(app, actor, workspaceId, order.id, to);
  }
  return Order.findById(order.id).lean();
}

export async function makeCancelledOrder(app, actor, workspaceId, { store, variants } = {}) {
  const order = await makeOrder(app, actor, workspaceId, {
    storeId: store.id,
    customer: { name: 'Cancelled Customer', phone: nextPhone(), city: 'Casablanca', address: '12 Rue Test' },
    items: [{ variantId: variants[0].id, quantity: 1 }],
  });
  await transitionOrder(app, actor, workspaceId, order.id, 'cancelled');
  return Order.findById(order.id).lean();
}

export async function createExpense(app, actor, workspaceId, body) {
  const res = await request(app)
    .post('/api/v1/finance/expenses')
    .set(authHeaders(actor.cookies, workspaceId))
    .send(body);
  if (res.status !== 201) throw new Error(`expense create failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.data.expense;
}

export async function createPayout(app, actor, workspaceId, body) {
  const res = await request(app)
    .post('/api/v1/finance/carrier-payouts')
    .set(authHeaders(actor.cookies, workspaceId))
    .send(body);
  if (res.status !== 201) throw new Error(`payout create failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.data.payout;
}

export function profitReport(app, actor, workspaceId, query = '') {
  return request(app).get(`/api/v1/finance/profit${query}`).set(authHeaders(actor.cookies, workspaceId));
}
