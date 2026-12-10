# COD Commerce OS — Phase 6.1 Security Review

Date: 2026-12-10. Reviewer: Phase 6 security worker (subagent). Scope: tasks 6.1
only — re-run the `docs/SECURITY.md` checklist, dependency audit, secret scan,
and penetration-style checks against a local server on mongodb-memory-server.
No push to GitHub; local work only. No live Atlas credentials used; no payment
card added; no findings invented — every result below names the test or command
that produced it.

Test evidence: `apps/server/tests/security-review.test.js` (22 tests, all
passing after the fixes below), plus the pre-existing suites
(`auth.test.js`, `isolation.test.js`, `permissions.test.js`,
`phase4-integrations.test.js`, `phase5-ai.test.js`, `rateLimit.test.js`,
`audit.test.js`). Full suite (`npm test` in `apps/server`, run 2026-12-10
12:13–12:26 UTC): **289 passed, 1 failed, 28 files, 770 s** — the single
failure was the pre-existing reuse test asserting the old (insecure)
access-token-survives-revocation behaviour (see F1 note); after updating
that test to the fixed behaviour, `auth.test.js` + `security-review.test.js`
re-ran **48/48 green**. No other file was changed between the full run and
the re-run, so the effective final state is 290/290.

## Method

- Read `docs/SECURITY.md`, `docs/TESTING_STRATEGY.md`, and the server code
  (`middleware/auth.js`, `middleware/workspaceScope.js`,
  `middleware/permissions.js`, `middleware/csrfOriginCheck.js`,
  `middleware/rateLimit.js`, `middleware/errorHandler.js`,
  `config/env.js`, `config/cors.js`, `utils/webhookSignature.js`,
  `services/webhookService.js`, `services/authService.js`,
  `services/ai/gateway.js`, `services/aiService.js`,
  `services/ordersService.js`, `utils/encryption.js`).
- Ran the checks as real HTTP tests (Supertest) against `createApp()` on a
  fresh in-memory database per test — not by code reading alone.
- Secret scan: `grep` for private keys / cloud keys / connection strings with
  embedded passwords / `password = "..."` across `apps/`, `packages/`,
  `docs/` (excluding `.env.example` placeholders and `tests/setup.js`
  test-only secrets); checked for stray `.env` files.
- Dependency audit: `npm audit` (server, client, root) + `npm audit --offline`
  (see § Dependency audit — the online endpoint is blocked in this VM).

## Findings fixed in this review

### F1 — HIGH — Logout / session revoke did not kill the access token
**Check:** auth bypass — revoked token.
**What was wrong:** `requireAuth` (`src/middleware/auth.js`) verified the JWT
signature, expiry, `type === 'access'`, account status and
`passwordChangedAt` — but never checked the session the token belongs to.
`logout`, `revokeSession` and `revokeAllSessions` revoke only the stored
**refresh** token, so a logged-out user's access token kept working for its
full 15-minute life. Proven by a failing test before the fix: after logout,
`GET /api/v1/auth/me` with the old access cookie returned 200.
**Fix:** `requireAuth` now loads `refreshTokens` with the user and rejects the
token (401 `UNAUTHENTICATED`) unless `payload.sid` matches a session that
exists, is not revoked and is not expired
(`src/middleware/auth.js`). Refresh-token rotation now also kills the previous
access token immediately, which is the intended revocation semantic.
**Test:** `tests/security-review.test.js` — "logout revokes the access token
too" and "revoking a session via DELETE /sessions/:id kills its access token".
Both failed before the fix (200 instead of 401) and pass after it.
**Pre-existing test updated (not weakened):** `tests/auth.test.js`,
"refresh-token reuse is detected and revokes the whole session family",
explicitly asserted the old behaviour — its comment read "access token still
valid ≤15 min, but no sessions remain" and it expected `GET /sessions` to
return 200 with an empty list after the family was revoked. That expectation
*is* the vulnerability (F1). The test now asserts the new behaviour: the
revoked access token gets 401, and "no sessions remain" is verified at the
DB level (every `refreshTokens` entry has `revokedAt` set). Same intent,
stronger assertion, no test disabled or skipped.

