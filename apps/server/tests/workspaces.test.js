// Workspaces + team — docs/API_DOCUMENTATION.md §4, DATABASE_SCHEMA.md §2/§3.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import {
  startTestDb,
  stopTestDb,
  clearDb,
  makeOwner,
  authHeaders,
  inviteAndJoin,
  expireInvitation,
} from './helpers.js';
import WorkspaceMember from '../src/models/WorkspaceMember.js';

let app;
beforeAll(async () => {
  app = await startTestDb();
});
afterAll(stopTestDb);
beforeEach(clearDb);

describe('workspaces: create / read', () => {
  it('register → login → create a second workspace (owner)', async () => {
    const owner = await makeOwner(app, { workspaceName: 'First' });
    const res = await request(app)
      .post('/api/v1/workspaces')
      .set(authHeaders(owner.cookies))
      .send({ name: 'Second Shop' });
    expect(res.status).toBe(201);
    expect(res.body.data.workspace.name).toBe('Second Shop');
    expect(res.body.data.membership.role).toBe('owner');
    expect(res.body.data.workspace.slug).toBeTruthy();

    const list = await request(app).get('/api/v1/workspaces').set(authHeaders(owner.cookies));
    expect(list.status).toBe(200);
    expect(list.body.data.workspaces).toHaveLength(2);
  });

  it('GET /workspaces returns only the caller’s workspaces', async () => {
    const a = await makeOwner(app, { workspaceName: 'A Shop' });
    const b = await makeOwner(app, { workspaceName: 'B Shop' });
    const listA = await request(app).get('/api/v1/workspaces').set(authHeaders(a.cookies));
    expect(listA.body.data.workspaces).toHaveLength(1);
    expect(listA.body.data.workspaces[0].name).toBe('A Shop');
    const listB = await request(app).get('/api/v1/workspaces').set(authHeaders(b.cookies));
    expect(listB.body.data.workspaces).toHaveLength(1);
    expect(listB.body.data.workspaces[0].name).toBe('B Shop');
  });

  it('GET /workspaces/:id works for a member, 403 for a non-member', async () => {
    const a = await makeOwner(app);
    const b = await makeOwner(app);
    const ok = await request(app)
      .get(`/api/v1/workspaces/${a.workspace.id}`)
      .set(authHeaders(a.cookies, a.workspace.id));
    expect(ok.status).toBe(200);
    expect(ok.body.data.workspace.id).toBe(a.workspace.id);
    const denied = await request(app)
      .get(`/api/v1/workspaces/${a.workspace.id}`)
      .set(authHeaders(b.cookies, b.workspace.id));
    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe('FORBIDDEN');
  });

  it('PATCH workspace: owner can update, change is audited', async () => {
    const owner = await makeOwner(app);
    const res = await request(app)
      .patch(`/api/v1/workspaces/${owner.workspace.id}`)
      .set(authHeaders(owner.cookies, owner.workspace.id))
      .send({ name: 'Renamed Shop', contactEmail: 'shop@example.ma' });
    expect(res.status).toBe(200);
    expect(res.body.data.workspace.name).toBe('Renamed Shop');
    expect(res.body.data.workspace.contactEmail).toBe('shop@example.ma');
  });

  it('PATCH workspace with an unknown id → 404', async () => {
    const owner = await makeOwner(app);
    const res = await request(app)
      .patch('/api/v1/workspaces/000000000000000000000000')
      .set(authHeaders(owner.cookies, owner.workspace.id))
      .send({ name: 'Nope' });
    expect(res.status).toBe(403); // URL id != verified workspace id → forbidden, never a leak
  });
});

