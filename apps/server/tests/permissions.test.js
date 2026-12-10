// Role enforcement — SYSTEM_ARCHITECTURE.md §6.3 permission matrix (P0).
// Every role × endpoint: allowed roles succeed, others get 403.
// UI hiding is not enforcement — these tests hit the API directly.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import {
  startTestDb,
  stopTestDb,
  clearDb,
  makeOwner,
  authHeaders,
  inviteAndJoin,
  upgradePlan,
} from './helpers.js';

let app;
beforeAll(async () => {
  app = await startTestDb();
});
afterAll(stopTestDb);
beforeEach(clearDb);

// Build one workspace with a member in each of the 5 roles.
// Phase 6 §6.6: 5 seats exceed the free plan's 3, so the fixture
// workspace runs on the growth plan (10 seats) — the seat limit itself
// is proven by apps/server/tests/billing.test.js.
async function seedRoles() {
  const owner = await makeOwner(app, { workspaceName: 'Perm Shop' });
  const ws = owner.workspace.id;
  await upgradePlan(app, owner, ws, 'growth');
  const admin = await inviteAndJoin(app, owner, ws, { email: 'admin@example.ma', role: 'admin' });
  const manager = await inviteAndJoin(app, owner, ws, { email: 'manager@example.ma', role: 'manager' });
  const operator = await inviteAndJoin(app, owner, ws, { email: 'operator@example.ma', role: 'operator' });
  const viewer = await inviteAndJoin(app, owner, ws, { email: 'viewer@example.ma', role: 'viewer' });
  return { owner, admin, manager, operator, viewer, ws };
}

describe('permissions: workspace + team', () => {
  it('PATCH workspace: only Owner (matrix: Manage workspace = Owner)', async () => {
    const { owner, admin, manager, operator, viewer, ws } = await seedRoles();
    const cases = [
      [owner, 200],
      [admin, 403],
      [manager, 403],
      [operator, 403],
      [viewer, 403],
    ];
    for (const [user, expected] of cases) {
      const res = await request(app)
        .patch(`/api/v1/workspaces/${ws}`)
        .set(authHeaders(user.cookies, ws))
        .send({ name: 'Try Rename' });
      expect(res.status).toBe(expected);
    }
  });

  it('invite member: Owner + Admin only', async () => {
    const { owner, admin, manager, operator, viewer, ws } = await seedRoles();
    const cases = [
      [owner, 201],
      [admin, 201],
      [manager, 403],
      [operator, 403],
      [viewer, 403],
    ];
    let n = 0;
    for (const [user, expected] of cases) {
      n += 1;
      const res = await request(app)
        .post(`/api/v1/workspaces/${ws}/members`)
        .set(authHeaders(user.cookies, ws))
        .send({ email: `invite-${n}@example.ma`, role: 'viewer' });
      expect(res.status).toBe(expected);
    }
  });

  it('change role: Owner + Admin only; Operator cannot change roles', async () => {
    const { owner, admin, operator, viewer, ws } = await seedRoles();
    const target = viewer.user.id;
    for (const [user, expected] of [
      [operator, 403],
      [viewer, 403],
      [admin, 200],
      [owner, 200],
    ]) {
      const res = await request(app)
        .patch(`/api/v1/workspaces/${ws}/members/${target}`)
        .set(authHeaders(user.cookies, ws))
        .send({ role: 'operator' });
      expect(res.status).toBe(expected);
    }
  });

  it('list members: Manager+ only (Operator and Viewer → 403)', async () => {
    const { owner, admin, manager, operator, viewer, ws } = await seedRoles();
    for (const [user, expected] of [
      [owner, 200],
      [admin, 200],
      [manager, 200],
      [operator, 403],
      [viewer, 403],
    ]) {
      const res = await request(app)
        .get(`/api/v1/workspaces/${ws}/members`)
        .set(authHeaders(user.cookies, ws));
      expect(res.status).toBe(expected);
    }
  });

  it('remove member: Owner + Admin only', async () => {
    const { owner, admin, manager, operator, viewer, ws } = await seedRoles();
    const victim = await inviteAndJoin(app, owner, ws, { email: 'victim@example.ma', role: 'viewer' });
    const denied = await request(app)
      .delete(`/api/v1/workspaces/${ws}/members/${victim.user.id}`)
      .set(authHeaders(operator.cookies, ws));
    expect(denied.status).toBe(403);
    const deniedMgr = await request(app)
      .delete(`/api/v1/workspaces/${ws}/members/${victim.user.id}`)
      .set(authHeaders(manager.cookies, ws));
    expect(deniedMgr.status).toBe(403);
    const ok = await request(app)
      .delete(`/api/v1/workspaces/${ws}/members/${victim.user.id}`)
      .set(authHeaders(admin.cookies, ws));
    expect(ok.status).toBe(200);
    expect(viewer.user.id).toBeDefined();
  });
});