### F2 — HIGH — Unsigned webhooks accepted when no secret was configured, including in production
**Check:** webhook forgery.
**What was wrong:** `verifyWhatsAppWebhook` / `verifyCarrierWebhook`
(`src/services/webhookService.js`) returned `true` (accept + warn) whenever
no secret was configured anywhere — in **any** environment, including
production. A forged carrier/WhatsApp webhook with no signature would be
processed: carrier status changes, order delivery, WhatsApp status updates
and inbound-message creation. The code comment called this "dev only", but
nothing enforced that.
**Fix:** the no-secret fallback now fails **closed in production**
(returns `false` → 401 `UNAUTHENTICATED`, logged). Dev/test keep the
accept-and-warn fallback so local development and the mock flows still work
without a Meta app. `src/services/webhookService.js` (both verifiers).
**Test:** `tests/security-review.test.js` — "production with NO secret
configured rejects unsigned webhooks (fail-closed)" (flips `env.NODE_ENV`
to `production` for the duration of the test, restores it after). Failed
before the fix (200) and passes after it. The existing Phase 4 tests
("forged carrier signature is rejected (401) when a secret is configured",
WhatsApp forged/valid/duplicate) still pass.

### F3 — HIGH — `.env.example` JWT placeholders pass the length check
**Check:** `JWT_SECRET` is a real random value in every deployed environment.
**What was wrong:** `src/config/env.js` required `JWT_ACCESS_SECRET` /
`JWT_REFRESH_SECRET` to be ≥ 32 characters — but the `.env.example`
placeholders are angle-bracket strings of 40 and 51 characters, so they
**pass** that check. A deployment that copied `.env.example` verbatim would
start with a publicly-known JWT secret (it is in the repo) and anyone could
forge access tokens.
**Fix:** `env.js` now rejects JWT secrets containing `<` / `>` or matching
`change-me|placeholder|example` at startup (fail fast, before the server
listens). `src/config/env.js`.
**Test:** `tests/security-review.test.js` — "the .env.example placeholder JWT
secret is rejected at startup (fail-fast)": reads the literal placeholder
from `.env.example` (never hardcodes it), spawns a fresh `node` process
importing `src/config/env.js` with that secret, and asserts the process
exits non-zero mentioning "placeholder". The test also asserts the
placeholder is ≥ 32 chars, i.e. it would have passed the old check.

## Checks that passed (no change needed)

