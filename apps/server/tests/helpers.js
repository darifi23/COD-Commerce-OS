// Shared test helpers: in-memory MongoDB, app factory, auth flows.
// Every test file gets a FRESH database (beforeEach drops it); no test ever
// touches Atlas, a shared database, or another test's data.
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import fs from 'node:fs';
import path from 'node:path';
import { createApp } from '../src/app.js';
import User from '../src/models/User.js';
import WorkspaceInvitation from '../src/models/WorkspaceInvitation.js';

let mongod = null;
let dbPath = null;
export let app = null;

// NOTE: mongodb-memory-server defaults its data dir to the system temp dir,
// which on this VM is a 512 MB tmpfs — parallel test files fill it and the
// mongod instances die mid-run. Data goes under the repo (150 GB disk)
// instead, one directory per vitest worker, removed on shutdown.
function testDbPath() {
  const worker = process.env.VITEST_WORKER_ID || process.pid;
  const dir = path.join(
    process.cwd(),
    '.test-dbs',
    `worker-${worker}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
  );
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export async function startTestDb() {
  if (mongod) return app;
  dbPath = testDbPath();
  mongod = await MongoMemoryServer.create({ instance: { dbPath } });
  await mongoose.connect(mongod.getUri());
  // Root cause of the QA Phase 4 flake (qa-phase4-reconciliation.test.js
  // :151, Expense duplicate idempotencyKey): Mongoose builds each
  // model's indexes exactly once via Model.init() after connect — and
  // clearDb() used to dropDatabase(), which destroys those indexes
  // while $init stays cached/resolved, so no test after the first
  // clearDb ran with any unique index and the duplicate insert
  // succeeded instead of 11000. Await the $init promise each model
  // already started (do NOT call ensureIndexes() here — a second,
  // concurrent index build races the automatic one and fails with
  // "Index already exists with a different name"). See clearDb.
  await Promise.all(Object.values(mongoose.models).map((model) => model.init()));
  app = createApp();
  return app;
}

export async function stopTestDb() {
  await mongoose.disconnect();
  if (mongod) {
    await mongod.stop();
    mongod = null;
    app = null;
  }
  if (dbPath) {
    fs.rmSync(dbPath, { recursive: true, force: true });
    dbPath = null;
  }
}

export async function clearDb() {
  // Delete documents, do NOT dropDatabase(): dropping the database
  // also drops every index, and Mongoose's one-shot Model.init() never
  // rebuilds them — that is what made the QA duplicate-idempotency
  // test (qa-phase4-reconciliation.test.js:151) fail with a resolved
  // duplicate instead of 11000. Deleting rows keeps the collections
  // and their indexes, so each test still starts with fresh data.
  const db = mongoose.connection.db;
  if (!db) return;
  const collections = await db.listCollections().toArray();
  await Promise.all(
    collections.filter((c) => !c.name.startsWith('system.')).map((c) => db.collection(c.name).deleteMany({})),
  );
}

export function cookiesFrom(res) {
  const out = {};
  const setCookie = res.headers['set-cookie'] || [];
  for (const c of setCookie) {
    const [pair] = c.split(';');
    const [k, v] = pair.split('=');
    out[k] = v;
  }
  return out;
}

export function cookieHeader(cookies) {
  return Object.entries(cookies)
    .filter(([, v]) => v !== undefined && v !== '')
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

// Register a user (creates their own workspace) and return the agent state.
export async function makeOwner(appInstance, overrides = {}) {
  const n = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const body = {
    name: overrides.name || 'Owner User',
    email: overrides.email || `owner-${n}@example.ma`,
    password: overrides.password || 'Password123',
    workspaceName: overrides.workspaceName || `Workspace ${n}`,
  };
  const res = await request(appInstance).post('/api/v1/auth/register').send(body);
  if (res.status !== 201) throw new Error(`register failed: ${res.status} ${JSON.stringify(res.body)}`);
  const cookies = cookiesFrom(res);
  return {
    agent: request(appInstance),
    cookies,
    user: res.body.data.user,
    workspace: res.body.data.workspace,
    membership: res.body.data.membership,
  };
}

// Log in and return cookies (a separate session from registration).
export async function login(appInstance, email, password) {
  const res = await request(appInstance).post('/api/v1/auth/login').send({ email, password });
  if (res.status !== 200) throw new Error(`login failed: ${res.status} ${JSON.stringify(res.body)}`);
  return { cookies: cookiesFrom(res), ...res.body.data };
}

export function authHeaders(cookies, workspaceId = null) {
  const headers = { Cookie: cookieHeader(cookies) };
  if (workspaceId) headers['x-workspace-id'] = workspaceId;
  return headers;
}

// Invite `email` as `role` into `workspaceId`, then register that email and
// accept the invite. Returns the new member's state.
export async function inviteAndJoin(
  appInstance,
  owner,
  workspaceId,
  { email, role = 'operator', name = 'Member User' } = {},
) {
  const inviteRes = await request(appInstance)
    .post(`/api/v1/workspaces/${workspaceId}/members`)
    .set(authHeaders(owner.cookies, workspaceId))
    .send({ email, role });
  if (inviteRes.status !== 201) {
    throw new Error(`invite failed: ${inviteRes.status} ${JSON.stringify(inviteRes.body)}`);
  }
  const token = inviteRes.body.data.invitation.token;
  const member = await makeOwner(appInstance, {
    name,
    email,
    password: 'Password123',
    workspaceName: `Personal ${email}`,
  });
  const acceptRes = await request(appInstance)
    .post(`/api/v1/invites/${token}/accept`)
    .set(authHeaders(member.cookies))
    .send({});
  if (acceptRes.status !== 200) {
    throw new Error(`accept failed: ${acceptRes.status} ${JSON.stringify(acceptRes.body)}`);
  }
  return {
    ...member,
    invitation: inviteRes.body.data.invitation,
    membership: acceptRes.body.data.membership,
  };
}

// Change the workspace plan (Owner-only, manual provider). Used by
// tests whose fixtures exceed the free plan's limits (Phase 6 §6.6).
export async function upgradePlan(appInstance, owner, workspaceId, planId) {
  const res = await request(appInstance)
    .post('/api/v1/billing/subscription/change-plan')
    .set(authHeaders(owner.cookies, workspaceId))
    .send({ planId });
  if (res.status !== 200) {
    throw new Error(`plan change failed: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return res.body.data.subscription;
}

// Expire a pending invitation directly in the DB (for expiry tests).
export async function expireInvitation(email) {
  await WorkspaceInvitation.updateOne(
    { email: email.toLowerCase(), status: 'pending' },
    { $set: { expiresAt: new Date(Date.now() - 1000) } },
  );
}

export async function suspendUser(userId) {
  await User.updateOne({ _id: userId }, { $set: { status: 'suspended' } });
}

export { request };
export default { startTestDb, stopTestDb, clearDb, makeOwner, login, inviteAndJoin };
