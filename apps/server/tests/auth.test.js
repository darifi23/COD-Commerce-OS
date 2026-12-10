// Auth flows — docs/API_DOCUMENTATION.md §2, SECURITY.md, TESTING_STRATEGY.md (P0).
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { env } from '../src/config/env.js';
import {
  startTestDb,
  stopTestDb,
  clearDb,
  makeOwner,
  login,
  authHeaders,
  cookiesFrom,
  suspendUser,
} from './helpers.js';
import User from '../src/models/User.js';

let app;
beforeAll(async () => {
  app = await startTestDb();
});
afterAll(stopTestDb);
beforeEach(clearDb);

describe('auth: register', () => {
  it('register → creates user + workspace + owner membership, sets http-only cookies', async () => {
    const res = await request(app).post('/api/v1/auth/register').send({
      name: 'Abdelwahab Darifi',
      email: 'owner@example.ma',
      password: 'Password123',
      workspaceName: 'BaloBali',
    });
    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.user.email).toBe('owner@example.ma');
    expect(res.body.data.user.passwordHash).toBeUndefined();
    expect(res.body.data.workspace.name).toBe('BaloBali');
    expect(res.body.data.membership.role).toBe('owner');
    const setCookie = res.headers['set-cookie'].join(';');
    expect(setCookie).toContain('cco_token=');
    expect(setCookie).toContain('cco_refresh=');
    expect(setCookie).toContain('HttpOnly');
  });

  it('rejects duplicate email with 409 CONFLICT', async () => {
    await makeOwner(app, { email: 'dup@example.ma' });
    const res = await request(app).post('/api/v1/auth/register').send({
      name: 'Other',
      email: 'dup@example.ma',
      password: 'Password123',
      workspaceName: 'Other',
    });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CONFLICT');
  });

  it('rejects weak passwords (short, no digit, no letter)', async () => {
    for (const password of ['short', 'allletters', '12345678']) {
      const res = await request(app)
        .post('/api/v1/auth/register')
        .send({
          name: 'X',
          email: `weak-${password}@example.ma`,
          password,
          workspaceName: 'W',
        });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
  });

  it('rejects missing workspaceName', async () => {
    const res = await request(app).post('/api/v1/auth/register').send({
      name: 'X',
      email: 'x@example.ma',
      password: 'Password123',
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('stores only a bcrypt hash (cost >= 12), never the plaintext password', async () => {
    const owner = await makeOwner(app, { password: 'Password123' });
    const user = await User.findById(owner.user.id).select('+passwordHash').lean();
    expect(user.passwordHash).toMatch(/^\$2[ab]\$12\$/);
    expect(user.passwordHash).not.toContain('Password123');
  });
});

describe('auth: login / me / logout', () => {
  it('login → returns user + workspaces and sets cookies', async () => {
    const owner = await makeOwner(app, { email: 'login@example.ma' });
    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'login@example.ma', password: 'Password123' });
    expect(res.status).toBe(200);
    expect(res.body.data.user.id).toBe(owner.user.id);
    expect(res.body.data.workspaces).toHaveLength(1);
    expect(res.body.data.workspaces[0].role).toBe('owner');
  });

  it('wrong password → 401 with generic message (no enumeration)', async () => {
    await makeOwner(app, { email: 'victim@example.ma' });
    const wrongPass = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'victim@example.ma', password: 'WrongPass9' });
    const unknownEmail = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'nobody@example.ma', password: 'WrongPass9' });
    expect(wrongPass.status).toBe(401);
    expect(unknownEmail.status).toBe(401);
    expect(wrongPass.body.error.code).toBe('UNAUTHENTICATED');
    expect(unknownEmail.body.error.code).toBe('UNAUTHENTICATED');
    // Same message either way — the response must not reveal which failed.
    expect(wrongPass.body.error.message).toBe(unknownEmail.body.error.message);
  });

  it('suspended user cannot log in', async () => {
    const owner = await makeOwner(app, { email: 'susp@example.ma' });
    await suspendUser(owner.user.id);
    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'susp@example.ma', password: 'Password123' });
    expect(res.status).toBe(401);
  });

  it('GET /me requires auth and returns user + workspaces', async () => {
    const owner = await makeOwner(app);
    const res = await request(app).get('/api/v1/auth/me').set(authHeaders(owner.cookies, owner.workspace.id));
    expect(res.status).toBe(200);
    expect(res.body.data.user.id).toBe(owner.user.id);
    expect(res.body.data.workspaces).toHaveLength(1);
    expect(res.body.data.currentWorkspaceId).toBe(owner.workspace.id);
  });

  it('expired access token → 401 UNAUTHENTICATED', async () => {
    const owner = await makeOwner(app);
    const expired = jwt.sign({ sub: owner.user.id, sid: 'x', type: 'access' }, env.JWT_ACCESS_SECRET, {
      expiresIn: '-10s',
    });
    const res = await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${expired}`);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('Bearer fallback works for API clients', async () => {
    const owner = await makeOwner(app);
    const { cookies } = await login(app, owner.user.email, 'Password123');
    const res = await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${cookies.cco_token}`);
    expect(res.status).toBe(200);
  });

  it('logout revokes the refresh token (refresh after logout → 401)', async () => {
    const owner = await makeOwner(app);
    const logged = await login(app, owner.user.email, 'Password123');
    const out = await request(app).post('/api/v1/auth/logout').set(authHeaders(logged.cookies));
    expect(out.status).toBe(200);
    expect(out.body.data.revoked).toBe(true);
    const refresh = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', `cco_refresh=${logged.cookies.cco_refresh}`);
    expect(refresh.status).toBe(401);
  });
});