| # | SECURITY.md checklist item | Evidence |
|---|---|---|
| 1 | No secrets in git / working tree | Secret-scan grep over `apps/`, `packages/`, `docs/` returned **zero** hits for private keys, `AKIA…`, `ghp_…`, `sk_live`, connection strings with passwords, or hardcoded passwords. Only `.env` files present: `.env.example` and `apps/client/.env.example` (placeholders only). **Not verifiable:** there is no `.git` directory in this local checkout, so git history could not be scanned here — the push mechanism lives outside this VM; whoever pushes should run the history scan (`git log --all -p`) before the beta. |
| 2 | Tenant isolation / IDOR | Pre-existing `isolation.test.js` (stores, members, lists, header-vs-body workspace) plus new tests: workspace B gets **404 (never data)** for workspace A order (GET/PATCH/transition), customer, product and store by id, and the record is unchanged afterwards; B's order list returns 0 when only A has orders. `workspaceScope` requires an active membership, ignores body/query `workspaceId`, and returns 403 for non-members. |
| 3 | Permission matrix | Pre-existing `permissions.test.js` (role × endpoint) plus new test: a Viewer inviting-joining workspace A gets **403** creating an order. Enforcement is in middleware **and** services (e.g. `transitionOrder` re-checks Manager+ for `delivered`). |
| 4 | Auth bypass — no/expired/garbage token | New tests: no token → 401; garbage token → 401; a **refresh token used as an access token** → 401 (type check); expired access token → 401; suspended account → 401 even with a previously valid token. Access tokens are 15 min, HTTP-only cookies, `SameSite=Lax` (dev) / `None` + `Secure` (prod). Refresh tokens are rotating, single-use, SHA-256-hashed at rest, max 5 sessions, reuse detection revokes the whole family. |
| 5 | NoSQL injection | New tests: `GET /orders?status[$ne]=delivered` → 400 `VALIDATION_ERROR`; login body with `{"email": {"$gt": ""}}` → 400 with no session issued; `?search[$gt]=` → 400; `?sort=-createdAt;$where=1` → 400 (sort allow-list). Cause: Zod schemas replace `req.query`/`req.body` and strip unknown fields; sort fields are allow-listed; search input is regex-escaped (`escapeRegExp`); no `$where` anywhere in `src/`. |
| 6 | XSS / stored input | New test: an order created with customer name `<script>alert(1)</script>` is stored and returned **verbatim as JSON** (`Content-Type: application/json`) — the API never renders HTML, so there is no server-side injection point. Client-side defence is React's escaping of interpolated text. No `<script>` execution was observed. Residual risk is a client rendering bug, not a server one — see open findings. |
| 7 | CSRF / CORS | New tests: cookie-authenticated POST from `Origin: https://evil.example` → 403 `CSRF_ERROR` (Origin/Referer check); a disallowed Origin gets **no** `Access-Control-Allow-Origin` header. CORS allow-list is `CLIENT_URL` only, `credentials: true`, never a wildcard. |
| 8 | Error leakage | New tests: invalid ObjectId → 400 and unknown route → 404, with bodies containing no `stack`, no `node_modules` path, no `apps/server/src` path. `errorHandler` returns the documented envelope and only logs stacks server-side. |
| 9 | Rate limits on auth endpoints | Pre-existing `rateLimit.test.js` (auth limiter stricter than API; 429 envelope with `Retry-After`). Keyed per IP + email so one attacker's failures do not lock out other users on a shared IP. |
| 10 | Webhook signature + idempotency (secret configured) | Pre-existing Phase 4 tests: forged carrier signature → 401, valid HMAC → 200; WhatsApp forged → 401, valid → applied once, duplicate delivery → `duplicate: true` with no second status change; unknown tracking → 200 `processed: false` (no retry storm); HMAC verified over the **raw** body with `timingSafeEqual`. |
| 11 | AI auto-execution | New test: `suggest-message`, `order-risk`, `summary`, `explain-performance` change **zero** Order / Expense / LedgerEntry rows and no order status (counts asserted before/after). Gateway enforces caps before calling the provider and records usage; features are deterministic/mock only, labelled, and return suggestions. Note: the free plan allows 0 AI calls/month (Phase 6 §6.6), so the test runs on the starter plan via `upgradePlan` — the free-plan block itself is proven by `billing.test.js`. |
| 12 | Audit log coverage | Pre-existing `audit.test.js` covers auth, role/membership changes, order transitions, payouts, export/deletion. |
| 13 | Credential encryption | `utils/encryption.js`: AES-256-GCM, key from env, fails closed outside test (`INTEGRATION_ENCRYPTION_KEY is not configured`); ciphertext carries no plaintext; credentials are never returned by any API (Phase 4 test). |
| 14 | Passwords | bcryptjs cost 12 (env enforces 12–15); plaintext never stored/logged/returned; reset tokens are single-use, 1-hour, SHA-256-hashed; forgot-password returns the same generic message whether the email exists. **Known limitation (pre-existing, documented):** no email provider is configured, so no reset email is actually sent in production — reset is unusable until a provider is configured. |
| 15 | Uploads | CSV import: multer memory storage, 5 MB cap, `.csv` only, parsed never executed. |

## Dependency audit

`npm audit` (server, client, root) **could not run online in this VM**: the
registry audit endpoint returns `403 Forbidden — POST
/-/npm/v1/security/audits/quick not permitted by policy
(zz_managed_internal_spaces_package_registries)`. `npm audit --offline`
reports `found 0 vulnerabilities`, but that is **not authoritative** — it only
reflects whatever audit data is cached locally, and there is none. An attempt
to query the public OSV advisory database (`api.osv.dev/v1/querybatch`) for
the installed versions failed (network/approval timeout on that call — **not
retried**; see the parent report) and produced no data.

