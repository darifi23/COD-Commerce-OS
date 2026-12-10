# COD Commerce OS — Deployment Runbook

> **Status (2026-12-10, staging audit — backend now LIVE, 401 incident
> found and fixed locally):** frontend staging is LIVE
> (https://cod-commerce-os-staging.vercel.app/) and the backend is LIVE on
> Railway (https://cod-commerce-os-server-production.up.railway.app/api/v1,
> `/health` returns `{"status":"ok","version":"0.1.0","db":"connected"}`,
> Atlas DB `cod-commerce-os-staging`, verified by curl 2026-12-10). Waha
> registered (workspace "Darifi") and logged in, but Reconciliation showed
> "Finance data could not be loaded — Authentication required". **Root
> cause (proven by curl):** login set `SameSite=Lax` cookies with no
> `Secure` flag, so browsers withheld them on cross-site fetch (Vercel →
> Railway); the same reconciliation request WITH the cookie returns 200
> with real data, WITHOUT it returns 401. **Fix (in the local tree,
> unpushed — needs Waha's approval to push, then a Railway + Vercel
> redeploy):** (1) server cookie hardening — `COOKIE_SECURE=true` now
> also yields Secure + SameSite=None (`apps/server/src/middleware/auth.js`,
> test `apps/server/tests/cookie-policy.test.js`); (2) same-origin proxy —
> `apps/client/vercel.json` rewrites `/api/:path*` to the Railway backend,
> so the browser only talks to the Vercel origin and cookies are
> first-party; `VITE_API_URL` must be the relative `/api/v1` (see §3);
> (3) global 401 handling — a surviving 401 now clears the session and
> sends the user to `/login` instead of showing a logged-in shell whose
> data calls all 401 (`apps/client/src/services/api.js`,
> `contexts/AuthContext.jsx`). Full evidence:
> `docs/STAGING_401_AUDIT.md`. **Still outstanding:** the push, Railway
> `COOKIE_SECURE=true`, Vercel redeploy, and a real browser login +
> Reconciliation check (parent agent's job — no live browser in this
> audit).

Companion docs: `docs/DEPLOYMENT.md` (the plan, hosting options, open
decisions), `docs/API_DOCUMENTATION.md` (the API), `.env.example` (every
env var, placeholders only).

---

## 1. Topology (what gets deployed)

```
Merchant browser / phone
        │
        ▼
Frontend (React/Vite static build) — Vercel project `cod-commerce-os-staging`
  LIVE 2026-12-10: https://cod-commerce-os-staging.vercel.app/
  (deployment dpl_5pgKsNkj55eqPbaUWchxQ6dJfca9, READY, main @ 4f076859)
        │  Same-origin API: Vercel rewrites /api/* to the Railway backend
        │  (apps/client/vercel.json) — VITE_API_URL = /api/v1 (relative).
        │  An absolute VITE_API_URL would bypass the rewrite and make the
        │  auth cookies cross-site again (see §3 and the 2026-12-10 401
        │  incident, docs/STAGING_401_AUDIT.md).
        ▼ (https, /api/v1 — first-party, via the Vercel rewrite)
Backend API (Express) + workers (BullMQ, only when QUEUE_DRIVER=bullmq)
— one long-lived Node service (Railway Free chosen for staging; see §2)
— LIVE 2026-12-10: https://cod-commerce-os-server-production.up.railway.app
  (/health → {"status":"ok","version":"0.1.0","db":"connected"}, verified
  by curl 2026-12-10; Atlas DB cod-commerce-os-staging)
        │                │
        ▼                ▼
MongoDB Atlas     Redis (only if QUEUE_DRIVER=bullmq)
  (staging DB `cod-commerce-os-staging` on Cluster0 — NOT created yet)
```

One backend deployment serves API + workers in the MVP (modular
monolith — no microservices). Frontend and backend deploy independently
so either can be rolled back alone.

## 2. Hosting decisions (decided for staging 2026-12-10 — Waha decides production)

| Decision | Status |
|---|---|
| Backend host for staging: **Railway Free plan** | **Decided 2026-12-10 (staging only).** $0/month, $5 usage credit every month, **no credit card required**; 1 project, up to 3 services, 1 vCPU / 0.5 GB RAM per service, `*.up.railway.app` domain. New accounts also get a 30-day trial (one-time $5, no card, services do NOT sleep, up to 1 GB RAM). Free-plan services sleep after 5–10 min without outbound traffic and wake on the next request; a service holding an open MongoDB connection may stay awake, so the $5 may burn faster than a purely idle service. Always-on needs Hobby ($5/mo + card) — Waha's decision, not assumed. Sources (verified 2026-12-10 by QA/docs worker): https://docs.railway.com/pricing/free-plan, https://docs.railway.com/pricing/plans. Full procedure + Waha-only steps: `docs/STAGING_DEPLOY_CHECKLIST.md`. **Deploy config (fixed 2026-12-10, local only until committed + pushed with Waha's approval): repo-root `railway.json`** (NIXPACKS, build `npm run build`, start `npm start`) — see §4 for why the original `apps/server` Root Directory broke the deploy. The stale `apps/server/railway.json` (start `node src/index.js`) was deleted; a backup copy is at `/tmp/cod-commerce-os-railway-backup/apps-server-railway.json`. |
| Backend host rejected: **Vercel serverless** | **Rejected 2026-12-10.** (a) Hobby is restricted to personal/non-commercial use and this is a commercial SaaS; (b) serverless functions have execution-time limits and cold starts, no long-lived workers, no websockets, and the in-process job queue cannot run after a response returns; (c) it would need repo code changes (a serverless wrapper + `vercel.json`) that do not exist and cannot be pushed from here. Vercel stays the frontend host only. |
| Backend host rejected: **Fly.io** | **Rejected 2026-12-10.** Free plan exists (since 2026-11-23) but without a card it is only a one-time $1 credit expiring after 7 days, and machines auto-stop after 5 minutes of continuous runtime even when busy. The $5/month ongoing Free plan requires a card. Not viable for staging beyond a week. Source (verified 2026-12-10): https://docs.fly.io/about/free-plan (updated 2026-12-08). |
| Atlas: reuse Cluster0, staging database **`cod-commerce-os-staging`** | **Decided for staging 2026-12-10.** New database `cod-commerce-os-staging` on the existing Cluster0 (created on first write; least-privilege database user for staging). NOTE: this overrides the `cod-commerce-os` name written in §6 below — the staging task's explicit name wins for staging; §6's name is kept for reference only. Database NOT created yet (Waha-only step). Network Access: Railway IPs are not static; per the KDP/Vercel precedent `0.0.0.0/0` is the likely requirement — Waha must approve/apply it himself in Atlas. |
| Domain | **Open.** Providers' default URLs for staging; a subdomain/domain Waha owns for production. |
| Email provider (password reset / notifications) | **Open.** Phase 1 has none: reset links cannot be emailed. |
| **Render** | **Do not use without explicit approval.** Waha declined to add a payment card for Render's free tier (it requires a card on file even for $0/month, with a temporary $1 authorisation). No Render service was created and nothing was paid. Do not add a card to Render (or any provider) without his explicit approval. |