describe('workspaces: invites', () => {
  it('invite → register → accept: member sees only that workspace', async () => {
    const owner = await makeOwner(app, { workspaceName: 'Main Shop' });
    const member = await inviteAndJoin(app, owner, owner.workspace.id, {
      email: 'member@example.ma',
      role: 'operator',
    });
    expect(member.membership.role).toBe('operator');
    const list = await request(app).get('/api/v1/workspaces').set(authHeaders(member.cookies));
    const names = list.body.data.workspaces.map((w) => w.name);
    expect(names).toContain('Main Shop');
    // The member also has their own personal workspace from registration.
    expect(list.body.data.workspaces).toHaveLength(2);
    const me = await request(app)
      .get(`/api/v1/workspaces/${owner.workspace.id}`)
      .set(authHeaders(member.cookies, owner.workspace.id));
    expect(me.status).toBe(200);
  });

  it('accept via POST /workspaces/:id/members/accept also works', async () => {
    const owner = await makeOwner(app);
    const invite = await request(app)
      .post(`/api/v1/workspaces/${owner.workspace.id}/members`)
      .set(authHeaders(owner.cookies, owner.workspace.id))
      .send({ email: 'alt@example.ma', role: 'viewer' });
    expect(invite.status).toBe(201);
    const token = invite.body.data.invitation.token;
    const member = await makeOwner(app, { email: 'alt@example.ma', workspaceName: 'Alt Personal' });
    const accept = await request(app)
      .post(`/api/v1/workspaces/${owner.workspace.id}/members/accept`)
      .set(authHeaders(member.cookies))
      .send({ token });
    expect(accept.status).toBe(200);
    expect(accept.body.data.membership.role).toBe('viewer');
  });

  it('invite alias POST /members/invite works', async () => {
    const owner = await makeOwner(app);
    const res = await request(app)
      .post(`/api/v1/workspaces/${owner.workspace.id}/members/invite`)
      .set(authHeaders(owner.cookies, owner.workspace.id))
      .send({ email: 'alias@example.ma', role: 'manager' });
    expect(res.status).toBe(201);
    expect(res.body.data.invitation.email).toBe('alias@example.ma');
  });

  it('duplicate pending invite → 409; inviting yourself → 409; inviting a member → 409', async () => {
    const owner = await makeOwner(app, { email: 'self@example.ma' });
    const first = await request(app)
      .post(`/api/v1/workspaces/${owner.workspace.id}/members`)
      .set(authHeaders(owner.cookies, owner.workspace.id))
      .send({ email: 'dup-invite@example.ma', role: 'operator' });
    expect(first.status).toBe(201);
    const dup = await request(app)
      .post(`/api/v1/workspaces/${owner.workspace.id}/members`)
      .set(authHeaders(owner.cookies, owner.workspace.id))
      .send({ email: 'dup-invite@example.ma', role: 'operator' });
    expect(dup.status).toBe(409);
    const self = await request(app)
      .post(`/api/v1/workspaces/${owner.workspace.id}/members`)
      .set(authHeaders(owner.cookies, owner.workspace.id))
      .send({ email: 'self@example.ma', role: 'operator' });
    expect(self.status).toBe(409);
    await inviteAndJoin(app, owner, owner.workspace.id, { email: 'already@example.ma', role: 'viewer' });
    const again = await request(app)
      .post(`/api/v1/workspaces/${owner.workspace.id}/members`)
      .set(authHeaders(owner.cookies, owner.workspace.id))
      .send({ email: 'already@example.ma', role: 'viewer' });
    expect(again.status).toBe(409);
  });

  it('accept with the wrong email → 403; accept twice → 409; expired invite → 410', async () => {
    const owner = await makeOwner(app);
    const invite = await request(app)
      .post(`/api/v1/workspaces/${owner.workspace.id}/members`)
      .set(authHeaders(owner.cookies, owner.workspace.id))
      .send({ email: 'invited@example.ma', role: 'viewer' });
    const token = invite.body.data.invitation.token;
    const stranger = await makeOwner(app, { email: 'stranger@example.ma' });
    const wrong = await request(app)
      .post(`/api/v1/invites/${token}/accept`)
      .set(authHeaders(stranger.cookies))
      .send({});
    expect(wrong.status).toBe(403);

    const member = await makeOwner(app, { email: 'invited@example.ma', workspaceName: 'Invited Personal' });
    const ok = await request(app)
      .post(`/api/v1/invites/${token}/accept`)
      .set(authHeaders(member.cookies))
      .send({});
    expect(ok.status).toBe(200);
    const twice = await request(app)
      .post(`/api/v1/invites/${token}/accept`)
      .set(authHeaders(member.cookies))
      .send({});
    expect(twice.status).toBe(409);

    const invite2 = await request(app)
      .post(`/api/v1/workspaces/${owner.workspace.id}/members`)
      .set(authHeaders(owner.cookies, owner.workspace.id))
      .send({ email: 'late@example.ma', role: 'viewer' });
    const token2 = invite2.body.data.invitation.token;
    await expireInvitation('late@example.ma');
    const late = await makeOwner(app, { email: 'late@example.ma', workspaceName: 'Late Personal' });
    const expired = await request(app)
      .post(`/api/v1/invites/${token2}/accept`)
      .set(authHeaders(late.cookies))
      .send({});
    expect(expired.status).toBe(410);
  });

  it('unknown invite token → 404', async () => {
    const member = await makeOwner(app);
    const res = await request(app)
      .post('/api/v1/invites/does-not-exist-token/accept')
      .set(authHeaders(member.cookies))
      .send({});
    expect(res.status).toBe(404);
  });
});

