// Phase 6.1 security review — penetration-style checks run as real tests
// against a local server on mongodb-memory-server (TESTING_STRATEGY.md).
// Each test names the SECURITY.md checklist item it proves. Tests that
// encode a FIX are marked [FIX 6.1]; tests that encode a known open
// limitation are marked [OPEN] and assert the mitigated behaviour only.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { startTestDb, stopTestDb, clearDb, makeOwner, login, authHeaders, inviteAndJoin } from './helpers.js';
import { seedCatalog, makeOrder, orderPayload } from './phase2-helpers.js';
import { env } from '../src/config/env.js';
import { upgradePlan } from './helpers.js';
import Order from '../src/models/Order.js';
import Expense from '../src/models/Expense.js';
import LedgerEntry from '../src/models/LedgerEntry.js';

let app;
beforeAll(async () => {
  app = await startTestDb();
});
afterAll(async () => {
  await stopTestDb();
});
beforeEach(async () => {
  await clearDb();
});

async function seedOrder(owner, ws) {
  const { store, variants } = await seedCatalog(app, owner, ws);
  const order = await makeOrder(app, owner, ws, { storeId: store.id, items: orderPayload(variants[0].id) });
  return { store, variants, order };
}

describe('6.1 auth bypass', () => {
  it('no token → 401 UNAUTHENTICATED', async () => {
    const owner = await makeOwner(app);
    const res = await request(app).get('/api/v1/auth/me');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
    expect(owner).toBeTruthy();
  });

  it('garbage token → 401; refresh token used as access token → 401', async () => {
    const owner = await makeOwner(app);
    const garbage = await request(app).get('/api/v1/auth/me').set('Authorization', 'Bearer not-a-jwt-at-all');
    expect(garbage.status).toBe(401);
    const asRefresh = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${owner.cookies.cco_refresh}`);
    expect(asRefresh.status).toBe(401);
  });

  it('expired access token → 401', async () => {
    const owner = await makeOwner(app);
    const expired = jwt.sign({ sub: owner.user.id, sid: 'x', type: 'access' }, env.JWT_ACCESS_SECRET, {
      expiresIn: '-10s',
    });
    const res = await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${expired}`);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('[FIX 6.1] logout revokes the access token too — it stops working within the 15m window', async () => {
    const owner = await makeOwner(app);
    const logged = await login(app, owner.user.email, 'Password123');
    const before = await request(app).get('/api/v1/auth/me').set(authHeaders(logged.cookies));
    expect(before.status).toBe(200);
    const out = await request(app).post('/api/v1/auth/logout').set(authHeaders(logged.cookies));
    expect(out.status).toBe(200);
    // The access token was valid 15 minutes ago; after logout it must die.
    const after = await request(app).get('/api/v1/auth/me').set(authHeaders(logged.cookies));
    expect(after.status).toBe(401);
    expect(after.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('[FIX 6.1] revoking a session via DELETE /sessions/:id kills its access token', async () => {
    const owner = await makeOwner(app);
    const sessions = await request(app).get('/api/v1/auth/sessions').set(authHeaders(owner.cookies));
    expect(sessions.status).toBe(200);
    const current = sessions.body.data.sessions.find((s) => s.current);
    expect(current).toBeTruthy();
    const revoked = await request(app)
      .delete(`/api/v1/auth/sessions/${current.id}`)
      .set(authHeaders(owner.cookies));
    expect(revoked.status).toBe(200);
    const after = await request(app).get('/api/v1/auth/me').set(authHeaders(owner.cookies));
    expect(after.status).toBe(401);
  });

  it('suspended account → 401 even with a previously valid token', async () => {
    const owner = await makeOwner(app);
    const { default: User } = await import('../src/models/User.js');
    await User.updateOne({ _id: owner.user.id }, { $set: { status: 'suspended' } });
    const res = await request(app).get('/api/v1/auth/me').set(authHeaders(owner.cookies));
    expect(res.status).toBe(401);
  });
});

describe('6.1 tenant leak / IDOR', () => {
  it('workspace B member gets 404 (never data) for workspace A order/customer/product by id', async () => {
    const a = await makeOwner(app);
    const { order, store } = await seedOrder(a, a.workspace.id);
    const customerId = order.customerId;
    const productRes = await request(app).get('/api/v1/products').set(authHeaders(a.cookies, a.workspace.id));
    const productId = productRes.body.data[0].id;
    const b = await makeOwner(app, { workspaceName: 'Workspace B' });

    for (const [label, reqFn] of [
      [
        'order GET',
        () => request(app).get(`/api/v1/orders/${order.id}`).set(authHeaders(b.cookies, b.workspace.id)),
      ],
      [
        'order PATCH',
        () =>
          request(app)
            .patch(`/api/v1/orders/${order.id}`)
            .set(authHeaders(b.cookies, b.workspace.id))
            .send({ notes: 'pwned' }),
      ],
      [
        'order transition',
        () =>
          request(app)
            .post(`/api/v1/orders/${order.id}/transition`)
            .set(authHeaders(b.cookies, b.workspace.id))
            .send({ to: 'confirmed', note: 'pwned' }),
      ],
      [
        'customer GET',
        () => request(app).get(`/api/v1/customers/${customerId}`).set(authHeaders(b.cookies, b.workspace.id)),
      ],
      [
        'product GET',
        () => request(app).get(`/api/v1/products/${productId}`).set(authHeaders(b.cookies, b.workspace.id)),
      ],
      [
        'store GET',
        () => request(app).get(`/api/v1/stores/${store.id}`).set(authHeaders(b.cookies, b.workspace.id)),
      ],
    ]) {
      const res = await reqFn();
      expect(res.status, label).toBe(404);
      expect(JSON.stringify(res.body), label).not.toContain(order.orderNumber);
    }
    // The record is unchanged afterwards.
    const after = await Order.findById(order.id).lean();
    expect(after.status).toBe('new');
    expect(after.notes).toBe('');
  });

  it('workspace B list endpoints return only B records (order list seeded in A only)', async () => {
    const a = await makeOwner(app);
    await seedOrder(a, a.workspace.id);
    const b = await makeOwner(app, { workspaceName: 'Workspace B' });
    const res = await request(app).get('/api/v1/orders').set(authHeaders(b.cookies, b.workspace.id));
    expect(res.status).toBe(200);
    expect(res.body.meta.total).toBe(0);
    expect(res.body.data).toHaveLength(0);
  });

  it('viewer cannot create an order (403) — UI hiding is not the control', async () => {
    const owner = await makeOwner(app);
    const viewer = await inviteAndJoin(app, owner, owner.workspace.id, {
      email: `viewer-${Date.now()}@example.ma`,
      role: 'viewer',
    });
    const { store, variants } = await seedCatalog(app, owner, owner.workspace.id);
    const res = await request(app)
      .post('/api/v1/orders')
      .set(authHeaders(viewer.cookies, owner.workspace.id))
      .send({
        storeId: store.id,
        customer: { name: 'Test', phone: '0612345678', city: 'Casablanca', address: '1 Rue Test' },
        items: orderPayload(variants[0].id),
      });
    expect(res.status).toBe(403);
  });
});

describe('6.1 injection', () => {
  it('NoSQL injection via query operators is rejected (400, no data): ?status[$ne]=delivered', async () => {
    const owner = await makeOwner(app);
    await seedOrder(owner, owner.workspace.id);
    const res = await request(app)
      .get('/api/v1/orders?status[$ne]=delivered')
      .set(authHeaders(owner.cookies, owner.workspace.id));
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('NoSQL injection via login body object is rejected (no session issued)', async () => {
    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: { $gt: '' }, password: { $gt: '' } });
    expect(res.status).toBe(400);
    expect(res.headers['set-cookie'] || []).not.toEqual(
      expect.arrayContaining([expect.stringContaining('cco_token')]),
    );
  });

  it('NoSQL injection via ?search object is rejected (400)', async () => {
    const owner = await makeOwner(app);
    const res = await request(app)
      .get('/api/v1/orders?search[$gt]=')
      .set(authHeaders(owner.cookies, owner.workspace.id));
    expect(res.status).toBe(400);
  });

  it('sort-field injection is rejected: unknown sort field → 400', async () => {
    const owner = await makeOwner(app);
    const res = await request(app)
      .get('/api/v1/orders?sort=-createdAt;$where=1')
      .set(authHeaders(owner.cookies, owner.workspace.id));
    expect(res.status).toBe(400);
  });

  it('regex search is escaped: "Fatima.*" matches literally, not as a pattern', async () => {
    const owner = await makeOwner(app);
    await seedOrder(owner, owner.workspace.id); // customer "Fatima Zahra"
    const res = await request(app)
      .get('/api/v1/orders?search=Fatima.*')
      .set(authHeaders(owner.cookies, owner.workspace.id));
    expect(res.status).toBe(200);
    // Unescaped, "Fatima.*" would match "Fatima Zahra". Escaped, it
    // matches only the literal string "Fatima.*", which no order has.
    expect(res.body.meta.total).toBe(0);
  });

  it('[OPEN] stored-XSS payload is returned verbatim as JSON, never rendered as HTML by the server', async () => {
    const owner = await makeOwner(app);
    const { store, variants } = await seedCatalog(app, owner, owner.workspace.id);
    const payload = '<script>alert(1)</script>';
    const created = await request(app)
      .post('/api/v1/orders')
      .set(authHeaders(owner.cookies, owner.workspace.id))
      .send({
        storeId: store.id,
        customer: { name: payload, phone: '0612345678', city: 'Casablanca', address: '1 Rue Test' },
        items: orderPayload(variants[0].id),
      });
    expect(created.status).toBe(201);
    expect(created.headers['content-type']).toMatch(/application\/json/);
    // The API stores/returns the string as data; there is no server-side
    // HTML rendering, and the React client escapes interpolated text, so
    // the payload cannot execute. See docs/SECURITY_REVIEW.md.
    expect(created.body.data.order.customerSnapshot.firstName).toBe('<script>alert(1)</script>');
  });
});

describe('6.1 CSRF / CORS / error leakage', () => {
  it('cookie-authenticated mutation from a foreign Origin → 403 CSRF_ERROR', async () => {
    const owner = await makeOwner(app);
    const { store, variants } = await seedCatalog(app, owner, owner.workspace.id);
    const res = await request(app)
      .post('/api/v1/orders')
      .set(authHeaders(owner.cookies, owner.workspace.id))
      .set('Origin', 'https://evil.example')
      .send({
        storeId: store.id,
        customer: { name: 'Test', phone: '0612345678', city: 'Casablanca', address: '1 Rue Test' },
        items: orderPayload(variants[0].id),
      });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('CSRF_ERROR');
  });

  it('disallowed Origin gets no CORS allow header', async () => {
    const owner = await makeOwner(app);
    const res = await request(app)
      .get('/api/v1/auth/me')
      .set(authHeaders(owner.cookies))
      .set('Origin', 'https://evil.example');
    expect(res.headers['access-control-allow-origin']).not.toBe('https://evil.example');
  });

  it('error responses carry no stack trace or internal path', async () => {
    const owner = await makeOwner(app);
    const badId = await request(app)
      .get('/api/v1/orders/not-an-object-id')
      .set(authHeaders(owner.cookies, owner.workspace.id));
    expect(badId.status).toBe(400);
    expect(JSON.stringify(badId.body)).not.toMatch(/stack|node_modules|apps\/server\/src/);
    const missing = await request(app).get('/api/v1/definitely-not-a-route').set(authHeaders(owner.cookies));
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe('NOT_FOUND');
    expect(JSON.stringify(missing.body)).not.toMatch(/stack/);
  });
});

describe('6.1 webhook forgery', () => {
  it('[FIX 6.1] production with NO secret configured rejects unsigned webhooks (fail-closed)', async () => {
    const previous = env.NODE_ENV;
    env.NODE_ENV = 'production';
    try {
      const carrier = await request(app)
        .post('/api/v1/webhooks/carriers/mock')
        .set('Content-Type', 'application/json')
        .send({ eventId: 'evt-prod-unsigned', trackingNumber: 'MOCK-X', status: 'delivered' });
      expect(carrier.status).toBe(401);
      const wa = await request(app)
        .post('/api/v1/webhooks/whatsapp')
        .set('Content-Type', 'application/json')
        .send({ object: 'whatsapp_business_account', entry: [] });
      expect(wa.status).toBe(401);
    } finally {
      env.NODE_ENV = previous;
    }
  });

  it('with a secret configured, a forged carrier signature → 401 and a valid one passes verification', async () => {
    const secret = 'carrier-secret-6-1';
    process.env.CARRIER_WEBHOOK_SECRET = secret;
    try {
      const forged = await request(app)
        .post('/api/v1/webhooks/carriers/mock')
        .set('Content-Type', 'application/json')
        .set('X-Carrier-Signature', 'sha256=deadbeef')
        .send({ eventId: 'evt-forged-61', trackingNumber: 'MOCK-X', status: 'delivered' });
      expect(forged.status).toBe(401);
      const raw = JSON.stringify({ eventId: 'evt-signed-61', trackingNumber: 'MOCK-X', status: 'delivered' });
      const sig = `sha256=${crypto.createHmac('sha256', secret).update(raw).digest('hex')}`;
      const signed = await request(app)
        .post('/api/v1/webhooks/carriers/mock')
        .set('Content-Type', 'application/json')
        .set('X-Carrier-Signature', sig)
        .send(raw);
      expect(signed.status).toBe(200);
      expect(signed.body.data.processed).toBe(false); // unknown tracking, but signature passed
    } finally {
      delete process.env.CARRIER_WEBHOOK_SECRET;
    }
  });
});

describe('6.1 AI auto-execution', () => {
  it('AI endpoints are suggestions only: no order, expense or ledger row changes', async () => {
    const owner = await makeOwner(app);
    // Free plan allows 0 AI calls/month (Phase 6 §6.6, billing.test.js);
    // AI fixtures run on the starter plan — the free-plan block itself
    // is proven by the billing suite, not here.
    await upgradePlan(app, owner, owner.workspace.id, 'starter');
    const { order } = await seedOrder(owner, owner.workspace.id);
    const before = {
      orders: await Order.countDocuments({ workspaceId: owner.workspace.id }),
      expenses: await Expense.countDocuments({ workspaceId: owner.workspace.id }),
      ledger: await LedgerEntry.countDocuments({ workspaceId: owner.workspace.id }),
      status: (await Order.findById(order.id).lean()).status,
    };
    const h = authHeaders(owner.cookies, owner.workspace.id);
    const suggest = await request(app).post('/api/v1/ai/suggest-message').set(h).send({ orderId: order.id });
    expect(suggest.status).toBe(200);
    const risk = await request(app).post('/api/v1/ai/order-risk').set(h).send({ orderId: order.id });
    expect(risk.status).toBe(200);
    const summary = await request(app).post('/api/v1/ai/summary').set(h).send({});
    expect(summary.status).toBe(200);
    const explain = await request(app).post('/api/v1/ai/explain-performance').set(h).send({});
    expect(explain.status).toBe(200);
    expect(await Order.countDocuments({ workspaceId: owner.workspace.id })).toBe(before.orders);
    expect(await Expense.countDocuments({ workspaceId: owner.workspace.id })).toBe(before.expenses);
    expect(await LedgerEntry.countDocuments({ workspaceId: owner.workspace.id })).toBe(before.ledger);
    expect((await Order.findById(order.id).lean()).status).toBe(before.status);
  });
});

describe('6.1 JWT secret strength', () => {
  it('[FIX 6.1] the .env.example placeholder JWT secret is rejected at startup (fail-fast)', async () => {
    // The placeholders are angle-bracket strings > 32 chars, so they
    // used to pass the length check — a verbatim copy of .env.example
    // would have run with a publicly-known secret. Read the literal
    // placeholder from .env.example (never hardcode it here) and prove
    // a fresh server process refuses to start with it.
    const fs = await import('node:fs');
    const path = await import('node:path');
    const { execFileSync } = await import('node:child_process');
    const example = fs.readFileSync(path.join(process.cwd(), '..', '..', '.env.example'), 'utf8');
    const line = example.split('\n').find((l) => l.startsWith('JWT_ACCESS_SECRET='));
    const placeholder = line.split('=').slice(1).join('=');
    expect(placeholder.length).toBeGreaterThanOrEqual(32); // it WOULD have passed the length check
    let failed = false;
    try {
      execFileSync(process.execPath, ['--input-type=module', '-e', "await import('./src/config/env.js');"], {
        cwd: process.cwd(),
        timeout: 15000,
        encoding: 'utf8',
        env: {
          ...process.env,
          NODE_ENV: 'test',
          JWT_ACCESS_SECRET: placeholder,
          JWT_REFRESH_SECRET: 'test-refresh-secret-that-is-long-enough-0123456789',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      failed = true;
      expect(String(err.stderr || '')).toMatch(/placeholder/i);
    }
    expect(failed).toBe(true);
  });
});
