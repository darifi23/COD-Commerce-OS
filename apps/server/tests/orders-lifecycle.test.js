// Order lifecycle — packages/shared/src/orderStatus.js is the single source
// of truth; the API rejects anything not in ALLOWED_TRANSITIONS with 409.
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

async function freshOrder(app, owner) {
  const { store, variants } = await seedCatalog(app, owner, owner.workspace.id);
  const order = await makeOrder(app, owner, owner.workspace.id, {
    storeId: store.id,
    items: [{ variantId: variants[0].id, quantity: 2 }],
  });
  return { store, variants, order };
}

function transition(app, actor, workspaceId, orderId, to, note = 'test') {
  return request(app)
    .post(`/api/v1/orders/${orderId}/transition`)
    .set(authHeaders(actor.cookies, workspaceId))
    .send({ to, note });
}

describe('order lifecycle', () => {
  it('happy path: new → pending_confirmation → confirmed → ready_to_ship → shipped → in_transit → delivered', async () => {
    const owner = await makeOwner(app);
    const { order } = await freshOrder(app, owner);
    const steps = [
      'pending_confirmation',
      'confirmed',
      'ready_to_ship',
      'shipped',
      'in_transit',
      'delivered',
    ];
    let current = order;
    for (const to of steps) {
      const res = await transition(app, owner, owner.workspace.id, current.id, to, `moving to ${to}`);
      expect(res.status).toBe(200);
      expect(res.body.data.order.status).toBe(to);
      expect(res.body.data.event.fromStatus).toBe(current.status);
      expect(res.body.data.event.toStatus).toBe(to);
      current = res.body.data.order;
    }
    // Delivered ≠ collected: paymentStatus is 'collected', never 'settled'.
    expect(current.paymentStatus).toBe('collected');
    expect(current.shippingStatus).toBe('delivered');
    expect(current.deliveredCodMinor).toBe(current.codAmountMinor);
    expect(current.deliveredAt).toBeTruthy();
    expect(current.deliveredBy).toBe(owner.user.id);
    expect(current.confirmedAt).toBeTruthy();
    // Full history is append-only.
    const events = await request(app)
      .get(`/api/v1/orders/${order.id}/events`)
      .set(authHeaders(owner.cookies, owner.workspace.id));
    expect(events.body.meta.total).toBe(7); // created + 6 transitions
    expect(events.body.data[0].type).toBe('delivered');
  });

  it('illegal transitions → 409 INVALID_TRANSITION with from/to/allowed', async () => {
    const owner = await makeOwner(app);
    const { order } = await freshOrder(app, owner);
    const res = await transition(app, owner, owner.workspace.id, order.id, 'shipped');
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('INVALID_TRANSITION');
    expect(res.body.error.message).toContain("from 'new' to 'shipped'");
    expect(res.body.error.details[0].message).toContain('pending_confirmation');
    // new → no_answer is NOT in the map (schema §8.1: only from
    // pending_confirmation/confirmed).
    const noAnswer = await transition(app, owner, owner.workspace.id, order.id, 'no_answer');
    expect(noAnswer.status).toBe(409);
  });

  it('delivered is terminal for bare transitions; returned is never set bare', async () => {
    const owner = await makeOwner(app);
    const { order } = await freshOrder(app, owner);
    for (const to of [
      'pending_confirmation',
      'confirmed',
      'ready_to_ship',
      'shipped',
      'in_transit',
      'delivered',
    ]) {
      await transitionOrder(app, owner, owner.workspace.id, order.id, to, `go ${to}`);
    }
    const back = await transition(app, owner, owner.workspace.id, order.id, 'confirmed');
    expect(back.status).toBe(409);
    const returned = await transition(app, owner, owner.workspace.id, order.id, 'returned', 'return it');
    expect(returned.status).toBe(409);
    expect(returned.body.error.code).toBe('INVALID_TRANSITION');
    // …and from an earlier state too.
    const { order: second } = await freshOrder(app, owner);
    const earlyReturn = await transition(app, owner, owner.workspace.id, second.id, 'returned', 'return it');
    expect(earlyReturn.status).toBe(409);
  });

  it('delivery_problem can go back to in_transit, to delivered, or to cancelled', async () => {
    const owner = await makeOwner(app);
    const { order } = await freshOrder(app, owner);
    for (const to of [
      'pending_confirmation',
      'confirmed',
      'ready_to_ship',
      'shipped',
      'in_transit',
      'delivery_problem',
    ]) {
      await transitionOrder(app, owner, owner.workspace.id, order.id, to, `go ${to}`);
    }
    const retry = await transition(app, owner, owner.workspace.id, order.id, 'in_transit', 'retry delivery');
    expect(retry.status).toBe(200);
    expect(retry.body.data.order.shippingStatus).toBe('in_transit');
    const problem = await transition(
      app,
      owner,
      owner.workspace.id,
      order.id,
      'delivery_problem',
      'problem again',
    );
    expect(problem.status).toBe(200);
    const cancel = await transition(
      app,
      owner,
      owner.workspace.id,
      order.id,
      'cancelled',
      'customer refused',
    );
    expect(cancel.status).toBe(200);
    expect(cancel.body.data.order.shippingStatus).toBe('cancelled');
  });

  it('operator cannot mark delivered (403); manager can', async () => {
    const owner = await makeOwner(app);
    const operator = await inviteAndJoin(app, owner, owner.workspace.id, {
      email: 'op@example.ma',
      role: 'operator',
    });
    const manager = await inviteAndJoin(app, owner, owner.workspace.id, {
      email: 'mgr@example.ma',
      role: 'manager',
    });
    const { order } = await freshOrder(app, owner);
    for (const to of ['pending_confirmation', 'confirmed', 'ready_to_ship', 'shipped', 'in_transit']) {
      await transitionOrder(app, owner, owner.workspace.id, order.id, to, `go ${to}`);
    }
    const denied = await transition(app, operator, owner.workspace.id, order.id, 'delivered', 'delivered');
    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe('FORBIDDEN');
    const ok = await transition(
      app,
      manager,
      owner.workspace.id,
      order.id,
      'delivered',
      'delivered by manager',
    );
    expect(ok.status).toBe(200);
    // But the operator CAN confirm (ORDER_CONFIRM).
    const { order: second } = await freshOrder(app, owner);
    const confirm = await transition(
      app,
      operator,
      owner.workspace.id,
      second.id,
      'confirmed',
      'confirmed by phone',
    );
    expect(confirm.status).toBe(200);
  });

  it('delivered/cancelled transitions require a note', async () => {
    const owner = await makeOwner(app);
    const { order } = await freshOrder(app, owner);
    const noNote = await request(app)
      .post(`/api/v1/orders/${order.id}/transition`)
      .set(authHeaders(owner.cookies, owner.workspace.id))
      .send({ to: 'cancelled' });
    expect(noNote.status).toBe(400);
    expect(noNote.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('no_answer: reachable from pending_confirmation/confirmed, retries back, counts attempts', async () => {
    const owner = await makeOwner(app);
    const { order } = await freshOrder(app, owner);
    await transitionOrder(app, owner, owner.workspace.id, order.id, 'pending_confirmation', 'calling');
    const na = await transition(app, owner, owner.workspace.id, order.id, 'no_answer', 'no answer');
    expect(na.status).toBe(200);
    expect(na.body.data.order.confirmationAttempts).toBe(1);
    const retry = await transition(app, owner, owner.workspace.id, order.id, 'pending_confirmation', 'retry');
    expect(retry.status).toBe(200);
    const na2 = await transition(app, owner, owner.workspace.id, order.id, 'no_answer', 'still no answer');
    expect(na2.body.data.order.confirmationAttempts).toBe(2);
    const confirm = await transition(
      app,
      owner,
      owner.workspace.id,
      order.id,
      'confirmed',
      'finally answered',
    );
    expect(confirm.status).toBe(200);
  });

  it('cancel releases the reserved stock and recomputes customer metrics', async () => {
    const owner = await makeOwner(app);
    const { variants, order } = await freshOrder(app, owner);
    const productId = order.items[0].productId;
    const stockBefore = await request(app)
      .get(`/api/v1/products/${productId}/variants/${variants[0].id}/stock`)
      .set(authHeaders(owner.cookies, owner.workspace.id));
    expect(stockBefore.body.data.stockQuantity).toBe(98); // 100 - 2
    const cancelled = await transition(
      app,
      owner,
      owner.workspace.id,
      order.id,
      'cancelled',
      'customer cancelled',
    );
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.data.order.cancelledAt).toBeTruthy();
    const stockAfter = await request(app)
      .get(`/api/v1/products/${productId}/variants/${variants[0].id}/stock`)
      .set(authHeaders(owner.cookies, owner.workspace.id));
    expect(stockAfter.body.data.stockQuantity).toBe(100);
    expect(stockAfter.body.data.movements[0].reason).toBe('order_cancelled');
    const customer = await request(app)
      .get(`/api/v1/customers/${order.customerId}`)
      .set(authHeaders(owner.cookies, owner.workspace.id));
    expect(customer.body.data.customer.metrics.cancelledOrders).toBe(1);
    expect(customer.body.data.customer.metrics.totalSpentMinor).toBe(0);
    // Terminal: cannot leave cancelled.
    const back = await transition(app, owner, owner.workspace.id, order.id, 'pending_confirmation', 'oops');
    expect(back.status).toBe(409);
  });

  it('viewer cannot transition at all (403)', async () => {
    const owner = await makeOwner(app);
    const viewer = await inviteAndJoin(app, owner, owner.workspace.id, {
      email: 'view@example.ma',
      role: 'viewer',
    });
    const { order } = await freshOrder(app, owner);
    const res = await transition(app, viewer, owner.workspace.id, order.id, 'confirmed', 'try');
    expect(res.status).toBe(403);
  });
});