**Waha-only steps blocking the backend deploy (no agent can do these):**
1. Create/log in to Railway **with GitHub (`darifi23`)** — no card; this starts the 30-day trial and verifies the account for the Full Trial (full outbound network; without it the Limited Trial restricts outbound access and would block the Atlas connection).
2. New Project → Deploy from GitHub repo → `darifi23/COD-Commerce-OS` (private — GitHub connection authorised by him). **Root Directory: empty / repo root (NOT `apps/server`)**, Build Command keep `npm run build`, Start Command `npm start` — see §4 for the exact settings table and why `apps/server` broke the deploy. Runtime Node 20+.
3. In Atlas (Cluster0): create database `cod-commerce-os-staging` (+ staging database user) and approve/apply Network Access for the backend host (likely `0.0.0.0/0`).
4. Paste the real staging `MONGODB_URI` into Railway → service → Variables, plus the other env vars in §5 (names only — values are generated at setup time, never in code/chat/files/git). **Never invent a `MONGODB_URI`.**
5. Report the Railway service URL back so the frontend can be redeployed with `VITE_API_URL` (see §3 — Vite bakes it at build time).

## 3. Deploy the frontend (Vercel)

**Live staging (deployed 2026-12-10, verified):** Vercel project
`cod-commerce-os-staging` (id `prj_cJoC9Pm9T5MryeBWKD7nxNKob4p8`),
URL https://cod-commerce-os-staging.vercel.app/,
deployment `dpl_5pgKsNkj55eqPbaUWchxQ6dJfca9`, state READY, from `main` @
`4f076859` (build log: "Cloning github.com/darifi23/COD-Commerce-OS
(Branch: main, Commit: 4f07685)"). Verified by curl: homepage 200 with
`<title>COD Commerce OS</title>`, bundle `/assets/index-BKQr3wf-.js`
200 (206,759 bytes), CSS 200. Local client build re-run by the QA/docs
worker 2026-12-10: `npm --prefix apps/client run build` succeeds in
9.43s and produces the same `index-BKQr3wf-` bundle hash as deployed.
**Not yet done: a real browser render + console check** — still required.

1. Create the Vercel project from `apps/client` (root directory
   `apps/client`, framework Vite).
2. Build command: `npm run build`. Output directory: `dist`.
3. Environment variables (Vercel dashboard, per environment):
   - `VITE_API_URL` — **the relative value `/api/v1`** for the Vercel
     staging deploy. The same-origin contract (2026-12-10 401 fix):
     `apps/client/vercel.json` rewrites `/api/:path*` to
     `https://cod-commerce-os-server-production.up.railway.app/api/:path*`,
     so the browser only talks to the Vercel origin and the auth cookies
     are first-party. **Never set an absolute backend URL here** — it
     bypasses the rewrite, makes the cookies cross-site again, and
     reintroduces the 401 incident. An absolute `VITE_API_URL` is only
     for non-Vercel deploys. **Vite bakes `VITE_API_URL` into the bundle
     at build time — changing it requires a redeploy** (a Vercel
     redeploy from the same commit is enough; no code change needed).
     (History: on the first 2026-12-10 deploy `VITE_API_URL` was unset
     and the client fell back to relative `/api/v1`, which 404'd on the
     static host until the backend existed and the rewrite landed.)
4. Production deploys only from `main`; preview deployments per PR.
   Staging deploys automatically from `main` via the Vercel–GitHub
   integration (this is how the 2026-12-10 deploy happened).
5. Verify: open the deployed URL — the sign-in page must load, and the
   browser console must show no failed `/api/v1` calls. (Console check
   still outstanding for the 2026-12-10 deploy.)

## 4. Deploy the backend (long-lived Node service)

**Status 2026-12-10: LIVE on Railway** —
https://cod-commerce-os-server-production.up.railway.app
(`/health` → `{"status":"ok","version":"0.1.0","db":"connected"}`, verified
by curl 2026-12-10; Atlas DB `cod-commerce-os-staging`). The deploy fix
in §4.2 landed and the service runs. Still outstanding from the 401
incident: set `COOKIE_SECURE=true` in Railway (§5) and redeploy after the
fix is pushed, so the live cookies are Secure + SameSite=None.

### 4.1 Why the first deploy failed (root cause, 2026-12-10)

The service was configured with **Root Directory `apps/server`**.
That put `packages/` outside the build context, so the deployed
server had no `packages/shared` — but 63 files under
`apps/server/src` import `../../../../packages/shared/src/...`, and
the service crashed at startup with
`Cannot find module '/packages/shared/src/errors.js'` from
`csrfOriginCheck.js`. The monorepo must be built from the repo root
so both `apps/server` and `packages/shared` are in the build context.

### 4.2 The fix (done locally 2026-12-10, no application code changed)

- **Repo-root `railway.json`** (created; the stale
  `apps/server/railway.json` with start `node src/index.js` was
  deleted — backup at
  `/tmp/cod-commerce-os-railway-backup/apps-server-railway.json`):

  ```json
  {"$schema": "https://railway.com/railway.schema.json", "build": {"builder": "NIXPACKS", "buildCommand": "npm run build"}, "deploy": {"restartPolicyType": "ON_FAILURE", "restartPolicyMaxRetries": 10, "startCommand": "npm start"}}
  ```
- **Start command is `npm start`, not `node apps/server/src/index.js`:**
  `dotenv` loads `apps/server/.env` only when the working directory is
  `apps/server`, which `npm --prefix apps/server run start` preserves.
  Both commands boot and answer `/health` with `db:"connected"` from
  the repo root against `mongodb-memory-server` — verified locally.
- **Exact Railway dashboard settings required** (change these in the
  Railway service settings; the Vercel frontend deploy is unaffected
  — its root is still `apps/client`):

  | Setting | Old (broken) | New (fixed) |
  |---|---|---|
  | Root Directory | `apps/server` | empty / repo root |
  | Build Command | `npm run build` | keep `npm run build` |
  | Start Command | `node src/index.js` | `npm start` |
  | Watch Paths | `/apps/server/**` | `/apps/server/**`, `/packages/shared/**`, `/package.json`, `/package-lock.json`, `/railway.json` |

- **Still unproven until Railway redeploys:** Nixpacks running
  `npm ci` (workspaces) + `npm run build` on Railway's builder, and
  the service starting with the real Railway env vars with `/health`
  answering `db:"connected"`. Do **not** claim the Railway deploy
  works until the redeploy proves it — status is "fixed locally,
  redeploy pending". The `railway.json` is local-only until committed
  + pushed with Waha's approval (local tree has no `.git`; nothing was
  pushed).