describe('permissions: stores', () => {
  it('create store: Owner/Admin only (ARCH §6.3 matrix: Manage stores = Owner/Admin); Manager/Operator/Viewer → 403', async () => {
    const { owner, admin, manager, operator, viewer, ws } = await seedRoles();
    let n = 0;
    for (const [user, expected] of [
      [owner, 201],
      [admin, 201],
      [manager, 403],
      [operator, 403],
      [viewer, 403],
    ]) {
      n += 1;
      const res = await request(app)
        .post('/api/v1/stores')
        .set(authHeaders(user.cookies, ws))
        .send({ name: `Store ${n}` });
      expect(res.status).toBe(expected);
    }
  });

  it('read stores: every role can read (Viewer is read-only, not blind)', async () => {
    const { owner, admin, manager, operator, viewer, ws } = await seedRoles();
    await request(app).post('/api/v1/stores').set(authHeaders(owner.cookies, ws)).send({ name: 'Readable' });
    for (const user of [owner, admin, manager, operator, viewer]) {
      const res = await request(app).get('/api/v1/stores').set(authHeaders(user.cookies, ws));
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(1);
    }
  });

  it('delete store: Owner/Admin only; Manager → 403', async () => {
    const { owner, admin, manager, operator, viewer, ws } = await seedRoles();
    const mk = async (name) => {
      const r = await request(app).post('/api/v1/stores').set(authHeaders(owner.cookies, ws)).send({ name });
      return r.body.data.store.id;
    };
    const id1 = await mk('Del 1');
    const denied = await request(app).delete(`/api/v1/stores/${id1}`).set(authHeaders(manager.cookies, ws));
    expect(denied.status).toBe(403);
    const deniedOp = await request(app)
      .delete(`/api/v1/stores/${id1}`)
      .set(authHeaders(operator.cookies, ws));
    expect(deniedOp.status).toBe(403);
    const ok = await request(app).delete(`/api/v1/stores/${id1}`).set(authHeaders(admin.cookies, ws));
    expect(ok.status).toBe(200);
    const id2 = await mk('Del 2');
    const okOwner = await request(app).delete(`/api/v1/stores/${id2}`).set(authHeaders(owner.cookies, ws));
    expect(okOwner.status).toBe(200);
    expect(viewer.user.id).toBeDefined();
  });
});

describe('permissions: audit logs', () => {
  it('audit logs: Owner/Admin only; Manager/Operator/Viewer → 403', async () => {
    const { owner, admin, manager, operator, viewer, ws } = await seedRoles();
    for (const [user, expected] of [
      [owner, 200],
      [admin, 200],
      [manager, 403],
      [operator, 403],
      [viewer, 403],
    ]) {
      const res = await request(app).get('/api/v1/audit-logs').set(authHeaders(user.cookies, ws));
      expect(res.status).toBe(expected);
    }
  });
});
