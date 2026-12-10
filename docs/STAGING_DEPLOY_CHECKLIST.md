# COD Commerce OS — Staging Deploy Checklist (prepared 2026-12-10)

> Status: **NOT DEPLOYED — deploy fixed locally, redeploy pending.**
> Prepared only, plus a Railway root-directory fix done locally
> 2026-12-10 (see "Railway deploy fix" below). No backend service
> exists anywhere yet, no env vars have been set in any dashboard,
> and no secrets were generated (there is no hosting dashboard to
> store them in yet).
> This file lives in the LOCAL working tree only — it is not on GitHub
> (no `.git` in this local tree; nothing was pushed).

## Railway deploy fix (2026-12-10, local only — redeploy pending)

**Root cause:** the service was configured with Root Directory
`apps/server`, which put `packages/` outside the build context. 63
files under `apps/server/src` import
`../../../../packages/shared/src/...`, so the service crashed at
startup with `Cannot find module '/packages/shared/src/errors.js'`
from `csrfOriginCheck.js`.

**Fix (no application code changed):**
- Repo-root `railway.json` created:
  `{"$schema": "https://railway.com/railway.schema.json", "build": {"builder": "NIXPACKS", "buildCommand": "npm run build"}, "deploy": {"restartPolicyType": "ON_FAILURE", "restartPolicyMaxRetries": 10, "startCommand": "npm start"}}`.
  The stale `apps/server/railway.json` (start `node src/index.js`)
  was deleted; backup at
  `/tmp/cod-commerce-os-railway-backup/apps-server-railway.json`.
- Start command is `npm start` (not `node apps/server/src/index.js`):
  `dotenv` loads `apps/server/.env` only when the working directory
  is `apps/server`, which `npm --prefix apps/server run start`
  preserves. Both commands boot and answer `/health` with
  `db:"connected"` from the repo root against
  `mongodb-memory-server` — verified locally.

**Exact Railway dashboard changes required:**

| Setting | Old (broken) | New (fixed) |
|---|---|---|
| Root Directory | `apps/server` | empty / repo root |
| Build Command | `npm run build` | keep `npm run build` |
| Start Command | `node src/index.js` | `npm start` |
| Watch Paths | `/apps/server/**` | `/apps/server/**`, `/packages/shared/**`, `/package.json`, `/package-lock.json`, `/railway.json` |

**Still unproven until Railway redeploys:** Nixpacks running `npm ci`
(workspaces) + `npm run build` on Railway's builder, and the service
starting with the real Railway env vars with `/health` answering
`db:"connected"`. Do not claim the Railway deploy works until the
redeploy proves it. The Vercel frontend deploy is unaffected (root
`apps/client`, unchanged).

## Decision: Railway (Free plan) — best card-free long-lived host

- **Railway Free plan:** $0/month, $5 usage credit every month, **no credit
  card required**. 1 project, up to 3 services, 1 vCPU / 0.5 GB RAM per
  service, `*.up.railway.app` domain. New accounts also get a 30-day trial
  (one-time $5, no card, services do NOT sleep, up to 1 GB RAM).
  Source: https://docs.railway.com/pricing/free-plan (read 2026-12-10).
- **Caveat:** on the Free plan, services sleep after 5–10 min without
  outbound traffic and wake on the next request. A service holding an open
  MongoDB connection may stay awake (Railway docs: sleep is triggered by
  outbound inactivity), so the $5 may burn faster than a purely idle
  service. Always-on needs Hobby ($5/mo + card) — Waha's decision, not
  assumed.
- **Trial verification:** connecting Waha's GitHub account
  (`darifi23`) gives the Full Trial (full outbound network). Without it,
  the Limited Trial restricts outbound network access and ports — that
  would block the Atlas connection. Sign up with GitHub.

## Why not the alternatives

- **Fly.io:** Free plan exists since 2026-11-23, but WITHOUT a card it is
  only a one-time $1 credit expiring after 7 days, and machines auto-stop
  after 5 minutes of continuous runtime even when busy. The $5/month
  ongoing Free plan requires a card. Not viable for staging beyond a week.
  Source: https://docs.fly.io/about/free-plan (updated 2026-12-08).
- **Vercel serverless (backend):** wrong fit. Hobby is $0 / no card, but
  (a) Hobby is restricted to personal/non-commercial use and this is a
  commercial SaaS, (b) serverless functions have execution-time limits
  and cold starts, no long-lived workers, no websockets, and the
  in-process job queue cannot run after a response returns, (c) it would
  need repo code changes (a serverless wrapper + `vercel.json`) that do
  not exist and cannot be pushed from here. Vercel stays the frontend
  host only.
- **Render:** blocked — requires a payment card even for the Free tier;
  Waha already declined. Never add a card without his explicit approval.

## Blocker 1 — Railway account (Waha must do this himself)

No Railway account, CLI login, API token, or connector exists for this
agent. Waha must, in his own browser:

1. Go to https://railway.com and sign up / log in **with GitHub**
   (`darifi23`) — no card. This also starts the 30-day trial and
   verifies the account for the Full Trial.
2. New Project → Deploy from GitHub repo → `darifi23/COD-Commerce-OS`
   (private — the GitHub connection must be authorised by him).
