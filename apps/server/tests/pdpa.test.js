// PDPA export + deletion — Phase 6 task 6.4 (Morocco Law 09-08).
// Export must contain ONLY the requesting workspace's data; deletion must
// remove/anonymise personal data and block further access to the workspace.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { startTestDb, stopTestDb, clearDb, makeOwner, authHeaders, inviteAndJoin } from './helpers.js';
import { seedCatalog, makeOrder, orderPayload } from './phase2-helpers.js';
import AuditLog from '../src/models/AuditLog.js';
import Customer from '../src/models/Customer.js';
import Order from '../src/models/Order.js';
import User from '../src/models/User.js';
import Workspace from '../src/models/Workspace.js';
import WorkspaceMember from '../src/models/WorkspaceMember.js';

let app;
beforeAll(async () => {
  app = await startTestDb();
});
afterAll(stopTestDb);
beforeEach(clearDb);

async function seedWorkspaceData(owner, workspaceId, customerOverrides = {}) {
  const { product, variants } = await seedCatalog(app, owner, workspaceId);
  const order = await makeOrder(app, owner, workspaceId, {
    items: orderPayload(variants[0].id, 2),
    customer: {
      name: 'Fatima Zahra',
      phone: '0612345678',
      city: 'Casablanca',
      address: '12 Rue Moussa Bnou Noussair',
      ...customerOverrides,
    },
  });
  const customer = await Customer.findOne({ workspaceId }).lean();
  return { product, variants, order, customer };
}

describe('PDPA export', () => {
  it('exports only the requesting workspace data, with an audit entry, and never secrets', async () => {
    const a = await makeOwner(app, { workspaceName: 'Shop A' });
    const b = await makeOwner(app, { workspaceName: 'Shop B' });
    const seededA = await seedWorkspaceData(a, a.workspace.id);
    // B's customer has a different phone/name so the export's isolation
    // can be proven on personal data, not just on counts.
    const seededB = await seedWorkspaceData(b, b.workspace.id, {
      name: 'Youssef El Amrani',
      phone: '0666777888',
      city: 'Rabat',
      address: '5 Avenue Annakhil',
    });

    const res = await request(app).get('/api/v1/pdpa/export').set(authHeaders(a.cookies, a.workspace.id));
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/application\/json/);
    const bundle = JSON.parse(res.text);
    expect(bundle.format).toBe('cod-commerce-os-workspace-export/1');
    expect(bundle.workspace.id).toBe(a.workspace.id);
    expect(bundle.workspace.name).toBe('Shop A');

    // Only A's data: one order, one customer; B's order/customer absent.
    // (Order numbers restart per workspace — both are CMD-000001 — so
    // isolation is proven on the order _id and the customer phone.)
    expect(bundle.counts.orders).toBe(1);
    expect(bundle.data.orders).toHaveLength(1);
    expect(bundle.data.orders[0].orderNumber).toBe(seededA.order.orderNumber);
    expect(bundle.data.orders.map((o) => String(o._id))).not.toContain(String(seededB.order.id));
    expect(bundle.data.customers).toHaveLength(1);
    expect(bundle.data.customers[0].phone).toBe(seededA.customer.phone);
    expect(JSON.stringify(bundle)).not.toContain(seededB.customer.phone);
    expect(bundle.data.products).toHaveLength(1);
    expect(bundle.counts.workspaceMembers).toBe(1);
    expect(bundle.data.workspaceMembers[0].user.email).toBe(a.user.email);

    // No secrets anywhere in the bundle.
    const text = JSON.stringify(bundle);
    expect(text).not.toContain('passwordHash');
    expect(text).not.toContain('refreshTokens');
    expect(text).not.toContain('credentialsCiphertext');
    expect(text).not.toContain('tokenHash');

    // Audit entry recorded for the export.
    const audit = await AuditLog.findOne({ workspaceId: a.workspace.id, action: 'pdpa.export' }).lean();
    expect(audit).not.toBeNull();
    expect(audit.actorEmail).toBe(a.user.email);
  });

  it('member of B gets 403 for workspace A export; a viewer gets 403 too', async () => {
    const a = await makeOwner(app, { workspaceName: 'Shop A' });
    const b = await makeOwner(app, { workspaceName: 'Shop B' });
    const resB = await request(app).get('/api/v1/pdpa/export').set(authHeaders(b.cookies, a.workspace.id));
    expect(resB.status).toBe(403);

    const viewer = await inviteAndJoin(app, a, a.workspace.id, {
      email: `viewer-${Date.now()}@example.ma`,
      role: 'viewer',
    });
    const resViewer = await request(app)
      .get('/api/v1/pdpa/export')
      .set(authHeaders(viewer.cookies, a.workspace.id));
    expect(resViewer.status).toBe(403);
  });

  it('orders/customers CSV exports contain only this workspace rows', async () => {
    const a = await makeOwner(app, { workspaceName: 'Shop A' });
    const b = await makeOwner(app, { workspaceName: 'Shop B' });
    const seededA = await seedWorkspaceData(a, a.workspace.id);
    await seedWorkspaceData(b, b.workspace.id);

    const ordersCsv = await request(app)
      .get('/api/v1/pdpa/export/orders.csv')
      .set(authHeaders(a.cookies, a.workspace.id));
    expect(ordersCsv.status).toBe(200);
    expect(ordersCsv.headers['content-type']).toMatch(/text\/csv/);
    expect(ordersCsv.text).toContain(seededA.order.orderNumber);
    expect(ordersCsv.text.split('\n')[0]).toContain('orderNumber');

    const customersCsv = await request(app)
      .get('/api/v1/pdpa/export/customers.csv')
      .set(authHeaders(a.cookies, a.workspace.id));
    expect(customersCsv.status).toBe(200);
    expect(customersCsv.text).toContain(seededA.customer.phone);
    expect(customersCsv.text.split('\n')[0]).toContain('firstName');
  });
});

