# COD Commerce OS

Multi-tenant SaaS platform for e-commerce businesses operating with **Cash on Delivery (COD)**.
Initial target market: **Morocco**, with the architecture prepared for future expansion into MENA and international markets.

> **Status: Phases 0–5 complete (local only, not yet pushed); Phase 6 (Beta) in progress — tasks 6.5–6.8 done 2026-12-10, tasks 6.1–6.4 are parallel work.**
> The product is real and tested: auth + multi-tenant workspaces, orders + lifecycle, Delivered Profit Intelligence finance, mock WhatsApp/carrier integrations, automation, returns, AI Gateway (deterministic/mock only), and billing/subscriptions with server-side plan limits (manual provider — no payment collected). **Nothing is deployed to production and nothing is launched**: no staging/production environment exists yet, live WhatsApp/carrier/AI end-to-end is blocked on credentials Waha has not provided, and the launch go/no-go is Waha's decision (see [docs/LAUNCH_READINESS.md](docs/LAUNCH_READINESS.md)).
> See [docs/DEVELOPMENT_ROADMAP.md](docs/DEVELOPMENT_ROADMAP.md) and [docs/CHECKLIST.md](docs/CHECKLIST.md) for status per task.
>
> GitHub remote (created 2026-12-09, public): `darifi23/COD-Commerce-OS`.
> **Pushing awaits Waha's explicit approval for each phase.**

## What it is

COD Commerce OS helps COD merchants:

- Manage orders, customers, products and inventory.
- Confirm orders and track shipments.
- Manage returns and exchanges.
- Reconcile COD payments with carriers.
- Calculate **actual delivered-order profitability** — not vanity revenue.
- Automate repetitive operational tasks.
- Integrate with WhatsApp, e-commerce platforms, shipping carriers and marketing tools.
- Use AI to improve operational efficiency.

## Delivered Profit Intelligence

This is the core product positioning — not a basic order dashboard.

The system distinguishes, at every level:

| Concept | Meaning |
|---|---|
| Created / Confirmed / Shipped orders | Pipeline volume, **not** money in hand |
| Delivered orders | Physically delivered — still **not** money collected |
| Revenue collected | COD cash actually settled by the carrier |
| COD awaiting settlement | Delivered but not yet paid out by the carrier |
| Product / delivery / packaging / ads / other costs | Real costs, allocated transparently |
| Net profit | Delivered revenue collected − all costs, never double-counting returns |

**Rule: an order is never treated as financially collected merely because its status is `Delivered`.**
Financial reconciliation is a distinct domain from order status, with its own ledger
and its own audit trail. Every profit figure shown must be explainable down to its
calculation breakdown. Default currency: **MAD**. Default timezone: **Africa/Casablanca**.

## Tech stack

JavaScript throughout. No TypeScript unless explicitly requested. No microservices in the MVP — a modular monolith with clear module boundaries.

| Layer | Choice |
|---|---|
| Frontend | React 18, Vite 5, Tailwind CSS 3, React Router 6, TanStack Query 5, React Hook Form 7, Zod, Recharts, lucide-react |
| Backend | Node.js 20+, Express 4, MongoDB / Mongoose 8, REST API (`/api/v1/`), Socket.IO when realtime is needed |
| Database | MongoDB Atlas |
| Jobs / realtime | Redis + BullMQ when required (Phase 4) |
| File storage | S3-compatible storage |
| Testing | Vitest, Supertest, Playwright |
| Hosting | Vercel (frontend); Node.js host for backend/workers — see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) |

Before adding any dependency, the reason, maintenance, security and cost implications
must be assessed (see the master prompt, §4). Versions in `apps/server/package.json` and
`apps/client/package.json` match the versions already proven in the KDP Intelligence
project where possible.

## Repository layout

