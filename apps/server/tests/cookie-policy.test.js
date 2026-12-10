// Cookie policy — staging audit fix (2026-12-10).
// Root cause: the server ran with NODE_ENV != 'production', so auth cookies
// were emitted SameSite=Lax without Secure. Browsers withhold a Lax cookie
// on cross-site fetch (Vercel frontend -> Railway backend), so a logged-in
// user got 401 "Authentication required" on every authenticated call while
// the shell still looked logged in. The fix: Secure is honoured from
// COOKIE_SECURE=true as well as from NODE_ENV=production, and SameSite=None
// is only ever emitted together with Secure=true.
// Pure unit tests for the option functions, plus one end-to-end login check
// proving the actual Set-Cookie headers carry the policy. Env is mutated
// directly on the imported `env` object and restored in `finally`, the same
// pattern as security-review.test.js — each vitest file runs in its own
// worker, so no mutation leaks to another file.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { env } from '../src/config/env.js';
import {
  accessCookieOptions,
  refreshCookieOptions,
  clearCookieOptions,
  cookieSecure,
} from '../src/middleware/auth.js';
import { startTestDb, stopTestDb, makeOwner } from './helpers.js';

// Async: `return await fn()` inside try keeps the env override live until
// the (possibly async) callback finishes; a bare `return fn()` would run
// the finally restore before the promise resolved.
async function withEnv({ nodeEnv, cookieSecure: secure }, fn) {
  const prevNodeEnv = env.NODE_ENV;
  const prevCookieSecure = env.COOKIE_SECURE;
  env.NODE_ENV = nodeEnv;
  env.COOKIE_SECURE = secure;
  try {
    return await fn();
  } finally {
    env.NODE_ENV = prevNodeEnv;
    env.COOKIE_SECURE = prevCookieSecure;
  }
}

function assertCrossSite(opts) {
  expect(opts.httpOnly).toBe(true);
  expect(opts.secure).toBe(true);
  expect(opts.sameSite).toBe('none');
  expect(opts.path).toBe('/');
}

function assertSameSite(opts) {
  expect(opts.httpOnly).toBe(true);
  expect(opts.secure).toBe(false);
  expect(opts.sameSite).toBe('lax');
  expect(opts.path).toBe('/');
}

describe('cookie policy', () => {
  it('(a) production -> Secure + SameSite=None on all three cookie option sets', async () => {
    await withEnv({ nodeEnv: 'production', cookieSecure: false }, () => {
      expect(cookieSecure()).toBe(true);
      assertCrossSite(accessCookieOptions());
      assertCrossSite(refreshCookieOptions());
      assertCrossSite(clearCookieOptions());
    });
  });

  it('(b) COOKIE_SECURE=true in non-production -> Secure + SameSite=None', async () => {
    await withEnv({ nodeEnv: 'development', cookieSecure: true }, () => {
      expect(cookieSecure()).toBe(true);
      assertCrossSite(accessCookieOptions());
      assertCrossSite(refreshCookieOptions());
      assertCrossSite(clearCookieOptions());
    });
    // Same in the test env, which is the env staging's NODE_ENV used to be
    // mistaken for: COOKIE_SECURE alone must be enough.
    await withEnv({ nodeEnv: 'test', cookieSecure: true }, () => {
      assertCrossSite(accessCookieOptions());
      assertCrossSite(refreshCookieOptions());
      assertCrossSite(clearCookieOptions());
    });
  });

  it('(c) neither production nor COOKIE_SECURE -> non-secure + SameSite=Lax', async () => {
    await withEnv({ nodeEnv: 'development', cookieSecure: false }, () => {
      expect(cookieSecure()).toBe(false);
      assertSameSite(accessCookieOptions());
      assertSameSite(refreshCookieOptions());
      assertSameSite(clearCookieOptions());
    });
    await withEnv({ nodeEnv: 'test', cookieSecure: undefined }, () => {
      assertSameSite(accessCookieOptions());
    });
  });

  it('(d) never SameSite=None without Secure=true, for every env combination', async () => {
    for (const nodeEnv of ['development', 'test', 'production']) {
      for (const secure of [true, false, undefined]) {
        await withEnv({ nodeEnv, cookieSecure: secure }, () => {
          for (const opts of [accessCookieOptions(), refreshCookieOptions(), clearCookieOptions()]) {
            if (opts.sameSite === 'none') expect(opts.secure).toBe(true);
            // And the converse invariant: Secure always implies None.
            if (opts.secure === true) expect(opts.sameSite).toBe('none');
            else expect(opts.sameSite).toBe('lax');
          }
        });
      }
    }
  });

  it('clear options match the set options (Secure / SameSite / path) so the browser actually clears them', async () => {
    await withEnv({ nodeEnv: 'production', cookieSecure: false }, () => {
      const set = accessCookieOptions();
      const clear = clearCookieOptions();
      expect(clear.secure).toBe(set.secure);
      expect(clear.sameSite).toBe(set.sameSite);
      expect(clear.path).toBe(set.path);
      expect(clear.maxAge).toBe(0);
    });
    await withEnv({ nodeEnv: 'development', cookieSecure: false }, () => {
      const set = accessCookieOptions();
      const clear = clearCookieOptions();
      expect(clear.secure).toBe(set.secure);
      expect(clear.sameSite).toBe(set.sameSite);
      expect(clear.path).toBe(set.path);
    });
  });
});

describe('cookie policy end-to-end (login Set-Cookie headers)', () => {
  let app;
  beforeAll(async () => {
    app = await startTestDb();
  });
  afterAll(async () => {
    await stopTestDb();
  });

  it('with COOKIE_SECURE=true, login sets Secure + SameSite=None cookies', async () => {
    await withEnv({ nodeEnv: 'test', cookieSecure: true }, async () => {
      const owner = await makeOwner(app);
      const res = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: owner.user.email, password: 'Password123' });
      expect(res.status).toBe(200);
      const setCookie = res.headers['set-cookie'];
      const access = setCookie.find((c) => c.startsWith('cco_token='));
      const refresh = setCookie.find((c) => c.startsWith('cco_refresh='));
      expect(access).toBeDefined();
      expect(refresh).toBeDefined();
      for (const c of [access, refresh]) {
        expect(c).toContain('; Secure');
        expect(c).toContain('SameSite=None');
      }
    });
  });

  it('without COOKIE_SECURE, login sets non-secure SameSite=Lax cookies', async () => {
    await withEnv({ nodeEnv: 'test', cookieSecure: false }, async () => {
      const owner = await makeOwner(app);
      const res = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: owner.user.email, password: 'Password123' });
      expect(res.status).toBe(200);
      const setCookie = res.headers['set-cookie'];
      const access = setCookie.find((c) => c.startsWith('cco_token='));
      const refresh = setCookie.find((c) => c.startsWith('cco_refresh='));
      expect(access).toBeDefined();
      expect(refresh).toBeDefined();
      for (const c of [access, refresh]) {
        expect(c).not.toContain('; Secure');
        expect(c).toContain('SameSite=Lax');
      }
    });
  });
});
