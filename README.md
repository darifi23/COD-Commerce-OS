# COD Commerce OS

Multi-tenant SaaS platform for e-commerce businesses operating with **Cash on Delivery (COD)**.
Initial target market: **Morocco**, with the architecture prepared for future expansion into MENA and international markets.

> **Status: Phase 0 — docs + project skeleton only.**
> No business logic, auth, orders, finance, or integrations exist yet. The server is a
> `/health` stub and the client is a static placeholder page. Nothing in this repo
> pretends to be a working product. See [docs/DEVELOPMENT_ROADMAP.md](docs/DEVELOPMENT_ROADMAP.md)
> and [docs/CHECKLIST.md](docs/CHECKLIST.md) for what comes next.
>
> GitHub remote (created 2026-12-09, public, empty at creation): `darifi23/COD-Commerce-OS`.
> **Not yet pushed — pushing awaits Phase 0 completion and Waha's explicit approval.**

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
│   └── DEPLOYMENT.md             # hosting, env vars, CI, cost notes
├── apps/
│   ├── server/                   # Express API
│   │   ├── package.json
│   │   └── src/
│   │       ├── index.js          # Phase 0 stub: env + /health only
│   │       ├── config/           # Phase 1+
│   │       ├── middleware/       # auth, tenant, permissions, errors — Phase 1+
│   │       ├── models/           # Mongoose schemas — Phase 1+
│   │       ├── routes/           # /api/v1/* — Phase 1+
│   │       ├── services/         # business logic (never in controllers) — Phase 1+
│   │       ├── adapters/         # third-party provider adapters — Phase 4+
│   │       ├── integrations/     # Phase 4+
│   │       ├── jobs/             # background jobs — Phase 4+
│   │       └── utils/
│   │   └── tests/                # Vitest + Supertest — Phase 1+
│   └── client/                   # React app
│       └── src/
│           ├── main.jsx          # Phase 0 placeholder page
│           ├── components/  pages/  hooks/  services/
│           ├── contexts/  lib/  i18n/       # i18n: EN / FR / AR (RTL) — Phase 1+
│           └── public/
└── packages/
    └── shared/                   # shared validation / constants (Phase 1+, if needed)
```

Docs not yet written (planned, per the master prompt §22): `docs/PRODUCT_REQUIREMENTS.md`,
`docs/SYSTEM_ARCHITECTURE.md`, `docs/DATABASE_SCHEMA.md`, `docs/API_DOCUMENTATION.md`.
They are produced during Phase 1, once schemas and API contracts are defined — not invented in Phase 0.

## How to run

**Phase 0 has nothing runnable as a product.** The commands below only verify the skeleton.

```bash
# 1. Install (root workspaces + both apps)
npm run install:all

# 2. Environment (server only for now)
cp .env.example apps/server/.env
# Edit apps/server/.env — set a real MONGODB_URI and JWT_SECRET.
# Without MONGODB_URI the server still starts, but with no database.

# 3. Start the stub server (health check only)
npm --prefix apps/server run dev
# GET http://localhost:5000/health  ->  {"success":true,"status":"ok"}

# 4. Client placeholder (once Vite config lands in Phase 1)
npm --prefix apps/client run dev
```

Root scripts (`npm run dev/test/lint/build`) currently **fail honestly with a message**
explaining Phase 1 is not implemented — they do not fake a passing result.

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

## Licence

Private — all rights reserved. Not open source.