1. Create the service from the repo (repo root — see §4.2 above, NOT
   Root Directory `apps/server`).
   - Runtime: Node.js 20+. Start command: `npm start` (which runs
     `npm --prefix apps/server run start` → `node src/index.js` from
     `apps/server`, so `dotenv` finds `apps/server/.env`).
   - The server **fails fast** at startup if a required env var is
     missing/invalid — a bad deploy fails loudly instead of serving
     with a placeholder secret.
2. Set the environment variables (§5) in the hosting dashboard —
   **never in git, never in frontend code**.
3. Workers: the default queue driver is `in_process` (no Redis
   needed). Set `QUEUE_DRIVER=bullmq` + `REDIS_URL` only when the
   BullMQ worker is wanted; the worker starts automatically in
   `src/index.js` when `QUEUE_DRIVER=bullmq`. BullMQ has **never been
   tested against live Redis** — verify job processing on staging
   before relying on it.
4. Verify: `GET https://<backend-host>/health` returns
   `{"success":true,"data":{"status":"ok","version":"0.1.0","db":"connected"}}`.
   `db: "disconnected"` means the Atlas connection failed — check
   `MONGODB_URI` and Atlas Network Access before anything else.

## 5. Environment variables

Set per environment (local / staging / production) in the hosting
dashboard. Full list with placeholders: `.env.example`. **Staging
names only (no values):** `NODE_ENV` — see the warning below, **never
`staging`**; `MONGODB_URI` (Waha fills in), `JWT_ACCESS_SECRET`,
`JWT_REFRESH_SECRET` (fresh random, ≥ 32 chars each, different from each
other — generate with `openssl rand -hex 32`), `JWT_ACCESS_EXPIRES_IN`
(`15m` default), `JWT_REFRESH_EXPIRES_DAYS` (`7` default), `BCRYPT_COST`
(`12` default), `CLIENT_URL` = `https://cod-commerce-os-staging.vercel.app`
(the real frontend origin, now known), `QUEUE_DRIVER=in_process` (no
Redis), `INTEGRATION_ENCRYPTION_KEY` (fresh 64 hex chars; required before
any integration saves credentials), **`COOKIE_SECURE=true` (REQUIRED on
staging since the 2026-12-10 401 fix — see below)**. `PORT` is injected by
Railway — do not set manually. NOT set for staging: `REDIS_URL`,
`WHATSAPP_*`, `CARRIER_*`, `SMTP_*` / `EMAIL_FROM`, `S3_*`, any billing
vars. Do not enable `QUEUE_DRIVER=bullmq` on staging until job processing
is verified against live Redis. Full staging table + generation
instructions: `docs/STAGING_DEPLOY_CHECKLIST.md`.

