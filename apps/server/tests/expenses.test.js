// Phase 3 expenses — CRUD, validation, void-not-erase, roles, isolation.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { startTestDb, stopTestDb, clearDb, makeOwner, authHeaders, inviteAndJoin } from './helpers.js';
import { createExpense } from './finance-helpers.js';
import LedgerEntry from '../src/models/LedgerEntry.js';

let app;
beforeAll(async () => {
  app = await startTestDb();
});
afterAll(stopTestDb);
beforeEach(clearDb);

const today = new Date().toISOString().slice(0, 10);

describe('expenses', () => {
  it('creates an expense (type or category spelling) and writes a ledger entry', async () => {
    const owner = await makeOwner(app);
    const wsId = owner.workspace.id;
    const expense = await createExpense(app, owner, wsId, {
      date: today,
      type: 'advertising',
      amountMinor: 5000,
      description: 'Meta Ads',
      adPlatform: 'meta',
    });
    expect(expense.type).toBe('advertising');
    expect(expense.amountMinor).toBe(5000);
    expect(expense.status).toBe('active');
    // Docs spelling: category + amount.
    const viaCategory = await createExpense(app, owner, wsId, {
      date: today,
      category: 'packaging',
      amount: 1200,
    });
    expect(viaCategory.type).toBe('packaging');
    expect(viaCategory.amountMinor).toBe(1200);
    const entries = await LedgerEntry.find({ workspaceId: wsId }).sort({ createdAt: 1 }).lean();
    expect(entries.filter((e) => e.type === 'advertising_cost')).toHaveLength(1);
    expect(entries.find((e) => e.type === 'advertising_cost').amountMinor).toBe(-5000);
    expect(entries.filter((e) => e.type === 'other_expense')).toHaveLength(1);
    const list = await request(app)
      .get('/api/v1/finance/expenses')
      .set(authHeaders(owner.cookies, wsId));
    expect(list.body.meta.total).toBe(2);
  });

  it('validation: negative / zero / non-integer amounts rejected; non-MAD rejected', async () => {
    const owner = await makeOwner(app);
    const wsId = owner.workspace.id;
    for (const body of [
      { date: today, type: 'fees', amountMinor: -100 },
      { date: today, type: 'fees', amountMinor: 0 },
      { date: today, type: 'fees', amountMinor: 10.5 },
      { date: today, type: 'bogus', amountMinor: 100 },
      { date: today, amountMinor: 100 },
    ]) {
      const res = await request(app)
        .post('/api/v1/finance/expenses')
        .set(authHeaders(owner.cookies, wsId))
        .send(body);
      expect(res.status).toBe(400);
    }
    const nonMad = await request(app)
      .post('/api/v1/finance/expenses')
      .set(authHeaders(owner.cookies, wsId))
      .send({ date: today, type: 'fees', amountMinor: 100, currency: 'EUR' });
    expect(nonMad.status).toBe(422);
    expect(nonMad.body.error.code).toBe('UNPROCESSABLE');
  });

  it('PATCH is Owner/Admin only and preserves the original via a reversal ledger entry', async () => {
    const owner = await makeOwner(app);
    const wsId = owner.workspace.id;
    const expense = await createExpense(app, owner, wsId, { date: today, type: 'rent', amountMinor: 10000 });
    const manager = await inviteAndJoin(app, owner, wsId, { email: `mgr-${Date.now()}@example.ma`, role: 'manager' });
    const denied = await request(app)
      .patch(`/api/v1/finance/expenses/${expense.id}`)
      .set(authHeaders(manager.cookies, wsId))
      .send({ amountMinor: 9000 });
    expect(denied.status).toBe(403);
    const ok = await request(app)
      .patch(`/api/v1/finance/expenses/${expense.id}`)
      .set(authHeaders(owner.cookies, wsId))
      .send({ amountMinor: 9000 });
    expect(ok.status).toBe(200);
    expect(ok.body.data.expense.amountMinor).toBe(9000);
    const entries = await LedgerEntry.find({ workspaceId: wsId, expenseId: expense.id }).sort({ createdAt: 1 }).lean();
    // Original −10,000, reversal +10,000, new −9,000 → net −9,000.
    expect(entries.map((e) => e.amountMinor)).toEqual([-10000, 10000, -9000]);
    expect(entries.reduce((s, e) => s + e.amountMinor, 0)).toBe(-9000);
  });

  it('DELETE voids (never erases): row stays, list excludes it, ledger reverses it', async () => {
    const owner = await makeOwner(app);
    const wsId = owner.workspace.id;
    const expense = await createExpense(app, owner, wsId, { date: today, type: 'tools', amountMinor: 3000 });
    const del = await request(app)
      .delete(`/api/v1/finance/expenses/${expense.id}`)
      .set(authHeaders(owner.cookies, wsId));
    expect(del.status).toBe(200);
    expect(del.body.data.deleted).toBe(true);
    const get = await request(app)
      .get(`/api/v1/finance/expenses/${expense.id}`)
      .set(authHeaders(owner.cookies, wsId));
    expect(get.status).toBe(200);
    expect(get.body.data.expense.status).toBe('voided');
    const list = await request(app)
      .get('/api/v1/finance/expenses')
      .set(authHeaders(owner.cookies, wsId));
    expect(list.body.meta.total).toBe(0);
    const entries = await LedgerEntry.find({ workspaceId: wsId, expenseId: expense.id }).lean();
    expect(entries.reduce((s, e) => s + e.amountMinor, 0)).toBe(0);
    const again = await request(app)
      .delete(`/api/v1/finance/expenses/${expense.id}`)
      .set(authHeaders(owner.cookies, wsId));
    expect(again.status).toBe(422);
  });

  it('ledger is append-only: no PATCH/DELETE endpoints exist', async () => {
    const owner = await makeOwner(app);
    const wsId = owner.workspace.id;
    await createExpense(app, owner, wsId, { date: today, type: 'fees', amountMinor: 100 });
    const entry = await LedgerEntry.findOne({ workspaceId: wsId }).lean();
    for (const method of ['patch', 'delete']) {
      const res = await request(app)[method](`/api/v1/finance/ledger/${entry._id}`)
        .set(authHeaders(owner.cookies, wsId))
        .send({});
      expect(res.status).toBe(404);
    }
    const list = await request(app)
      .get('/api/v1/finance/ledger')
      .set(authHeaders(owner.cookies, wsId));
    expect(list.status).toBe(200);
    expect(list.body.data.entries).toHaveLength(1);
    const csv = await request(app)
      .get('/api/v1/finance/ledger/export')
      .set(authHeaders(owner.cookies, wsId));
    expect(csv.status).toBe(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.text).toContain('fee');
  });

  it('workspace B cannot read workspace A expenses', async () => {
    const owner = await makeOwner(app);
    const wsId = owner.workspace.id;
    const expense = await createExpense(app, owner, wsId, { date: today, type: 'rent', amountMinor: 10000 });
    const other = await makeOwner(app);
    const get = await request(app)
      .get(`/api/v1/finance/expenses/${expense.id}`)
      .set(authHeaders(other.cookies, other.workspace.id));
    expect(get.status).toBe(404);
    const list = await request(app)
      .get('/api/v1/finance/expenses')
      .set(authHeaders(other.cookies, other.workspace.id));
    expect(list.body.data.expenses).toHaveLength(0);
  });
});
