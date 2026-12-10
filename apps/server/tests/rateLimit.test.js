// Rate limiting — docs/API_DOCUMENTATION.md §1.7.
// This file intentionally does NOT import ./helpers.js (which statically
// imports the app): the auth limit is set to 5 here, before the app is
// dynamically imported, so the 429 can be triggered cheaply on the
// forgot-password endpoint (no bcrypt cost on that path).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

process.env.RATE_LIMIT_AUTH_MAX = '5';

let app;
let request;
let mongoose;
let mongod;
let dbPath;

beforeAll(async () => {
  const { MongoMemoryServer } = await import('mongodb-memory-server');
  mongoose = (await import('mongoose')).default;
  request = (await import('supertest')).default;
  // Same /tmp-tmpfs note as tests/helpers.js: data dir under the repo.
  dbPath = path.join(
    process.cwd(),
    '.test-dbs',
    `ratelimit-${process.pid}-${Math.random().toString(36).slice(2, 8)}`,
  );
  fs.mkdirSync(dbPath, { recursive: true });
  mongod = await MongoMemoryServer.create({ instance: { dbPath } });
  await mongoose.connect(mongod.getUri());
  const { createApp } = await import('../src/app.js');
  app = createApp();
});

afterAll(async () => {
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
  if (dbPath) fs.rmSync(dbPath, { recursive: true, force: true });
});

describe('rate limiting', () => {
  it('6th forgot-password attempt in the window → 429 RATE_LIMITED with Retry-After', async () => {
    const email = 'ratelimit@example.ma';
    let last;
    for (let i = 0; i < 6; i += 1) {
      last = await request(app).post('/api/v1/auth/forgot-password').send({ email });
    }
    expect(last.status).toBe(429);
    expect(last.body.success).toBe(false);
    expect(last.body.error.code).toBe('RATE_LIMITED');
    expect(last.headers['retry-after']).toBeDefined();
  });
});