> **NODE_ENV warning (2026-12-10):** `apps/server/src/config/env.js`
> allows only `development | test | production` — setting
> `NODE_ENV=staging` on Railway makes the server fail fast at startup
> ("Invalid environment configuration"). Leave `NODE_ENV` unset (defaults
> to `development`) or set it to `production`; do NOT invent a `staging`
> value. Earlier drafts of this runbook wrote `NODE_ENV=staging` — that
> was wrong and is corrected here.

> **COOKIE_SECURE (2026-12-10 401 fix):** before the fix, cookies were
> Secure + SameSite=None only when `NODE_ENV=production`, so the staging
> server emitted `SameSite=Lax` cookies with no `Secure` flag and browsers
> withheld them on cross-site fetch — the logged-in user got 401 on every
> authenticated call (`docs/STAGING_401_AUDIT.md`). The fix
> (`apps/server/src/middleware/auth.js`, `cookieSecure()`) honours
> `COOKIE_SECURE=true` as well as `NODE_ENV=production`, and emits
> SameSite=None only together with Secure. **Set `COOKIE_SECURE=true` in
> Railway for staging** (and keep it `true` in production). The old advice
> in this section ("leave unset/false for staging, true only in
> production") caused the incident and is corrected here. The Vercel
> `/api` rewrite (§3) makes cookies first-party, so the proxy alone would
> also fix the 401 — `COOKIE_SECURE=true` is the hardening that keeps
> direct Railway calls working too.

| Variable | Required | Notes |
|---|---|---|
| `NODE_ENV` | Always | `development` / `test` / `production` only — **never
`staging`** (the env schema rejects it and the server fails fast). |
| `PORT` | Always | Backend listen port (default 5000) |
| `MONGODB_URI` | Always (except `test`) | Atlas URI with real credentials, per environment. Tests use `mongodb-memory-server` and never touch Atlas. |
| `JWT_ACCESS_SECRET` | Always | ≥ 32 random chars, unique per environment, **never the placeholder**. No default — the server will not start without it. Access ≠ refresh value. |
| `JWT_REFRESH_SECRET` | Always | Same rules as the access secret. |
| `JWT_ACCESS_EXPIRES_IN` | Optional | Default `15m` |
| `JWT_REFRESH_EXPIRES_DAYS` | Optional | Default `7` |
| `BCRYPT_COST` | Optional | Default `12` (minimum 12) |
| `CLIENT_URL` | Always | Exact frontend origin for CORS + cookies (comma-separated allow-list). Must be the real deployed origin in production. |
| `COOKIE_SECURE` | Staging + production | `true` on staging and production
(HTTPS-only cookies, Secure + SameSite=None). Required on staging since
the 2026-12-10 401 fix — see §5. |
| `RATE_LIMIT_*` | Optional | Defaults: auth 20 / 15 min, API 300 / 15 min, webhooks 600 / 1 min (see API docs §1.7). |
| `QUEUE_DRIVER` | Optional | `in_process` (default) or `bullmq` |
| `REDIS_URL` | Only with `bullmq` | Redis connection string. |
| `INTEGRATION_ENCRYPTION_KEY` | Production, before any integration saves credentials | 64 hex chars (32 bytes). AES-256-GCM. `SECRETS_ENCRYPTION_KEY` is the legacy alias. In tests an ephemeral process key is used if unset. |
| `WHATSAPP_*` | Only with real Meta credentials | None exist yet (blocker). Mock adapter is the default. |
| `CARRIER_*` | Only with a real carrier | No carrier chosen yet (blocker). Mock carrier only. |
| `WHATSAPP_APP_SECRET` / `CARRIER_WEBHOOK_SECRET` | Production (mandatory) | Without these, webhooks are accepted **unverified** (dev-only fallback). Production MUST set them — otherwise anyone can forge deliveries. |
| `WHATSAPP_VERIFY_TOKEN` | Only with real WhatsApp | Meta webhook verification challenge token. |
| `SMTP_*` / `EMAIL_FROM` | Only with an email provider | No provider configured yet — password-reset links cannot be emailed. |
| `S3_*` | Not used yet | No file storage is configured; `POST /files/upload` does not exist. |
| Billing provider vars | **Do not exist** | No billing provider chosen; plan changes are manual (`provider: 'manual'`). Do not add provider keys until a provider is actually connected. |

**Pre-deploy check (every environment):**
- `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET` are not the `.env.example`
  placeholders, are ≥ 32 chars, differ per environment, and differ
  from each other.
- `MONGODB_URI` points at the intended database (staging never points
  at production).
- `COOKIE_SECURE=true` in production **and staging**.
- `CLIENT_URL` is the exact deployed frontend origin.
- `WHATSAPP_APP_SECRET` / `CARRIER_WEBHOOK_SECRET` are set in
  production (see the webhook warning above).
- `INTEGRATION_ENCRYPTION_KEY` is set before any integration saves
  credentials in production.

## 6. Atlas setup

> **Staging database name (decided 2026-12-10): `cod-commerce-os-staging`.**
> Step 1 below still says `cod-commerce-os` from the pre-deploy draft —
> for staging, the explicit staging-task name `cod-commerce-os-staging`
> wins. Use a separate database per environment (never share one
> between staging and production).

1. Create (or reuse, once decided) the cluster; create a database
   named `cod-commerce-os` for staging and another for production
   (never share one database between environments).
2. Database user: least-privilege credentials per environment, stored
   only in the hosting dashboard / `.env` (never in git).
3. Network Access: allow the backend host's IPs. (For Vercel, the KDP
   project needed `0.0.0.0/0` — note it as a deliberate, documented
   choice, not a default.)
