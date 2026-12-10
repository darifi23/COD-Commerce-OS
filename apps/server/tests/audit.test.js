// Audit logging — task 1.9, DATABASE_SCHEMA.md §23.
// Every sensitive action writes a row: actor, workspace, action, entity.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { startTestDb, stopTestDb, clearDb, makeOwner, login, authHeaders, inviteAndJoin } from './helpers.js';
import { seedCatalog, makeOrder, orderPayload } from './phase2-helpers.js';
import AuditLog from '../src/models/AuditLog.js';
import { writeAudit } from '../src/utils/audit.js';

let app;
beforeAll(async () => {
  app = await startTestDb();
});
afterAll(stopTestDb);
beforeEach(clearDb);

async function actionsFor(workspaceId) {
  const rows = await AuditLog.find({ workspaceId }).sort({ createdAt: 1 }).lean();
  return rows.map((r) => r.action);
}

describe('audit log', () => {
  it('register + workspace create are audited with actor + workspace', async () => {
    const owner = await makeOwner(app, { email: 'audit-reg@example.ma' });
    const rows = await AuditLog.find({ workspaceId: owner.workspace.id }).lean();
    const actions = rows.map((r) => r.action);
    expect(actions).toContain('auth.register');
    expect(actions).toContain('workspace.created');
    const reg = rows.find((r) => r.action === 'auth.register');
    expect(reg.actorId.toString()).toBe(owner.user.id);
    expect(reg.actorEmail).toBe('audit-reg@example.ma');
    expect(reg.entityType).toBe('User');
  });

  it('login and logout are audited', async () => {
    const owner = await makeOwner(app, { email: 'audit-login@example.ma' });
    await login(app, 'audit-login@example.ma', 'Password123');
    await request(app).post('/api/v1/auth/logout').set(authHeaders(owner.cookies));
    const rows = await AuditLog.find({ action: { $in: ['auth.login', 'auth.logout'] } }).lean();
    expect(rows.map((r) => r.action)).toContain('auth.login');
    expect(rows.map((r) => r.action)).toContain('auth.logout');
  });

  it('password reset is audited', async () => {
    await makeOwner(app, { email: 'audit-reset@example.ma' });
    const forgot = await request(app)
      .post('/api/v1/auth/forgot-password')
      .send({ email: 'audit-reset@example.ma' });
    await request(app)
      .post('/api/v1/auth/reset-password')
      .send({ token: forgot.body.data.resetToken, newPassword: 'NewPass123' });
    const rows = await AuditLog.find({ action: 'auth.password_reset' }).lean();
    expect(rows).toHaveLength(1);
    expect(rows[0].actorEmail).toBe('audit-reset@example.ma');
  });

  it('invite / accept / role change / remove are audited with before/after', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    const member = await inviteAndJoin(app, owner, ws, { email: 'audit-m@example.ma', role: 'operator' });
    let actions = await actionsFor(ws);
    expect(actions).toContain('team.invite_sent');
    expect(actions).toContain('team.invite_accepted');

    await request(app)
      .patch(`/api/v1/workspaces/${ws}/members/${member.user.id}`)
      .set(authHeaders(owner.cookies, ws))
      .send({ role: 'manager' });
    const roleRow = await AuditLog.findOne({ workspaceId: ws, action: 'team.role_changed' }).lean();
    expect(roleRow).toBeTruthy();
    expect(roleRow.before.role).toBe('operator');
    expect(roleRow.after.role).toBe('manager');
    expect(roleRow.actorId.toString()).toBe(owner.user.id);

    await request(app)
      .delete(`/api/v1/workspaces/${ws}/members/${member.user.id}`)
      .set(authHeaders(owner.cookies, ws));
    actions = await actionsFor(ws);
    expect(actions).toContain('team.member_removed');
  });

  it('workspace update and store create are audited', async () => {
    const owner = await makeOwner(app);
    const ws = owner.workspace.id;
    await request(app)
      .patch(`/api/v1/workspaces/${ws}`)
      .set(authHeaders(owner.cookies, ws))
      .send({ name: 'Audited Rename' });
    await request(app)
      .post('/api/v1/stores')
      .set(authHeaders(owner.cookies, ws))
      .send({ name: 'Audited Store' });
    const actions = await actionsFor(ws);
    expect(actions).toContain('workspace.updated');
    expect(actions).toContain('store.created');
  });

  it('GET /audit-logs returns only the caller’s workspace rows', async () => {
    const a = await makeOwner(app, { workspaceName: 'Audit A' });
    const b = await makeOwner(app, { workspaceName: 'Audit B' });
    const res = await request(app).get('/api/v1/audit-logs').set(authHeaders(a.cookies, a.workspace.id));
    expect(res.status).toBe(200);
    expect(res.body.data.logs.length).toBeGreaterThan(0);
    for (const log of res.body.data.logs) {
      expect(log.workspaceId).toBe(a.workspace.id);
    }
    expect(res.body.meta.total).toBe(res.body.data.logs.length);
    expect(b.workspace.id).toBeDefined();
  });

  it('audit rows never contain passwords or tokens', async () => {
    const owner = await makeOwner(app, { email: 'audit-clean@example.ma' });
    const rows = await AuditLog.find({ workspaceId: owner.workspace.id }).lean();
    const blob = JSON.stringify(rows);
    expect(blob).not.toContain('Password123');
    expect(blob).not.toContain('passwordHash');
    expect(blob).not.toContain('tokenHash');
  });

  it('bulk actions and CSV export write audit rows (entityId is required)', async () => {
    // Regression: bulk/export used to pass entityId: '' — Mongoose rejects
    // an empty required string, so the operation succeeded but the audit
    // row was silently lost. Both rows are keyed to the workspace because
    // a bulk/export covers many orders, not one.
    const owner = await makeOwner(app, { email: 'audit-bulk@example.ma' });
    const ws = owner.workspace.id;
    const { store, variants } = await seedCatalog(app, owner, ws);
    const order = await makeOrder(app, owner, ws, {
      storeId: store.id,
      items: orderPayload(variants[0].id, 1),
    });
    const bulk = await request(app)
      .post('/api/v1/orders/bulk')
      .set(authHeaders(owner.cookies, ws))
      .send({ action: 'confirm', orderIds: [order.id] });
    expect(bulk.status).toBe(200);
    const exported = await request(app).get('/api/v1/orders/export').set(authHeaders(owner.cookies, ws));
    expect(exported.status).toBe(200);
    const rows = await AuditLog.find({
      workspaceId: ws,
      action: { $in: ['order.bulk', 'order.exported'] },
    }).lean();
    expect(rows.map((r) => r.action).sort()).toEqual(['order.bulk', 'order.exported']);
    for (const row of rows) {
      expect(row.entityId).toBeTruthy();
      expect(row.entityId).toBe(ws);
    }
  });

  it('sendit actions are in the enum and persist (regression: rows were silently lost)', async () => {
    // Regression: integrationsService/senditService wrote
    // 'sendit.districts_sync_started' and 'sendit.test_parcel_created'
    // but neither was in the AuditLog action enum, so Mongoose rejected
    // the rows and writeAudit swallowed the error — the operations
    // succeeded but left no audit trail.
    const owner = await makeOwner(app, { email: 'audit-sendit@example.ma' });
    const ws = owner.workspace.id;
    const actor = { id: owner.user.id, name: owner.user.name, email: owner.user.email };
    await writeAudit({
      workspaceId: ws,
      actor,
      action: 'sendit.districts_sync_started',
      entityType: 'Integration',
      entityId: ws,
      after: { jobId: 'test-job' },
    });
    await writeAudit({
      workspaceId: ws,
      actor,
      action: 'sendit.test_parcel_created',
      entityType: 'Integration',
      entityId: ws,
      after: { code: 'TEST-1', isTest: true },
    });
    const rows = await AuditLog.find({
      workspaceId: ws,
      action: { $in: ['sendit.districts_sync_started', 'sendit.test_parcel_created'] },
    }).lean();
    expect(rows.map((r) => r.action).sort()).toEqual([
      'sendit.districts_sync_started',
      'sendit.test_parcel_created',
    ]);
  });
});