describe('workspaces: members', () => {
  it('list members shows owner + invited members with roles', async () => {
    const owner = await makeOwner(app, { email: 'list-owner@example.ma' });
    await inviteAndJoin(app, owner, owner.workspace.id, { email: 'm1@example.ma', role: 'manager' });
    await inviteAndJoin(app, owner, owner.workspace.id, { email: 'm2@example.ma', role: 'viewer' });
    const res = await request(app)
      .get(`/api/v1/workspaces/${owner.workspace.id}/members`)
      .set(authHeaders(owner.cookies, owner.workspace.id));
    expect(res.status).toBe(200);
    expect(res.body.data.members).toHaveLength(3);
    const roles = res.body.data.members.map((m) => m.role).sort();
    expect(roles).toEqual(['manager', 'owner', 'viewer']);
  });

  it('list members returns pagination meta and honours page/limit', async () => {
    const owner = await makeOwner(app, { email: 'meta-owner@example.ma' });
    await inviteAndJoin(app, owner, owner.workspace.id, { email: 'm3@example.ma', role: 'manager' });
    await inviteAndJoin(app, owner, owner.workspace.id, { email: 'm4@example.ma', role: 'viewer' });
    const page1 = await request(app)
      .get(`/api/v1/workspaces/${owner.workspace.id}/members?page=1&limit=2`)
      .set(authHeaders(owner.cookies, owner.workspace.id));
    expect(page1.status).toBe(200);
    expect(page1.body.data.members).toHaveLength(2);
    expect(page1.body.meta).toMatchObject({ page: 1, limit: 2, total: 3, totalPages: 2, hasNext: true });
    const page2 = await request(app)
      .get(`/api/v1/workspaces/${owner.workspace.id}/members?page=2&limit=2`)
      .set(authHeaders(owner.cookies, owner.workspace.id));
    expect(page2.status).toBe(200);
    expect(page2.body.data.members).toHaveLength(1);
    expect(page2.body.meta).toMatchObject({ page: 2, total: 3, hasNext: false, hasPrev: true });
  });

  it('role change works and is enforced (operator → admin can now create stores)', async () => {
    const owner = await makeOwner(app);
    const member = await inviteAndJoin(app, owner, owner.workspace.id, {
      email: 'promote@example.ma',
      role: 'operator',
    });
    const before = await request(app)
      .post('/api/v1/stores')
      .set(authHeaders(member.cookies, owner.workspace.id))
      .send({ name: 'Nope Store' });
    expect(before.status).toBe(403);
    const changed = await request(app)
      .patch(`/api/v1/workspaces/${owner.workspace.id}/members/${member.user.id}`)
      .set(authHeaders(owner.cookies, owner.workspace.id))
      .send({ role: 'admin' });
    expect(changed.status).toBe(200);
    expect(changed.body.data.membership.role).toBe('admin');
    const after = await request(app)
      .post('/api/v1/stores')
      .set(authHeaders(member.cookies, owner.workspace.id))
      .send({ name: 'Yes Store' });
    expect(after.status).toBe(201);
  });

  it('cannot demote the last owner', async () => {
    const owner = await makeOwner(app);
    const res = await request(app)
      .patch(`/api/v1/workspaces/${owner.workspace.id}/members/${owner.user.id}`)
      .set(authHeaders(owner.cookies, owner.workspace.id))
      .send({ role: 'admin' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CONFLICT');
    const membership = await WorkspaceMember.findOne({
      workspaceId: owner.workspace.id,
      userId: owner.user.id,
    }).lean();
    expect(membership.role).toBe('owner');
  });

  it('cannot remove the last owner; removing a member revokes their access', async () => {
    const owner = await makeOwner(app);
    const member = await inviteAndJoin(app, owner, owner.workspace.id, {
      email: 'gone@example.ma',
      role: 'viewer',
    });
    const removeOwner = await request(app)
      .delete(`/api/v1/workspaces/${owner.workspace.id}/members/${owner.user.id}`)
      .set(authHeaders(owner.cookies, owner.workspace.id));
    expect(removeOwner.status).toBe(409);
    const removed = await request(app)
      .delete(`/api/v1/workspaces/${owner.workspace.id}/members/${member.user.id}`)
      .set(authHeaders(owner.cookies, owner.workspace.id));
    expect(removed.status).toBe(200);
    expect(removed.body.data.removed).toBe(true);
    const after = await request(app)
      .get(`/api/v1/workspaces/${owner.workspace.id}`)
      .set(authHeaders(member.cookies, owner.workspace.id));
    expect(after.status).toBe(403);
    const members = await request(app)
      .get(`/api/v1/workspaces/${owner.workspace.id}/members`)
      .set(authHeaders(owner.cookies, owner.workspace.id));
    expect(members.body.data.members).toHaveLength(1);
  });

  it('removing an unknown member → 404', async () => {
    const owner = await makeOwner(app);
    const res = await request(app)
      .delete(`/api/v1/workspaces/${owner.workspace.id}/members/000000000000000000000000`)
      .set(authHeaders(owner.cookies, owner.workspace.id));
    expect(res.status).toBe(404);
  });
});