4. Indexes: Mongoose builds the declared indexes on first boot
   (`Model.init()`); production boot awaits them and warns (does not
   fail) if the build fails. Verify the index checklist in
   `DATABASE_SCHEMA.md` §25.1 after the first staging boot — the KDP
   audit lesson was that stale/duplicate indexes in a shared cluster
   caused real bugs.
5. Backups: enable Atlas continuous backup / snapshots on the
   production cluster **before** any pilot merchant's data exists.
6. Never run tests against Atlas: tests use `mongodb-memory-server`
   with one database per Vitest worker under `apps/server/.test-dbs/`.

## 7. Health checks (after every deploy)

Run in order; stop at the first failure and roll back (§8) instead of
debugging forward on a broken deploy.

1. `GET /health` → `{"success":true,"data":{"status":"ok","db":"connected"}}`.
2. `GET /version` → `{"success":true,"data":{"apiVersion":"v1","version":"0.1.0"}}`.
3. Smoke (staging, scripted — see `docs/CHECKLIST.md` Phase 6 / the
   Phase 3–5 live-smoke scripts for the checklist shape):
   register → login → create workspace → create store → create product
   → create order → transition to delivered → reconciliation summary
   shows the delivered COD outstanding (never settled without a payout)
   → profit report returns the delivered-basis figures.

   **Run 2026-12-10 (QA/docs worker, curl against live staging, diag test
   account — full table in `docs/STAGING_401_AUDIT.md` §3/§5): PASS.**
   `/health` 200 `db: connected`; login 200; store 201 ("Diag Store");
   product 201 (DIAG-001, 24900/9000, stock 10→9); order 201 (CMD-000001,
   24900); transitions confirmed → ready_to_ship → shipped → delivered
   (a note is required for `delivered` — 400 without one, 200 with one);
   delivered order has `paymentStatus: collected`,
   `deliveredCodMinor: 24900`, `settledMinor: 0`; reconciliation
   `expectedCodMinor 24900, deliveredCodMinor 24900, settledMinor 0,
   outstandingMinor 24900`; profit deliveredOrders 1, revenue.delivered
   24900, gross = net = 12900; dashboard `outstandingCod 24900`;
   billing free plan, provider manual. 49 GETs swept: 47 × 200, 2 × 404
   (both explained, neither a defect — unencoded `sendit` provider key;
   Sendit webhook-url with no token). Tenant isolation verified live
   (no workspace header → 400, foreign workspace → 403). **Not covered
   by curl:** the browser render + login journey — still outstanding
   (see §3 step 5).