3. Service settings — **apply the Railway deploy fix (§ above)**:
   **Root Directory empty / repo root (NOT `apps/server`)**, Build
   Command keep `npm run build`, Start Command `npm start`, Watch
   Paths `/apps/server/**`, `/packages/shared/**`, `/package.json`,
   `/package-lock.json`, `/railway.json`. Runtime Node 20+ (engines:
   `>=20` in `apps/server/package.json`). Railway injects `PORT`
   automatically; the server reads `env.PORT` (default 5000) and fails
   fast without `MONGODB_URI`.
4. Note the service URL (`https://<name>.up.railway.app`) and report it
   back so the frontend worker can set `VITE_API_URL`.

## Blocker 2 — MongoDB Atlas (Waha must do this himself)

- Database name for staging: **`cod-commerce-os-staging`** (per the
  staging task; note this differs from `docs/DEPLOYMENT_RUNBOOK.md` §6,
  which says `cod-commerce-os` — the task's explicit name wins).
- In Atlas (existing Cluster0): create the database
  `cod-commerce-os-staging` (created on first write; create a database
  user with least privilege for staging if one does not exist).
- **Network Access:** allow the backend host's IPs. Railway IPs are not
  static; per the KDP/Vercel precedent, `0.0.0.0/0` is the likely
  requirement. Waha must approve/apply this himself in Atlas →
  Network Access. Do NOT reuse the KDP or BaloBali databases.
- **NEVER invent a `MONGODB_URI`.** The agent cannot read the Atlas
  password from the Secure Vault and must not ask for it in chat.
- Waha pastes the real staging URI into Railway → service → Variables
  as `MONGODB_URI` (format:
  `mongodb+srv://<user>:<password>@<cluster>/cod-commerce-os-staging?retryWrites=true&w=majority`).
- Until he does, the server **fails fast at startup**
  (`MONGODB_URI is required outside test` in
  `apps/server/src/config/env.js`) and `/health` will not answer.

## Env vars to set in the Railway dashboard (names only — no values here)

Generate the secrets AT THE TIME of setting them (e.g.
`openssl rand -hex 32` for the JWT secrets, `openssl rand -hex 32`
for the encryption key). Never put values in code, chat, files, or git.

| Variable | Value / source |
|---|---|
| `NODE_ENV` | `staging` |
| `PORT` | Railway injects this automatically; do not set manually |
| `MONGODB_URI` | Waha fills in (see Blocker 2) |
| `JWT_ACCESS_SECRET` | Fresh random, ≥ 32 chars (generate: `openssl rand -hex 32`) |
| `JWT_REFRESH_SECRET` | Fresh random, ≥ 32 chars, **different from the access secret** |
| `JWT_ACCESS_EXPIRES_IN` | `15m` (default) |
| `JWT_REFRESH_EXPIRES_DAYS` | `7` (default) |
| `BCRYPT_COST` | `12` (default) |
| `CLIENT_URL` | `https://cod-commerce-os-staging.vercel.app` (PLACEHOLDER — correct it to the real frontend URL once the frontend worker reports it) |
| `QUEUE_DRIVER` | `in_process` (no Redis) |
| `INTEGRATION_ENCRYPTION_KEY` | Fresh 64 hex chars (generate: `openssl rand -hex 32`); required before any integration saves credentials |
| `COOKIE_SECURE` | Leave unset/false for staging (only `true` in production) |

NOT set (nothing exists yet): `REDIS_URL`, `WHATSAPP_*`, `CARRIER_*`,
`SMTP_*` / `EMAIL_FROM`, `S3_*`, any billing vars. BullMQ is untested
against live Redis — do not enable `QUEUE_DRIVER=bullmq` on staging
until job processing is verified.

## Verify after deploy (in order)

1. `GET https://<railway-service>/health` must eventually return
   `{"success":true,"data":{"status":"ok","version":"0.1.0","db":"connected"}}`.
   Expect failure/startup crash until `MONGODB_URI` is set — that is the
   designed fail-fast behaviour, not a bug.
2. `GET https://<railway-service>/version` →
   `{"success":true,"data":{"apiVersion":"v1","version":"0.1.0"}}`.
3. Then the runbook §7 smoke: register → login → workspace → store →
   product → order → delivered → reconciliation shows delivered COD
   outstanding (never settled without a payout) → profit report.

## Repo state notes

- Local tree `~/workspace/cod-commerce-os/` is **not a git repo**
  (no `.git`); GitHub head per the task is `4f076859`. The
  repo-root `railway.json` created here is local-only until someone
  commits and pushes it with Waha's approval.
- Server entry verified: `apps/server/package.json` `start` =
  `node src/index.js`; `src/index.js` connects to MongoDB first
  (fatal if it fails), starts the BullMQ worker only when
  `QUEUE_DRIVER=bullmq`, then listens on `env.PORT`.
- **Blocked on the redeploy:** Nixpacks running `npm ci` (workspaces)
  + `npm run build` on Railway's builder and the service starting
  with the real Railway env vars with `/health` answering
  `db:"connected"` are still unproven — see "Railway deploy fix"
  above. No secrets were created or set.
- `apps/server/.env.example` does not exist; the canonical list is the
  repo-root `.env.example`.