```
cod-commerce-os/
├── README.md
├── package.json                  # npm workspaces (apps/*), honest placeholder scripts
├── .env.example                  # placeholders only — no real secrets
├── .gitignore
├── docs/
│   ├── DEVELOPMENT_ROADMAP.md    # Phases 1–6, acceptance criteria, exit gates, estimates
│   ├── CHECKLIST.md              # living task checklist (status / owner / phase)
│   ├── TESTING_STRATEGY.md       # Vitest + Supertest + Playwright, priority matrix
│   ├── SECURITY.md               # auth, tenancy, secrets, Morocco PDPA (Law 09-08)
│   ├── DEPLOYMENT.md             # hosting, env vars, CI, cost notes
│   ├── DEPLOYMENT_RUNBOOK.md     # step-by-step deploy/rollback/health checks (Phase 6)
│   ├── PILOT_ONBOARDING.md       # pilot checklist + staging access + what to test (Phase 6)
│   ├── LAUNCH_READINESS.md       # go / no-go report for Waha (Phase 6)
│   ├── PRODUCT_REQUIREMENTS.md   # product contract
│   ├── SYSTEM_ARCHITECTURE.md    # architecture, permission matrix
│   ├── DATABASE_SCHEMA.md        # all collections + indexes
│   ├── API_DOCUMENTATION.md      # /api/v1 contract, reconciled to the real API
│   ├── AUTOMATION_AND_AI.md      # automation rules + AI Gateway
│   └── INTEGRATION_SETUP.md      # per-provider setup, webhook contract
├── apps/
│   ├── server/                   # Express API
│   │   ├── package.json
│   │   └── src/
│   │       ├── index.js          # env + /health + listen
│   │       ├── config/           # env validation, DB, CORS
│   │       ├── middleware/       # auth, tenant, permissions, errors, rate limits
│   │       ├── models/           # Mongoose schemas (incl. Subscription, PilotFeedback)
│   │       ├── routes/           # /api/v1/* (auth, workspaces, orders, finance, billing, …)
│   │       ├── services/         # business logic (never in controllers) — incl. billingService
│   │       ├── adapters/         # third-party provider adapters — Phase 4+
│   │       ├── integrations/     # Phase 4+
│   │       ├── jobs/             # background jobs — Phase 4+
│   │       └── utils/
│   │   └── tests/                # Vitest + Supertest — Phases 1–6 (see CHECKLIST.md for counts)
│   └── client/                   # React app
│       └── src/
│           ├── main.jsx          # app entry
│           ├── components/  pages/  hooks/  services/   # incl. Billing page + billing service
│           ├── contexts/  lib/  i18n/       # i18n: EN / FR / AR (RTL), 1,131 keys, 0 missing
│           └── public/
└── packages/
    └── shared/                   # shared validation / constants / errors / permissions
```

All docs are written and current as of Phase 6 (2026-12-10); see
[docs/CHECKLIST.md](docs/CHECKLIST.md) for per-task status.

## How to run

```bash
# 1. Install (root workspaces + both apps)
npm run install:all

# 2. Environment (server only for now)
cp .env.example apps/server/.env
# Edit apps/server/.env — set a real MONGODB_URI and JWT secrets.
# Tests use mongodb-memory-server and never touch Atlas; local dev can
# use a local MongoDB or a dedicated Atlas database (see DEPLOYMENT.md —
# the Atlas cluster/database choice is still Waha's decision).

# 3. Start the API server
npm --prefix apps/server run dev
# GET http://localhost:5000/health  ->  {"success":true,"status":"ok", ...}

# 4. Start the client
npm --prefix apps/client run dev
# Vite serves the React app (default http://localhost:5173) and proxies
# /api to the local server in dev.

# 5. Tests (server) + client build/lint
npm --prefix apps/server test
npm --prefix apps/client run build
npm --prefix apps/client run lint
```

Root scripts that work: `npm run dev` (server), `npm test` (server tests),
`npm run build` (server syntax check). `npm run dev:client` /
`npm run build:client` still fail honestly with a message (the client
is run from `apps/client` directly: `npm --prefix apps/client run dev|build`).

### Environment setup

All variables are documented in `.env.example` (placeholders only, no real secrets).
Required for Phase 1: `MONGODB_URI`, `JWT_SECRET` (≥ 32 random chars, unique per
environment), `CLIENT_URL`, `PORT`, `NODE_ENV`, `COOKIE_SECURE`.
Phase 4/5 variables (WhatsApp, carriers, AI, Redis, S3) are listed commented-out and
must stay empty until those phases are approved and real credentials exist.
Never put a real secret in `.env.example`, in git, or in frontend code.

## Principles (non-negotiable)

1. **Tenant isolation is enforced on the server** — every tenant record carries
   `workspaceId`; every query enforces it; the frontend-supplied `workspaceId` is
   never trusted without a membership check.
2. **Business logic lives in services, not controllers.** Adapters isolate third parties.
3. **No fake functionality.** A feature is complete only when backend logic, validation,
   error states, permissions and tests work — not when a page renders.
4. **Money is exact.** Decimal-safe (integer-centime) calculations, documented rounding,
   no double-counting of returns.
5. **Small, verifiable steps.** No phase starts until the previous phase passes its
   exit gate (see roadmap).

## Documentation

- [Development Roadmap](docs/DEVELOPMENT_ROADMAP.md) — Phases 1–6
- [Task Checklist](docs/CHECKLIST.md) — living status tracker
- [Testing Strategy](docs/TESTING_STRATEGY.md)
- [Security](docs/SECURITY.md)
- [Deployment](docs/DEPLOYMENT.md)
- [Deployment Runbook](docs/DEPLOYMENT_RUNBOOK.md) — how to deploy, check, and roll back
- [Pilot Onboarding](docs/PILOT_ONBOARDING.md) — pilot checklist and staging access
- [Launch Readiness](docs/LAUNCH_READINESS.md) — go / no-go report for Waha

## Licence

Private — all rights reserved. Not open source.