4. Frontend: sign-in page loads; log in; dashboard loads with real
   (possibly zero) figures — never invented numbers.
5. Jobs (only when `QUEUE_DRIVER=bullmq`): `GET /api/v1/jobs` lists
   jobs; a WhatsApp mock send completes instead of sitting `pending`.
6. Billing: `GET /api/v1/billing/subscription` returns the free plan
   with `provider: 'manual'`, `paymentConfigured: false`.

## 8. Rollback

- **Frontend:** Vercel instant rollback to a previous deployment.
  Current live deployment: `dpl_5pgKsNkj55eqPbaUWchxQ6dJfca9`
  (main @ `4f076859`, 2026-12-10). If a bad frontend deploy lands,
  roll back in the Vercel dashboard to this deployment. Note: rolling
  back the frontend does not change `VITE_API_URL` — that is baked
  into each deployment's bundle, so a rollback also rolls back
  whichever API URL that deployment was built with.
- **Backend:** redeploy the previous GitHub commit/tag. No backend
  deployment exists yet, so there is nothing to roll back to — the
  first backend deploy has no rollback target until a second deploy
  succeeds.
  migrations (when they exist) must be backwards-compatible or carry
  an explicit rollback step — no destructive migration without a
  backup.
- **A bad deploy is rolled back first and investigated second.**
- There is no production data yet, so a staging rollback is just a
  redeploy. Once pilot merchants exist, a rollback must not delete
  their data — the PDPA export/deletion workflows (Phase 6 §6.4) are
  the only sanctioned way to remove workspace data.

