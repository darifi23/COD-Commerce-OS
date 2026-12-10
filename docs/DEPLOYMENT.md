# COD Commerce OS — Deployment

> Phase 0 has no deployed environment. This document is the deployment **plan**:
> where things will run, what it will cost, what must be decided, and what must
> never be done without the user's explicit approval.
>
> **Phase 6 status (2026-12-10): still no deployed environment.** No staging
> and no production deployment exist yet — the runbook
> ([DEPLOYMENT_RUNBOOK.md](DEPLOYMENT_RUNBOOK.md)) is the procedure to
> follow when Waha approves the first staging deploy; until then, every
> verification runs locally against `mongodb-memory-server`.

## Target topology (Phases 1–6)

```
Merchant browser / phone
        │
        ▼
Vercel ──► Frontend (React/Vite static build)
        │
        ▼ (https, /api/v1)
Node.js host ──► Backend API (Express) + workers (BullMQ, Phase 4+)
        │                │
        ▼                ▼
MongoDB Atlas     Redis (Phase 4+, only if jobs require it)
S3-compatible storage (uploads/CSVs, Phase 2+)
```

One backend deployment serves API + workers in the MVP (modular monolith — no
microservices). Frontend and backend are deployed independently so either can be
rolled back alone.

## Frontend — Vercel

- Project from `apps/client`, build command `npm run build`, output `dist`.
- Environment variables in the Vercel dashboard: `VITE_API_URL` (backend URL).
- Preview deployments per PR; production only from `main`.
- Vercel is already connected and proven for the user's other projects
  (KDP Intelligence frontend runs there).

## Backend — hosting options

The backend needs a Node.js host that can run a long-lived Express server (and,
from Phase 4, background workers). Evaluation criteria: free-tier availability,
no payment card required, MongoDB Atlas connectivity, deploy-from-GitHub, logs.

| Option | Notes | Cost note |
|---|---|---|
| **Vercel (serverless functions)** | Backend as serverless functions; proven account already exists. Trade-offs: cold starts, execution-time limits, long-lived workers don't fit — BullMQ workers would need a separate host. Best for API-only phases; reassess at Phase 4. | Free tier available; verify limits before Phase 4 |
| **Railway** | Long-lived Node service, simple GitHub deploys, good fit for API + workers. | Free trial credits, then usage-based — confirm current free allowance before committing |
| **Fly.io** | Long-lived service, generous free allowance historically, runs close to users. | Free allowance exists but terms change — verify at decision time |
| **Render** | Would otherwise fit, but **blocked for now** (see below) | — |

### ⚠️ Render — do not use without explicit approval

Waha **declined to add a payment card for Render's free tier**: Render requires a
payment card on file even for the Free $0/month service, with a temporary $1
authorization. He declined, so no Render service was created and nothing was paid.
**Do not add a card to Render (or any provider) without his explicit approval.**
If Render is ever reconsidered, that decision — and the card — is his, not the agent's.

**Recommendation:** start Phase 1 development locally + evaluate **Vercel serverless
for the API** against **Railway / Fly.io for a long-lived service** before Phase 1
ends, and record the decision here with the measured free-tier limits. The Phase 4
worker requirement is the deciding factor: if workers must be long-lived, a
serverless-only backend is the wrong choice.

## Database — MongoDB Atlas

- **Decision pending:** whether to reuse the existing Atlas **Cluster0** (which already
  hosts the `balobali` database and KDP data) with a new `cod-commerce-os` database,
  or to create a separate cluster/project.
- Reuse pros: no new account/setup, existing network-access rules already allow the
  user's hosts. Reuse cons: shared-cluster blast radius, harder cost attribution,
  and the KDP audit lesson — old indexes left in a shared cluster caused real bugs.
- **Default until decided:** develop against a local MongoDB / `mongodb-memory-server`
  for tests, and a dedicated Atlas database (same or new cluster — user's call) for
  staging/production. The connection string is only ever in env vars.
- Atlas Network Access must allow the backend host's IPs (0.0.0.0/0 was needed for
  Vercel in the KDP project — note it as a deliberate, documented choice, not a default).