Installed versions (from `npm ls`, for the record): express 4.22.3, mongoose
8.24.13, jsonwebtoken 9.0.3, bcryptjs 2.4.3, helmet 7.2.0, zod 3.25.76,
bullmq 5.81.6, ioredis 5.11.1, multer 2.5.0, mongodb-memory-server 11.5.0,
vitest 2.1.9. No dependency is pinned to a version with a widely-known
critical CVE that this review could verify offline — that is **not** a clean
bill of health. **Action required before beta: run `npm audit` from a
machine/network where the registry audit endpoint is allowed, and record the
output here.**

## Open findings (not fixed in this review)

| # | Severity | Finding | Why not fixed / next step |
|---|---|---|---|
| O1 | Medium | **No professional penetration test has been run.** (SECURITY.md limitation #2.) This review is a checklist + automated-test pass, not a pentest. | Recommend an external test before handling real merchant money at scale. |
| O2 | Low | **Denied cross-workspace attempts are not audit-logged.** SECURITY.md says they are; `workspaceScope` throws 403 without a `writeAudit` call. The denial itself is correct (403/404, never data). | Follow-up: add an audit write (or a security-events log) in `workspaceScope` / the error handler for 403s on tenant routes. Left out of this review to keep the change surface minimal and tested. |
| O3 | Low | **CSRF check allows cookie mutations with no Origin/Referer header.** By design (curl/mobile clients send none); a browser cross-site POST always sends Origin, so the practical gap is nil for browsers. | Accept as documented design; revisit only if a same-site bypass is ever demonstrated (SECURITY.md already says a CSRF token would then be added). |
| O4 | Medium | **Morocco PDPA (Law 09-08) / CNDP legal check still pending** (SECURITY.md limitation #4). Data export/deletion workflows are another worker's 6.4 task; the legal check itself needs a Moroccan lawyer, not code. | Do not launch to paying merchants before it. Owned by the launch-readiness track (6.5/6.8). |
| O5 | Low | **Password-reset email provider still unconfigured** — reset flow is testable only in `NODE_ENV=test` (token returned in the response there, never in production). In production, forgot-password returns the generic message and no email is sent. | Needs an email provider decision + credentials (Waha). Pre-existing documented limitation, not introduced by this review. |
| O6 | Low | **`npm audit` not verifiable in this VM** (see § Dependency audit). | Re-run from an allowed network before beta. |
| O7 | Low | **No `.git` in this checkout** — git-history secret scan could not be run here. Working-tree scan is clean (see check 1). | Run `git log --all -p` secret scan wherever the repo is pushed from. |

## Files changed (6.1)

- `apps/server/src/middleware/auth.js` — session-revocation check in `requireAuth` (F1).
- `apps/server/src/services/webhookService.js` — production fail-closed webhook verification (F2).
- `apps/server/src/config/env.js` — reject placeholder JWT secrets at startup (F3).
- `apps/server/tests/security-review.test.js` — **new**, 22 tests (auth bypass, IDOR, injection, CSRF/CORS, error leakage, webhook forgery, AI no-mutation, JWT placeholder).
- `apps/server/tests/auth.test.js` — **updated 1 test** (refresh-reuse): asserts the revoked access token is 401 and verifies the empty session family at the DB level (see F1 note above). No test disabled, skipped, or weakened.
- `docs/SECURITY_REVIEW.md` — this file.
- Formatting: `prettier --write` on the 14 pre-existing Phase 2–3 files (see Phase 6 report) plus the two files above touched by this review.

## Checklist status (SECURITY.md, re-run 2026-12-10)

- [x] No secrets in working tree (git history: not verifiable here — O7)
- [x] `JWT_SECRET` real random value enforced at startup, placeholder rejected (F3)
- [x] Tenant-isolation test suite green
- [x] Permission matrix tested for every endpoint (pre-existing suite)
- [x] Rate limits verified on auth endpoints (pre-existing suite)
- [x] CORS allow-list contains only known origins
- [x] Error responses contain no stack traces
- [ ] Dependencies audited — **blocked in this VM** (O6); `npm audit --offline` says 0, not authoritative
- [x] Webhook signature verification tested with a forged payload (and fail-closed in production)
- [x] Audit log covers sensitive actions in the phase (except denied cross-workspace attempts — O2)
