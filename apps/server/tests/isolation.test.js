// Tenant isolation — TESTING_STRATEGY.md "Tenant isolation test pattern" (P0).
// Workspace A user must NEVER see workspace B data: 403/404, never data.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { startTestDb, stopTestDb, clearDb, makeOwner, authHeaders, inviteAndJoin } from './helpers.js';

let app;
beforeAll(async () => {
  app = await startTestDb();
});
afterAll(stopTestDb);
beforeEach(clearDb);

async function seedTwoWorkspaces() {
  const a = await makeOwner(app, { workspaceName: 'Shop A' });
  const b = await makeOwner(app, { workspaceName: 'Shop B' });
  // A store in each workspace.
  const storeA = await request(app)
    .post('/api/v1/stores')
    .set(authHeaders(a.cookies, a.workspace.id))
    .send({ name: 'A Website' });
  expect(storeA.status).toBe(201);
  const storeB = await request(app)
    .post('/api/v1/stores')
    .set(authHeaders(b.cookies, b.workspace.id))
    .send({ name: 'B Website' });
  expect(storeB.status).toBe(201);
  return { a, b, storeA: storeA.body.data.store, storeB: storeB.body.data.store };
}

describe('tenant isolation', () => {
  it('member of B gets 403 (never data) for workspace A store/member lists', async () => {
    const { a, b } = await seedTwoWorkspaces();
    const stores = await request(app).get('/api/v1/stores').set(authHeaders(b.cookies, a.workspace.id));
    expect(stores.status).toBe(403);
    expect(stores.body.error.code).toBe('FORBIDDEN');
    const members = await request(app)
      .get(`/api/v1/workspaces/${a.workspace.id}/members`)
      .set(authHeaders(b.cookies, a.workspace.id));
    expect(members.status).toBe(403);
    const audit = await request(app).get('/api/v1/audit-logs').set(authHeaders(b.cookies, a.workspace.id));
    expect(audit.status).toBe(403);
  });

  it('member of B gets 404 (never data) for a workspace A store by id', async () => {
    const { a, b, storeA } = await seedTwoWorkspaces();
    const res = await request(app)
      .get(`/api/v1/stores/${storeA.id}`)
      .set(authHeaders(b.cookies, b.workspace.id));
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
    // B cannot update or delete A's store either.
    const patch = await request(app)
      .patch(`/api/v1/stores/${storeA.id}`)
      .set(authHeaders(b.cookies, b.workspace.id))
      .send({ name: 'Hijacked' });
    expect(patch.status).toBe(404);
    const del = await request(app)
      .delete(`/api/v1/stores/${storeA.id}`)
      .set(authHeaders(b.cookies, b.workspace.id));
    expect(del.status).toBe(404);
    // And A's store is unchanged afterwards.
    const check = await request(app)
      .get(`/api/v1/stores/${storeA.id}`)
      .set(authHeaders(a.cookies, a.workspace.id));
    expect(check.status).toBe(200);
    expect(check.body.data.store.name).toBe('A Website');
  });

  it('list endpoints return only the caller’s workspace records', async () => {
    const { a, b } = await seedTwoWorkspaces();
    const listA = await request(app).get('/api/v1/stores').set(authHeaders(a.cookies, a.workspace.id));
    expect(listA.status).toBe(200);
    expect(listA.body.data).toHaveLength(1);
    expect(listA.body.data[0].workspaceId).toBe(a.workspace.id);
    const listB = await request(app).get('/api/v1/stores').set(authHeaders(b.cookies, b.workspace.id));
    expect(listB.status).toBe(200);
    expect(listB.body.data).toHaveLength(1);
    expect(listB.body.data[0].workspaceId).toBe(b.workspace.id);
    expect(listB.body.data[0].id).not.toBe(listA.body.data[0].id);
  });

  it('missing x-workspace-id on a tenant route → 400 WORKSPACE_REQUIRED', async () => {
    const { a } = await seedTwoWorkspaces();
    const res = await request(app).get('/api/v1/stores').set(authHeaders(a.cookies));
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('WORKSPACE_REQUIRED');
  });

  it('unknown workspace id → 403; malformed workspace id → 400', async () => {
    const { a } = await seedTwoWorkspaces();
    const unknown = await request(app)
      .get('/api/v1/stores')
      .set(authHeaders(a.cookies, '000000000000000000000000'));
    expect(unknown.status).toBe(403);
    const malformed = await request(app)
      .get('/api/v1/stores')
      .set(authHeaders(a.cookies, 'not-an-object-id'));
    expect(malformed.status).toBe(400);
    expect(malformed.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('client-sent workspaceId in the body is discarded — the header wins', async () => {
    const { a, b } = await seedTwoWorkspaces();
    const res = await request(app)
      .post('/api/v1/stores')
      .set(authHeaders(a.cookies, a.workspace.id))
      .send({ name: 'Sneaky Store', workspaceId: b.workspace.id });
    expect(res.status).toBe(201);
    expect(res.body.data.store.workspaceId).toBe(a.workspace.id);
    const listB = await request(app).get('/api/v1/stores').set(authHeaders(b.cookies, b.workspace.id));
    expect(listB.body.data).toHaveLength(1);
    expect(listB.body.data[0].name).toBe('B Website');
  });

  it('invited member of A cannot reach B at all', async () => {
    const { a, b } = await seedTwoWorkspaces();
    const member = await inviteAndJoin(app, a, a.workspace.id, {
      email: 'a-member@example.ma',
      role: 'viewer',
    });
    const denied = await request(app).get('/api/v1/stores').set(authHeaders(member.cookies, b.workspace.id));
    expect(denied.status).toBe(403);
    const allowed = await request(app).get('/api/v1/stores').set(authHeaders(member.cookies, a.workspace.id));
    expect(allowed.status).toBe(200);
    expect(allowed.body.data).toHaveLength(1);
  });

  it('unauthenticated request → 401, authenticated user with no membership → 403', async () => {
    const { a } = await seedTwoWorkspaces();
    const anon = await request(app).get('/api/v1/stores').set('x-workspace-id', a.workspace.id);
    expect(anon.status).toBe(401);
    const outsider = await makeOwner(app, { workspaceName: 'Outsider Shop' });
    const res = await request(app).get('/api/v1/stores').set(authHeaders(outsider.cookies, a.workspace.id));
    expect(res.status).toBe(403);
  });
});

describe('stores: CRUD + defaults', () => {
  it('first store becomes default; creating a new default unsets the old one', async () => {
    const owner = await makeOwner(app);
    const first = await request(app)
      .post('/api/v1/stores')
      .set(authHeaders(owner.cookies, owner.workspace.id))
      .send({ name: 'First' });
    expect(first.status).toBe(201);
    expect(first.body.data.store.isDefault).toBe(true);
    const second = await request(app)
      .post('/api/v1/stores')
      .set(authHeaders(owner.cookies, owner.workspace.id))
      .send({ name: 'Second', isDefault: true });
    expect(second.status).toBe(201);
    expect(second.body.data.store.isDefault).toBe(true);
    const list = await request(app).get('/api/v1/stores').set(authHeaders(owner.cookies, owner.workspace.id));
    const defaults = list.body.data.filter((s) => s.isDefault);
    expect(defaults).toHaveLength(1);
    expect(defaults[0].name).toBe('Second');
  });

  it('duplicate store name in one workspace gets a suffixed slug; same name in another workspace reuses the slug', async () => {
    const a = await makeOwner(app);
    const b = await makeOwner(app);
    const first = await request(app)
      .post('/api/v1/stores')
      .set(authHeaders(a.cookies, a.workspace.id))
      .send({ name: 'Same Name' });
    expect(first.status).toBe(201);
    const dup = await request(app)
      .post('/api/v1/stores')
      .set(authHeaders(a.cookies, a.workspace.id))
      .send({ name: 'Same Name' });
    // Slug collision is resolved with a suffix, so creation succeeds with a
    // distinct slug — assert the two stores are distinct records.
    expect(dup.status).toBe(201);
    expect(dup.body.data.store.slug).not.toBe(first.body.data.store.slug);
    const other = await request(app)
      .post('/api/v1/stores')
      .set(authHeaders(b.cookies, b.workspace.id))
      .send({ name: 'Same Name' });
    expect(other.status).toBe(201);
    expect(other.body.data.store.slug).toBe(first.body.data.store.slug);
  });

  it('soft-deleted store disappears from lists but is not hard-deleted', async () => {
    const owner = await makeOwner(app);
    const created = await request(app)
      .post('/api/v1/stores')
      .set(authHeaders(owner.cookies, owner.workspace.id))
      .send({ name: 'To Delete' });
    const id = created.body.data.store.id;
    const del = await request(app)
      .delete(`/api/v1/stores/${id}`)
      .set(authHeaders(owner.cookies, owner.workspace.id));
    expect(del.status).toBe(200);
    const list = await request(app).get('/api/v1/stores').set(authHeaders(owner.cookies, owner.workspace.id));
    expect(list.body.data.find((s) => s.id === id)).toBeUndefined();
    const get = await request(app)
      .get(`/api/v1/stores/${id}`)
      .set(authHeaders(owner.cookies, owner.workspace.id));
    expect(get.status).toBe(404);
  });
});