describe('auth: refresh rotation + reuse detection', () => {
  it('refresh rotates: new tokens work, old refresh token is rejected', async () => {
    const owner = await makeOwner(app);
    const logged = await login(app, owner.user.email, 'Password123');
    const first = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', `cco_refresh=${logged.cookies.cco_refresh}`);
    expect(first.status).toBe(200);
    expect(first.body.data.refreshed).toBe(true);
    const newCookies = cookiesFrom(first);
    expect(newCookies.cco_refresh).not.toBe(logged.cookies.cco_refresh);
    // New refresh token works.
    const second = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', `cco_refresh=${newCookies.cco_refresh}`);
    expect(second.status).toBe(200);
  });

  it('refresh-token reuse is detected and revokes the whole session family', async () => {
    const owner = await makeOwner(app);
    const logged = await login(app, owner.user.email, 'Password123');
    const first = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', `cco_refresh=${logged.cookies.cco_refresh}`);
    expect(first.status).toBe(200);
    const newCookies = cookiesFrom(first);
    // Attacker replays the OLD (already rotated) refresh token.
    const replay = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', `cco_refresh=${logged.cookies.cco_refresh}`);
    expect(replay.status).toBe(401);
    expect(replay.body.error.code).toBe('SESSION_REVOKED');
    // The legitimate new token is now dead too — the family was revoked.
    const after = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', `cco_refresh=${newCookies.cco_refresh}`);
    expect(after.status).toBe(401);
    // [FIX 6.1] The access token dies with the family too: before this
    // fix it stayed valid for up to 15 minutes after revocation (this
    // test used to assert GET /sessions returned 200 here). A revoked
    // session's access token must now be 401, and no sessions remain —
    // verified at the DB level, since no access token can authenticate
    // the sessions-list call any more.
    const sessions = await request(app)
      .get('/api/v1/auth/sessions')
      .set(authHeaders(cookiesFrom(first)));
    expect(sessions.status).toBe(401);
    expect(sessions.body.error.code).toBe('UNAUTHENTICATED');
    const user = await User.findById(owner.user.id).select('refreshTokens').lean();
    expect(user.refreshTokens.length).toBeGreaterThan(0);
    expect(user.refreshTokens.every((t) => t.revokedAt)).toBe(true);
  });

  it('refresh without a cookie → 401', async () => {
    const res = await request(app).post('/api/v1/auth/refresh');
    expect(res.status).toBe(401);
  });
});

