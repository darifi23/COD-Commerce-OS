// Regression test for the transient 409 duplicate-key flake (Phase 3 QA).
// Root cause (proven by probe, 2026-12-10): `upsertByPhone` did
// find-then-create against the unique `customers_workspace_phone_unique`
// index, so N parallel order creates for the same phone raced — 1
// succeeded, the rest failed with 409 and the server log line
// `Duplicate key error { keyPattern: { workspaceId: 1, phone: 1 },
// keyValue: { ..., phone: '+212612345678' } }`. The upsert is now a
// single atomic findOneAndUpdate, so all parallel creates must succeed
// with distinct order numbers and exactly one customer.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { startTestDb, stopTestDb, clearDb, makeOwner, authHeaders } from './helpers.js';
import { seedCatalog } from './phase2-helpers.js';
import Customer from '../src/models/Customer.js';
import Order from '../src/models/Order.js';

let app;
beforeAll(async () => {
  app = await startTestDb();
});
afterAll(stopTestDb);
beforeEach(clearDb);

describe('parallel order creation for the same customer', () => {
  it('all parallel creates succeed (no 409) with distinct order numbers', async () => {
    const owner = await makeOwner(app);
    const { store, variants } = await seedCatalog(app, owner, owner.workspace.id);
    const wsId = owner.workspace.id;
    const body = {
      storeId: store.id,
      customer: { name: 'Racing Customer', phone: '0612345678', city: 'Casablanca', address: '1 Rue Race' },
      items: [{ variantId: variants[0].id, quantity: 1 }],
    };
    const results = await Promise.all(
      Array.from({ length: 12 }, () =>
        request(app).post('/api/v1/orders').set(authHeaders(owner.cookies, wsId)).send(body),
      ),
    );
    const statuses = results.map((r) => r.status);
    expect(statuses).toEqual(Array(12).fill(201));
    const numbers = results.map((r) => r.body.data.order.orderNumber);
    expect(new Set(numbers).size).toBe(12);
    const customers = await Customer.find({ workspaceId: wsId }).lean();
    expect(customers).toHaveLength(1);
    expect(customers[0].phone).toBe('+212612345678');
    expect(await Order.countDocuments({ workspaceId: wsId })).toBe(12);
  });
});