- Backups: Atlas continuous backup / snapshots enabled on the production cluster
  before pilot merchants' data exists (Phase 6 checklist).

## Environment variables

Per environment (local / staging / production), set in the hosting dashboard —
never in git. Full list with placeholders: `.env.example`.

| Variable | Required from | Notes |
|---|---|---|
| `NODE_ENV` | Phase 1 | `development` / `staging` / `production` |
| `PORT` | Phase 1 | Backend listen port |
| `MONGODB_URI` | Phase 1 | Atlas URI with real credentials, per environment |
| `JWT_SECRET` | Phase 1 | ≥ 32 random chars, unique per environment, never the placeholder |
| `JWT_EXPIRES_IN` | Phase 1 | e.g. `7d` (revisit at Phase 6 review) |
| `CLIENT_URL` | Phase 1 | Exact frontend origin for CORS + cookies |
| `COOKIE_SECURE` | Phase 1 | `true` in production |
| `S3_*` | Phase 2+ | Only when file storage lands |
| `REDIS_URL` | Phase 4 | Only if BullMQ is introduced |
| `WHATSAPP_*` | Phase 4 | Only with real Meta credentials |
| `CARRIER_*` | Phase 4 | Only with real carrier credentials |
| `AI_*` | Phase 5 | Only with approved provider + budget |
| `SMTP_*` / `EMAIL_FROM` | Phase 1/6 | Password reset + notifications |

**Pre-deploy check (every environment):** `JWT_SECRET` is not the `.env.example`
placeholder; `MONGODB_URI` points at the intended database (not production from
staging); `COOKIE_SECURE=true` in production; `CLIENT_URL` is the exact deployed origin.

## CI checks (from Phase 1)

Every push / PR runs:

1. `npm --prefix apps/server test` — Vitest + Supertest, must exit 0.
2. `npm --prefix apps/client run build` — Vite production build, must succeed.
3. Lint (once configured in Phase 1.1).
4. `npm audit` — known critical vulnerabilities fail the build or are documented
   with a reason and a fix date.

No deploy to staging/production from a red build. Staging deploys automatically
from `main`; production deploys only on an explicit release/tag (or manual promote
from staging) — decided with the user at Phase 6.

## Environments

| Environment | Purpose | Data |
|---|---|---|
| Local | Development | Local Mongo / memory server; fake data only |
| Staging | Pre-release verification, Playwright E2E, pilot rehearsal | Seeded fake data; resettable |
| Production | Pilot merchants (Phase 6) | Real merchant data; backups on; no test data |

## Rollback

- Frontend: Vercel instant rollback to a previous deployment.
- Backend: redeploy the previous GitHub commit/tag; database migrations (when they
  exist) must be backwards-compatible or carry an explicit rollback step — no
  destructive migration without a backup.
- A bad deploy is rolled back first and investigated second.

## Cost control (low operating cost is a product requirement)

- Free tiers first (Vercel, Atlas M0, Railway/Fly.io free allowance); upgrade only
  on measured need, with the user approving any spend.
- No paid service is subscribed to, and no payment card is added to any provider,
  without the user's explicit approval — this includes Render (see above).
- AI usage (Phase 5) is capped per workspace and tracked; the gateway must fail
  closed (feature off) rather than run up an uncapped bill.
- Monthly cost review: list every paid service and its spend in the pilot phase.

## Open deployment decisions (need the user)

1. **Atlas:** reuse Cluster0 with a new database, or a separate cluster/project?
2. **Backend host:** Vercel serverless vs Railway vs Fly.io — decide before Phase 1 ends.
3. **Domain:** use a subdomain/domain the user owns, or the providers' default URLs
   for staging?
4. **Email provider:** for password reset / notifications (Phase 1/6) — which provider?
