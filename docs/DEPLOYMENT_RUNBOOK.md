# COD Commerce OS — Deployment Runbook

> **Status (2026-12-10, Phase 6 §6.5): no production or staging deployment
> exists yet.** This runbook is the procedure to follow for the FIRST
> staging deploy (when Waha approves it) and for every deploy after that.
> Until then, every verification runs locally against
> `mongodb-memory-server` — do not claim any environment is live.

Companion docs: `docs/DEPLOYMENT.md` (the plan, hosting options, open
decisions), `docs/API_DOCUMENTATION.md` (the API), `.env.example` (every
env var, placeholders only).

---

## 1. Topology (what gets deployed)

```
Merchant browser / phone
        │
        ▼
Frontend (React/Vite static build) — Vercel project from apps/client
        │  VITE_API_URL = https://<backend-host>/api/v1
        ▼ (https, /api/v1)
Backend API (Express) + workers (BullMQ, only when QUEUE_DRIVER=bullmq)
— one long-lived Node service (Railway / Fly.io recommended; see §2)
        │                │
        ▼                ▼
MongoDB Atlas     Redis (only if QUEUE_DRIVER=bullmq)
```

One backend deployment serves API + workers in the MVP (modular
monolith — no microservices). Frontend and backend deploy independently
so either can be rolled back alone.

## 2. Hosting decisions (still open — Waha decides)

| Decision | Status |
|---|---|
| Backend host: Vercel serverless vs Railway vs Fly.io | **Open.** The Phase 4 worker requirement (long-lived BullMQ workers) favours Railway/Fly.io over serverless-only. Decide before the first staging deploy; record the choice here with the measured free-tier limits. |
| Atlas: reuse Cluster0 (new `cod-commerce-os` database) vs separate cluster/project | **Open.** Default until decided: local MongoDB / `mongodb-memory-server` for tests and dev; a dedicated Atlas database for staging/production. |
| Domain | **Open.** Providers' default URLs for staging; a subdomain/domain Waha owns for production. |
| Email provider (password reset / notifications) | **Open.** Phase 1 has none: reset links cannot be emailed. |
| **Render** | **Do not use without explicit approval.** Waha declined to add a payment card for Render's free tier (it requires a card on file even for $0/month, with a temporary $1 authorisation). No Render service was created and nothing was paid. Do not add a card to Render (or any provider) without his explicit approval. |

## 3. Deploy the frontend (Vercel)

1. Create the Vercel project from `apps/client` (root directory
   `apps/client`, framework Vite).
2. Build command: `npm run build`. Output directory: `dist`.
3. Environment variables (Vercel dashboard, per environment):
   - `VITE_API_URL` — the backend URL **including** `/api/v1`, e.g.
     `https://cod-commerce-os-staging.up.railway.app/api/v1`.
4. Production deploys only from `main`; preview deployments per PR.
5. Verify: open the deployed URL — the sign-in page must load, and the
   browser console must show no failed `/api/v1` calls.

## 4. Deploy the backend (long-lived Node service)

1. Create the service from the repo (root `apps/server`, or the repo
   root with the start command `npm --prefix apps/server run start`).
   - Runtime: Node.js 20+. Start command: `node src/index.js`
     (via `npm --prefix apps/server run start`).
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
dashboard. Full list with placeholders: `.env.example`.

| Variable | Required | Notes |
|---|---|---|
| `NODE_ENV` | Always | `development` / `staging` / `production` |
| `PORT` | Always | Backend listen port (default 5000) |
| `MONGODB_URI` | Always (except `test`) | Atlas URI with real credentials, per environment. Tests use `mongodb-memory-server` and never touch Atlas. |
| `JWT_ACCESS_SECRET` | Always | ≥ 32 random chars, unique per environment, **never the placeholder**. No default — the server will not start without it. Access ≠ refresh value. |
| `JWT_REFRESH_SECRET` | Always | Same rules as the access secret. |
| `JWT_ACCESS_EXPIRES_IN` | Optional | Default `15m` |
| `JWT_REFRESH_EXPIRES_DAYS` | Optional | Default `7` |
| `BCRYPT_COST` | Optional | Default `12` (minimum 12) |
| `CLIENT_URL` | Always | Exact frontend origin for CORS + cookies (comma-separated allow-list). Must be the real deployed origin in production. |
| `COOKIE_SECURE` | Production | `true` in production (HTTPS-only cookies). |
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
- `COOKIE_SECURE=true` in production.
- `CLIENT_URL` is the exact deployed frontend origin.
- `WHATSAPP_APP_SECRET` / `CARRIER_WEBHOOK_SECRET` are set in
  production (see the webhook warning above).
- `INTEGRATION_ENCRYPTION_KEY` is set before any integration saves
  credentials in production.

## 6. Atlas setup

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
4. Frontend: sign-in page loads; log in; dashboard loads with real
   (possibly zero) figures — never invented numbers.
5. Jobs (only when `QUEUE_DRIVER=bullmq`): `GET /api/v1/jobs` lists
   jobs; a WhatsApp mock send completes instead of sitting `pending`.
6. Billing: `GET /api/v1/billing/subscription` returns the free plan
   with `provider: 'manual'`, `paymentConfigured: false`.

## 8. Rollback

- **Frontend:** Vercel instant rollback to a previous deployment.
- **Backend:** redeploy the previous GitHub commit/tag. Database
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

> **Known lint state (2026-12-10):** server `npm run lint` currently
> fails with 3 errors in `apps/server/src/services/pdpaService.js`
> (unused variables, Phase 6 §6.4 work) — fix there, not by disabling
> the rule. Client lint is clean.

## 10. What is NOT yet live (do not claim otherwise)

- **No production deployment, no staging deployment.** Nothing is
  hosted anywhere yet.
- **No billing provider.** Plan changes are manual; no payment is
  collected, no invoices exist, no prices are set.
- **WhatsApp: mock adapter only.** The real `meta_cloud` adapter is
  implemented but has never been exercised against Meta — no WhatsApp
  Business app, phone number, or token exists.
- **Carrier: mock only.** No carrier chosen; no account, no sandbox.
  Tracking numbers are deterministic `MOCK-<orderNumber>`.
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