## 9. CI checks (every push / PR)

1. `npm --prefix apps/server test` — Vitest + Supertest, must exit 0.
2. `npm --prefix apps/client run build` — Vite production build, must succeed.
3. Lint: `npm --prefix apps/server run lint` and
   `npm --prefix apps/client run lint` (both must be clean; see the
   note below).
4. `npm audit` — known critical vulnerabilities fail the build or are
   documented with a reason and a fix date.

No deploy to staging/production from a red build. Staging deploys
automatically from `main`; production deploys only on an explicit
release/tag (or manual promote from staging) — decided with the user
at Phase 6.

> **Known lint state (2026-12-10):** server `npm run lint` and client
> `npm run lint` are both clean (re-verified by the QA/docs worker during
> the staging 401 audit, after the cookie/401 fixes landed in the tree).
> The old 3-error note about `pdpaService.js` no longer applies.

## 10. What is NOT yet live (do not claim otherwise)

- **Frontend staging IS live since 2026-12-10**
  (https://cod-commerce-os-staging.vercel.app/, Vercel project
  `cod-commerce-os-staging`, deployment `dpl_5pgKsNkj55eqPbaUWchxQ6dJfca9`,
  READY, main @ `4f076859`) — and the backend is live too (see below).
  The 2026-12-10 401 fix (Vercel `/api` rewrite + `VITE_API_URL=/api/v1`,
  §3) is in the local tree and awaits push + redeploy; **a real browser
  render + console check + login journey has still not been done.**
- **Backend IS live on Railway since 2026-12-10.**
  https://cod-commerce-os-server-production.up.railway.app —
  `/health` answers `db:"connected"`, Atlas DB `cod-commerce-os-staging`.
  The earlier "no backend" state is history (§4.1–§4.2: the first deploy
  failed on Root Directory `apps/server`; fixed with repo-root
  `railway.json` + start `npm start`). **Still outstanding:** set
  `COOKIE_SECURE=true` in Railway and redeploy after the 401 fix is
  pushed (see §5), then verify login in a real browser.
- **No production deployment.**
- **No billing provider.** Plan changes are manual; no payment is
  collected, no invoices exist, no prices are set.
- **WhatsApp: mock adapter only.** The real `meta_cloud` adapter is
  implemented but has never been exercised against Meta — no WhatsApp
  Business app, phone number, or token exists.
- **Carrier: Sendit chosen (2026-12-10), adapter mock-tested only.** No
  Sendit account or keys exist yet; the adapter has never been exercised
  against live Sendit. Tracking numbers are deterministic `MOCK-<orderNumber>`.
- **AI: deterministic + `mock_llm` only.** No real LLM provider, no
  budget cap approved.
- **YouCan / Shopify / Meta CAPI:** interfaces/stub only — every call
  returns `501 NOT_IMPLEMENTED`.
- **Email:** no provider — password-reset links and invite emails are
  not sent.
- **File uploads:** no storage — `POST /files/upload` does not exist.
- **Client idempotency keys:** not implemented (`Idempotency-Key` is
  silently ignored).
- **Webhooks without a secret:** accepted unverified (dev-only
  fallback). Production MUST configure the secrets (§5).

## 11. Cost control

- Free tiers first (Vercel, Atlas M0, Railway/Fly.io free allowance);
  upgrade only on measured need, with the user approving any spend.
- No paid service is subscribed to, and no payment card is added to
  any provider, without the user's explicit approval — this includes
  Render (see §2).
- AI usage is capped per workspace (plan limit + workspace settings)
  and the gateway fails closed (feature off, `429`) rather than
  running up an uncapped bill.
- Monthly cost review: list every paid service and its spend in the
  pilot phase.