describe('PDPA workspace deletion', () => {
  it('wrong confirmation name is a 400 and deletes nothing', async () => {
    const a = await makeOwner(app, { workspaceName: 'Shop A' });
    await seedWorkspaceData(a, a.workspace.id);
    const res = await request(app)
      .post('/api/v1/pdpa/workspace/delete')
      .set(authHeaders(a.cookies, a.workspace.id))
      .send({ workspaceName: 'Wrong Name' });
    expect(res.status).toBe(400);
    expect(await Workspace.countDocuments({ _id: a.workspace.id })).toBe(1);
    expect(await Order.countDocuments({ workspaceId: a.workspace.id })).toBe(1);
  });

  it('owner deletion removes personal data, anonymises the audit trail, and blocks further access', async () => {
    const a = await makeOwner(app, { workspaceName: 'Shop A' });
    const b = await makeOwner(app, { workspaceName: 'Shop B' });
    await seedWorkspaceData(a, a.workspace.id);
    await seedWorkspaceData(b, b.workspace.id);

    const res = await request(app)
      .post('/api/v1/pdpa/workspace/delete')
      .set(authHeaders(a.cookies, a.workspace.id))
      .send({ workspaceName: 'Shop A' });
    expect(res.status).toBe(200);
    expect(res.body.data.deleted).toBe(true);
    expect(res.body.data.deletedCounts.orders).toBe(1);
    expect(res.body.data.deletedCounts.customers).toBe(1);

    // Workspace + all its data gone; B untouched.
    expect(await Workspace.countDocuments({ _id: a.workspace.id })).toBe(0);
    expect(await Order.countDocuments({ workspaceId: a.workspace.id })).toBe(0);
    expect(await Customer.countDocuments({ workspaceId: a.workspace.id })).toBe(0);
    expect(await WorkspaceMember.countDocuments({ workspaceId: a.workspace.id })).toBe(0);
    expect(await Order.countDocuments({ workspaceId: b.workspace.id })).toBe(1);

    // Audit trail retained but anonymised: no name, email, IP or payload.
    const logs = await AuditLog.find({ workspaceId: a.workspace.id }).lean();
    expect(logs.length).toBeGreaterThan(0);
    for (const log of logs) {
      expect(log.actorName).toBe('[deleted]');
      expect(log.actorEmail).toBe('[deleted]');
      expect(log.ip).toBe('');
      // Every pre-deletion row is scrubbed to {}; the completion row
      // (written after anonymisation) keeps only the deletion counts —
      // collection names + numbers, no personal data.
      if (log.action === 'pdpa.deletion_completed') {
        expect(log.after.deletedCounts.orders).toBe(1);
      } else {
        expect(log.before).toEqual({});
        expect(log.after).toEqual({});
      }
    }
    expect(logs.map((l) => l.action)).toContain('pdpa.deletion_completed');
    expect(JSON.stringify(logs)).not.toContain(a.user.email);
    expect(JSON.stringify(logs)).not.toContain('Fatima');

    // Further access blocked: the membership is gone, so the workspace
    // scope middleware answers 403 (never data).
    const after = await request(app).get('/api/v1/orders').set(authHeaders(a.cookies, a.workspace.id));
    expect(after.status).toBe(403);
    const list = await request(app).get('/api/v1/workspaces').set(authHeaders(a.cookies));
    expect(list.body.data.workspaces.map((w) => w.id)).not.toContain(a.workspace.id);
  });

  it('a non-owner member cannot delete the workspace', async () => {
    const a = await makeOwner(app, { workspaceName: 'Shop A' });
    const admin = await inviteAndJoin(app, a, a.workspace.id, {
      email: `admin-${Date.now()}@example.ma`,
      role: 'admin',
    });
    const res = await request(app)
      .post('/api/v1/pdpa/workspace/delete')
      .set(authHeaders(admin.cookies, a.workspace.id))
      .send({ workspaceName: 'Shop A' });
    expect(res.status).toBe(403);
    expect(await Workspace.countDocuments({ _id: a.workspace.id })).toBe(1);
  });
});