describe('auth: password reset', () => {
  it('forgot-password returns the same message for known and unknown emails', async () => {
    await makeOwner(app, { email: 'known@example.ma' });
    const known = await request(app).post('/api/v1/auth/forgot-password').send({ email: 'known@example.ma' });
    const unknown = await request(app)
      .post('/api/v1/auth/forgot-password')
      .send({ email: 'unknown@example.ma' });
    expect(known.status).toBe(200);
    expect(unknown.status).toBe(200);
    expect(known.body.data.message).toBe(unknown.body.data.message);
    expect(unknown.body.data.resetToken).toBeUndefined();
  });

  it('reset works, then the token is single-use', async () => {
    const owner = await makeOwner(app, { email: 'reset@example.ma' });
    const forgot = await request(app)
      .post('/api/v1/auth/forgot-password')
      .send({ email: 'reset@example.ma' });
    expect(forgot.status).toBe(200);
    const token = forgot.body.data.resetToken;
    expect(typeof token).toBe('string');
    const reset = await request(app)
      .post('/api/v1/auth/reset-password')
      .send({ token, newPassword: 'NewPass123' });
    expect(reset.status).toBe(200);
    expect(reset.body.data.reset).toBe(true);
    // Token is single-use: replay fails.
    const replay = await request(app)
      .post('/api/v1/auth/reset-password')
      .send({ token, newPassword: 'OtherPass1' });
    expect(replay.status).toBe(400);
    // New password works, old one does not.
    const ok = await login(app, 'reset@example.ma', 'NewPass123');
    expect(ok.user.id).toBe(owner.user.id);
    const bad = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'reset@example.ma', password: 'Password123' });
    expect(bad.status).toBe(401);
  });

  it('reset revokes all sessions (old refresh token dies)', async () => {
    const owner = await makeOwner(app, { email: 'reset2@example.ma' });
    const logged = await login(app, 'reset2@example.ma', 'Password123');
    const forgot = await request(app)
      .post('/api/v1/auth/forgot-password')
      .send({ email: 'reset2@example.ma' });
    await request(app)
      .post('/api/v1/auth/reset-password')
      .send({ token: forgot.body.data.resetToken, newPassword: 'NewPass123' });
    const refresh = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', `cco_refresh=${logged.cookies.cco_refresh}`);
    expect(refresh.status).toBe(401);
    expect(owner.user.id).toBeDefined();
  });

  it('expired reset token is rejected', async () => {
    await makeOwner(app, { email: 'expired@example.ma' });
    const forgot = await request(app)
      .post('/api/v1/auth/forgot-password')
      .send({ email: 'expired@example.ma' });
    const token = forgot.body.data.resetToken;
    await User.updateOne(
      { email: 'expired@example.ma' },
      { $set: { passwordResetExpiresAt: new Date(Date.now() - 1000) } },
    );
    const res = await request(app)
      .post('/api/v1/auth/reset-password')
      .send({ token, newPassword: 'NewPass123' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('garbage reset token is rejected', async () => {
    const res = await request(app)
      .post('/api/v1/auth/reset-password')
      .send({ token: 'not-a-real-token', newPassword: 'NewPass123' });
    expect(res.status).toBe(400);
  });
});

describe('auth: change password + sessions', () => {
  it('change-password works and revokes other sessions, keeps the current one', async () => {
    const owner = await makeOwner(app, { email: 'chg@example.ma' });
    const sessionA = await login(app, 'chg@example.ma', 'Password123');
    const sessionB = await login(app, 'chg@example.ma', 'Password123');
    const changed = await request(app)
      .post('/api/v1/auth/change-password')
      .set(authHeaders(sessionA.cookies))
      .send({ currentPassword: 'Password123', newPassword: 'Changed123' });
    expect(changed.status).toBe(200);
    expect(changed.body.data.changed).toBe(true);
    // Other session's refresh token is dead.
    const refreshB = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', `cco_refresh=${sessionB.cookies.cco_refresh}`);
    expect(refreshB.status).toBe(401);
    // Current session still refreshes.
    const refreshA = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', `cco_refresh=${sessionA.cookies.cco_refresh}`);
    expect(refreshA.status).toBe(200);
    // Old password no longer works.
    const bad = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'chg@example.ma', password: 'Password123' });
    expect(bad.status).toBe(401);
    expect(owner.user.id).toBeDefined();
  });

  it('change-password with wrong current password → 400', async () => {
    const owner = await makeOwner(app, { email: 'chgbad@example.ma' });
    const res = await request(app)
      .post('/api/v1/auth/change-password')
      .set(authHeaders(owner.cookies))
      .send({ currentPassword: 'WrongPass9', newPassword: 'Changed123' });
    expect(res.status).toBe(400);
  });

  it('sessions list/revoke: revoke one session, the other survives', async () => {
    const owner = await makeOwner(app, { email: 'sess@example.ma' });
    const sessionA = await login(app, 'sess@example.ma', 'Password123');
    const sessionB = await login(app, 'sess@example.ma', 'Password123');
    const list = await request(app).get('/api/v1/auth/sessions').set(authHeaders(sessionA.cookies));
    expect(list.status).toBe(200);
    // 3 sessions: registration + 2 logins (all active).
    expect(list.body.data.sessions.length).toBe(3);
    const target = list.body.data.sessions.find((s) => !s.current);
    expect(target).toBeDefined();
    const revoked = await request(app)
      .delete(`/api/v1/auth/sessions/${target.id}`)
      .set(authHeaders(sessionA.cookies));
    expect(revoked.status).toBe(200);
    expect(revoked.body.data.revoked).toBe(true);
    // Revoking an unknown session → 404.
    const missing = await request(app)
      .delete('/api/v1/auth/sessions/000000000000000000000000')
      .set(authHeaders(sessionA.cookies));
    expect(missing.status).toBe(404);
    expect(owner.user.id).toBeDefined();
    expect(sessionB.cookies).toBeDefined();
  });

  it('revoke-all kills every session including the current one', async () => {
    const owner = await makeOwner(app, { email: 'revall@example.ma' });
    const sessionA = await login(app, 'revall@example.ma', 'Password123');
    const res = await request(app).post('/api/v1/auth/revoke-all').set(authHeaders(sessionA.cookies));
    expect(res.status).toBe(200);
    expect(res.body.data.revokedCount).toBeGreaterThanOrEqual(1);
    const refresh = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', `cco_refresh=${sessionA.cookies.cco_refresh}`);
    expect(refresh.status).toBe(401);
    expect(owner.user.id).toBeDefined();
  });

  it('DELETE /auth/sessions revokes all except the current session', async () => {
    const owner = await makeOwner(app, { email: 'delall@example.ma' });
    const sessionA = await login(app, 'delall@example.ma', 'Password123');
    await login(app, 'delall@example.ma', 'Password123');
    const res = await request(app).delete('/api/v1/auth/sessions').set(authHeaders(sessionA.cookies));
    expect(res.status).toBe(200);
    expect(res.body.data.revokedCount).toBeGreaterThanOrEqual(1);
    // Current session still refreshes.
    const refresh = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', `cco_refresh=${sessionA.cookies.cco_refresh}`);
    expect(refresh.status).toBe(200);
    expect(owner.user.id).toBeDefined();
  });

  it('mismatched Origin on a cookie-authenticated mutation → 403 CSRF_ERROR', async () => {
    const owner = await makeOwner(app, { email: 'csrf@example.ma' });
    const res = await request(app)
      .post('/api/v1/auth/logout')
      .set(authHeaders(owner.cookies))
      .set('Origin', 'https://evil.example.com');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('CSRF_ERROR');
  });
});