describe('PDPA account deletion', () => {
  it('wrong email is a 400 and deletes nothing', async () => {
    const a = await makeOwner(app, { workspaceName: 'Shop A' });
    const res = await request(app)
      .post('/api/v1/pdpa/account/delete')
      .set(authHeaders(a.cookies))
      .send({ email: 'someone-else@example.ma' });
    expect(res.status).toBe(400);
    expect(await User.countDocuments({ _id: a.user.id })).toBe(1);
  });

  it('deletes the account, its owned workspaces and data, and revokes sessions', async () => {
    const a = await makeOwner(app, { workspaceName: 'Shop A' });
    const b = await makeOwner(app, { workspaceName: 'Shop B' });
    await seedWorkspaceData(a, a.workspace.id);
    await seedWorkspaceData(b, b.workspace.id);
    // A is also a member of B's workspace (not owner) — that membership
    // must be removed, but B's workspace and data must survive. Invite
    // the EXISTING user A, then accept with A's own session.
    const inviteRes = await request(app)
      .post(`/api/v1/workspaces/${b.workspace.id}/members`)
      .set(authHeaders(b.cookies, b.workspace.id))
      .send({ email: a.user.email, role: 'operator' });
    expect(inviteRes.status).toBe(201);
    const acceptRes = await request(app)
      .post(`/api/v1/invites/${inviteRes.body.data.invitation.token}/accept`)
      .set(authHeaders(a.cookies))
      .send({});
    expect(acceptRes.status).toBe(200);
    expect(acceptRes.body.data.membership.workspaceId).toBe(b.workspace.id);

    const res = await request(app)
      .post('/api/v1/pdpa/account/delete')
      .set(authHeaders(a.cookies))
      .send({ email: a.user.email });
    expect(res.status).toBe(200);
    expect(res.body.data.deleted).toBe(true);
    expect(res.body.data.deletedWorkspaces).toHaveLength(1);
    expect(res.body.data.deletedWorkspaces[0].workspaceName).toBe('Shop A');

    expect(await User.countDocuments({ _id: a.user.id })).toBe(0);
    expect(await Workspace.countDocuments({ _id: a.workspace.id })).toBe(0);
    expect(await Order.countDocuments({ workspaceId: a.workspace.id })).toBe(0);
    expect(await WorkspaceMember.countDocuments({ userId: a.user.id })).toBe(0);
    // B's workspace, data and owner survive; only A's membership is gone.
    expect(await Workspace.countDocuments({ _id: b.workspace.id })).toBe(1);
    expect(await Order.countDocuments({ workspaceId: b.workspace.id })).toBe(1);
    expect(await User.countDocuments({ _id: b.user.id })).toBe(1);

    // The account-deletion audit row exists and is anonymised.
    const audit = await AuditLog.findOne({ action: 'account.deleted' }).lean();
    expect(audit).not.toBeNull();
    expect(audit.actorEmail).toBe('[deleted]');
    expect(JSON.stringify(audit)).not.toContain(a.user.email);

    // Sessions revoked: the old cookies no longer authenticate.
    const me = await request(app).get('/api/v1/auth/me').set(authHeaders(a.cookies));
    expect(me.status).toBe(401);
  });
});
