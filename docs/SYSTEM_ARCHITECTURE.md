# COD Commerce OS — System Architecture

| Field | Value |
|---|---|
| Status | **Phase 0 — Draft for approval** (do not implement Phase 1 until approved) |
| Date | 2026-12-09 |
| Product | COD Commerce OS — multi-tenant SaaS for Cash-on-Delivery e-commerce, Morocco first, MENA-ready |
| Stack | JavaScript only (no TypeScript unless explicitly requested) · Node.js ≥ 20 · Express 4 · Mongoose 8 · MongoDB Atlas · React 18 + Vite 5 · Tailwind CSS 3 · Vitest / Supertest / Playwright |
| Architecture | **Modular monolith** — explicitly NOT microservices for the MVP |
| Default currency | MAD (Moroccan dirham) · Default timezone `Africa/Casablanca` · Default locales EN / FR / AR (RTL) |

> **Quality bar (from the master prompt).** A feature is not complete because its page
> renders. It is complete when its backend logic, validation, error states, permissions,
> and tests work. **No fake functionality presented as completed functionality** — an
> unimplemented integration, AI feature, or carrier is shown in the UI as *Not connected /
> Coming soon*, never as working.

---

## 1. What the system is — and is not

### 1.1 Product positioning: Delivered Profit Intelligence

COD Commerce OS is not a basic order dashboard. Its core differentiation is that a
merchant can answer, from real data: *"How much money did I actually keep from delivered
orders, after product, shipping, packaging, returns, ads, and fees?"*

That forces three architectural consequences:

1. **Order status ≠ money status.** `Delivered` does not mean collected. Money moves
   through a separate, auditable path: `expected COD → delivered COD → carrier-settled →
   reconciled`. See §7 and `DATABASE_SCHEMA.md` §9 / §19.
2. **Finance is a first-class domain**, not a report bolted onto Orders. A financial
   ledger, cost configuration, and COD reconciliation are their own module
   (`finance`), with their own service, tests, and calculation rules.
3. **Every profit figure must show its breakdown.** If a number cannot be explained
   line-by-line (revenue − product cost − outbound shipping − return shipping −
   packaging − allocated ads − fees − other expenses = net profit), it must not be
   displayed as a headline metric.

### 1.2 Scope boundaries (MVP)

| In scope (Phases 1–6) | Explicitly out of scope for the MVP |
|---|---|
| Multi-tenant workspaces, roles, stores | Multi-warehouse inventory (schema is extensible; one logical warehouse in MVP) |
| Orders, lifecycle, events, CSV import/export | Complex visual workflow editor (automation is rule-based, form-driven) |
| Customers / CRM metrics from order history | Credit scoring / unsupported customer assumptions |
| Products, variants, controlled stock movements | POS, accounting-suite sync |
| Finance ledger, profit, COD reconciliation | Payment-gateway checkout (COD only in MVP) |
| WhatsApp (official API) + one carrier, via adapters | Every Moroccan carrier at once; Meta CAPI is *prepared*, not built, in MVP |
| Rule-based automation, AI Gateway abstraction | Any AI action that moves money or changes an order without human authorisation |
| EN / FR / AR (RTL) | Any other locale in MVP |

---

## 2. Provenance — what is reused, what deliberately differs

This project does not start from zero. It reuses conventions already proven in
Waha's existing codebases, and changes them only where the master prompt requires it.

### 2.1 Reused from KDP Intelligence (`~/workspace/kdp-intelligence/`)

| Convention | Source in KDP | Reused in COD as |
|---|---|---|
| ES modules (`"type": "module"`), Node ≥ 20 | `server/package.json`, `client/package.json` | Same, in `apps/server` and `apps/client` |
| Express 4 + Mongoose 8 + `dotenv` + `helmet` + `cors` + `express-rate-limit` + `morgan` + `cookie-parser` | `server/package.json` | Same core server dependencies (see §9.1) |
| JWT in an **http-only cookie** (`secure` in prod, `sameSite: lax` dev / `none` prod), Bearer fallback for API clients | `src/middleware/auth.js` — `requireAuth`, `authCookieOptions` | Same, see §6.1 |
| Workspace resolution: `x-workspace-id` header, else `?workspaceId=` / `body.workspaceId`, else earliest membership; membership verified in DB before `req.workspaceId` is set | `src/middleware/auth.js` — `workspaceScope` | Same pattern, hardened: **no silent default in COD** — see §6.2 |
| Role check middleware `requireRole(...)` | `src/middleware/auth.js` | Same, with the COD 5-role set (§6.3) |
| Consistent API envelope `{ success, data, meta, error }` | `src/utils/ApiResponse.js` — `sendSuccess` / `sendError` | Same envelope, moved to `packages/shared` so client and server share it (§3.3, §8) |
| Zod request validation in middleware; central error handler; `ApiError` with codes | `src/middleware/validate.js`, `src/middleware/errorHandler.js`, `src/utils/errors.js` | Same |
| Layering: `routes → services → models`, business logic in services, never in controllers | `src/routes/*`, `src/services/*` | Same, enforced per module (§4) |
| `workspaceId` on every tenant model + workspace-scoped unique indexes (e.g. `{ workspaceId, asin }` unique sparse) | `src/models/*.js` | Same, generalised to every COD entity (§6.2, `DATABASE_SCHEMA.md`) |
| Vitest + `mongodb-memory-server` + Supertest-style integration tests | `server/package.json`, `server/tests/` | Same test stack (§11) |
| Client: React 18 + Vite + Tailwind + React Router 6 + TanStack Query 5 + React Hook Form 7 + Zod + Recharts | `client/package.json` | Same client stack (§9.2) |
| `packages/shared`-style shared helpers (`money`, `currency`, `pagination`) | `server/src/utils/money.js`, `currency.js`, `pagination.js` | Moved into `packages/shared/src/` so both apps import one copy |

### 2.2 Reused from BaloBali (`~/workspace/balobali-apk/abaya-app/server/`)

| Convention | Source | Reused / adapted |
|---|---|---|
| Single-product COD order shape: customer (name/phone/address/city), items with snapshot name/colour/size/price/qty, subtotal, delivery fee, total, `paymentMethod: 'COD'`, source channel | `src/models/Order.js` | The *domain shape* is the seed for COD `Orders`/`OrderItems` — but see §2.3: it is **not** copied as-is |
| Email notification on new COD order via a service (`notifyOrder.js`), order saves even if notification fails | `src/services/notifyOrder.js` | Same failure-isolation principle generalised: notifications / WhatsApp / carrier calls never block or roll back the order write; they run as jobs (§10) |
| Nodemailer / Gmail app-password pattern for merchant mail | `NOTIFICATIONS.md` | Kept only as the *merchant notification* channel; it is not the WhatsApp channel and not a substitute for carrier webhooks |

### 2.3 Where COD deliberately differs — and why

| KDP / BaloBali behaviour | COD decision | Reason |
|---|---|---|
| KDP stores money as **Decimal128** (`src/utils/money.js`: `toDecimal128` / `fromDecimal128`, `round2`) | **COD stores money as INTEGER minor units (centimes)** — see §7 | Decimal128 is exact in MongoDB but awkward in JSON (serialises as `{"$numberDecimal": "249.00"}`), in aggregations, and in client code; every consumer must remember to convert. Integers are exact in JS, JSON, MongoDB aggregations, and CSV. `24900` unambiguously means 249.00 MAD. This is the single most important money decision in the system and it is irreversible once data exists — hence it is fixed in Phase 0, not Phase 3. |
| BaloBali stores prices as plain JS `Number` (float) | Same integer-minor-units rule; **no float money anywhere** | `0.1 + 0.2`-class errors and `249.99`-style rounding drift are unacceptable in a ledger. Floats are banned for money by lint/review, not just by convention. |
| BaloBali: single tenant, global `orderNumber` unique, 5-status enum (`pending/confirmed/shipped/delivered/cancelled`), items embedded in the order, no events | Multi-tenant; `orderNumber` unique **per workspace**; 11-state lifecycle + separate `paymentStatus` + `shippingStatus`; `OrderItems` as a separate collection; append-only `OrderEvents` | Single-tenant shortcuts do not survive multi-tenancy, audit, or reconciliation. Embedded items cannot be queried, paginated, or corrected independently at COD volume. |
| KDP `workspaceScope` silently falls back to the user's earliest workspace when none is supplied | **COD: no silent default.** A tenant-scoped request without a resolvable workspace is rejected (`NO_WORKSPACE`, 403) | Silent defaults are how cross-tenant leaks happen when a user gains a second workspace. Explicitness is cheaper than an incident. The client always sends `x-workspace-id` after onboarding/workspace selection. |
| KDP roles: `owner / admin / member / viewer` (membership) + global `user / admin` | COD roles: **Owner / Admin / Manager / Operator / Viewer** (§6.3) | COD operations need a middle tier (Manager can confirm/ship; Operator can confirm but not delete or change finance settings; Viewer is read-only). `member` was ambiguous. |
| KDP: money helpers live in the server only | Money, phone, pagination, and error-code constants live in **`packages/shared`** | Client must format the same centime values the server stores; two copies drift. One source of truth. |

---

## 3. Repository layout

The skeleton already exists at `~/workspace/cod-commerce-os/` and matches this layout.
Do not restructure it without a Phase 0 amendment.

```
cod-commerce-os/
├── README.md                          # product + quickstart (Phase 1)
├── package.json                       # root scripts only: dev / test / build / lint
├── .env.example                       # every variable documented; NO real secrets
├── .gitignore
│
├── apps/
│   ├── server/                        # Express API + workers (modular monolith)
│   │   ├── package.json               # "type": "module", engines node >=20
│   │   ├── src/
│   │   │   ├── index.js               # entry: creates app, starts HTTP + Socket.IO
│   │   │   ├── app.js                 # express app factory (testable without listen)
│   │   │   ├── config/
│   │   │   │   ├── env.js             # zod-validated env; fail fast on missing required vars
│   │   │   │   ├── db.js              # Mongoose connect, index creation, graceful shutdown
│   │   │   │   ├── cors.js            # allow-list from env, credentials: true
│   │   │   │   └── i18n.js            # server-side locale catalogues (emails/messages)
│   │   │   ├── middleware/
│   │   │   │   ├── auth.js            # requireAuth, workspaceScope, requireRole, requirePermission
│   │   │   │   ├── validate.js        # zod body/query/params validation
│   │   │   │   ├── errorHandler.js    # central handler; ApiError → envelope; no stack in prod
│   │   │   │   ├── rateLimit.js       # global + auth + webhook limiters
│   │   │   │   ├── audit.js           # audit-log writer helper (not a logger)
│   │   │   │   └── upload.js          # multer → S3-compatible staging, size/type limits
│   │   │   ├── models/                # Mongoose schemas — ONE file per collection (§DATABASE_SCHEMA.md)
│   │   │   ├── routes/                # thin: auth → validate → service → response. No business logic.
│   │   │   │   └── v1/                # all routes versioned under /api/v1
│   │   │   ├── services/              # business logic, one service per module (§4)
│   │   │   ├── adapters/              # provider-agnostic interfaces + implementations (§5)
│   │   │   │   ├── whatsapp/          #   whatsapp.adapter.js (interface) + metaCloud.js
│   │   │   │   ├── carriers/          #   carrier.adapter.js + <carrier>.js (one file per carrier)
│   │   │   │   ├── ecommerce/         #   ecommerce.adapter.js + youcan.js + shopify.js
│   │   │   │   └── meta/              #   metaCapi.adapter.js (prepared; Phase 4+)
│   │   │   ├── ai/                    # AI Gateway (§5.5): gateway.js, providers/, usage.js
│   │   │   ├── jobs/                  # job definitions + queue interface (§10)
│   │   │   │   ├── queue.js           #   Queue interface (enqueue/delay/retry) — see §10
│   │   │   │   ├── inProcessQueue.js  #   MVP implementation (no Redis required)
│   │   │   │   ├── bullmqQueue.js     #   Redis/BullMQ implementation (enabled by env)
│   │   │   │   └── handlers/          #   one handler per job type
│   │   │   ├── utils/                 # errors.js, logger.js, pagination.js, phone.js, idempotency.js
│   │   │   └── workers/
│   │   │       └── worker.js          # optional separate process running BullMQ workers (Phase 4)
│   │   └── tests/                     # vitest; unit/ + integration/ + fixtures/
│   │
│   ├── client/                        # React + Vite SPA
│   │   ├── package.json
│   │   ├── vite.config.js
│   │   ├── tailwind.config.js
│   │   ├── src/
│   │   │   ├── main.jsx, App.jsx
│   │   │   ├── i18n/                  # en.json, fr.json, ar.json — NO hardcoded UI strings
│   │   │   ├── lib/                   # api.js (fetch wrapper, envelope-aware), money.js, phone.js
│   │   │   ├── contexts/              # AuthContext, WorkspaceContext, ThemeContext, FiltersContext
│   │   │   ├── hooks/                 # useWorkspace, useDebounce, useClickOutside, …
│   │   │   ├── components/
│   │   │   │   ├── ui/                # Button, Card, Table, Badge, Dialog, Input, Select, Skeleton, EmptyState, StatCard
│   │   │   │   └── …                  # Layout, Sidebar, Topbar, BottomNav (mobile), DateFilter
│   │   │   ├── pages/                 # Login, Register, Onboarding, Dashboard, Orders, Customers,
│   │   │   │                          # Products, Shipping, Finance, Analytics, Automation,
│   │   │   │                          # Integrations, Team, Settings, Billing
│   │   │   └── services/              # one API client per domain (orders.js, finance.js, …)
│   │   └── public/
│   │
│   └── docs/  (this folder)
│       ├── SYSTEM_ARCHITECTURE.md     # this file
│       ├── DATABASE_SCHEMA.md
│       ├── PRODUCT_REQUIREMENTS.md    # Phase 0/1
│       ├── API_DOCUMENTATION.md       # generated from contracts in §8 + zod schemas
│       ├── SECURITY.md
│       ├── DEVELOPMENT_ROADMAP.md
│       ├── TESTING_STRATEGY.md
│       └── DEPLOYMENT.md
│
└── packages/
    └── shared/                        # framework-free JS shared by server + client
        └── src/
            ├── money.js               # centimes ↔ display, half-up rounding, currency formatting
            ├── phone.js               # Moroccan phone normalisation (+212) — §6.4
            ├── errors.js              # error codes shared by API + UI
            ├── pagination.js          # page/limit/sort parsing + meta shape
            └── orderStatus.js         # lifecycle enum + allowed-transition map (single source)
```

**Monorepo mechanics.** No monorepo tooling (Turborepo/Nx) in the MVP — that is
premature optimisation. The root `package.json` holds only orchestration scripts
(`dev`, `test`, `build`, `lint`) that delegate with `npm --prefix`. `packages/shared`
is imported by relative path in the MVP (`../../packages/shared/src/money.js`) and
may become a workspace package later, only if a second consumer actually needs it.
`apps/server` and `apps/client` deploy independently (see §12).

---

## 4. Modular monolith — module boundaries

One deployable server, with **hard internal boundaries**. A module may only be
imported through its public surface (`routes/*` → `services/<module>Service.js`).
Cross-module data access goes through the owning service, never by importing
another module's Mongoose model directly from a route or a different service —
except for the two genuinely shared primitives: `User`/`Workspace`/`WorkspaceMember`
(auth context) and `AuditLog` (audit writer). Violations are a code-review failure,
not a style nit: they are what turn a monolith into a big ball of mud.

| Module | Owns (collections) | Public service surface (examples) | Depends on |
|---|---|---|---|
| **auth** | `Users`, `WorkspaceMembers` (with workspaces) | `register, login, logout, refresh, requestPasswordReset, resetPassword, revokeSessions` | workspaces (membership creation on signup) |
| **workspaces** | `Workspaces`, `WorkspaceMembers`, `Stores` | `createWorkspace, inviteMember, changeRole, removeMember, createStore, listStores` | auth (actor) |
| **orders** | `Orders`, `OrderItems`, `OrderEvents` | `createOrder, getOrder, listOrders, transitionOrder, bulkTransition, importCsv, exportCsv, detectDuplicates` | customers, products (stock reservation), finance (ledger entries are *emitted*, not written directly — see §7.3) |
| **customers** | `Customers` | `upsertCustomerByPhone, getCustomer, listCustomers, addNote, addTag, recomputeMetrics` | orders (read-only aggregation for metrics) |
| **products** | `Products`, `ProductVariants` (+ `StockMovements` — see DATABASE_SCHEMA §7) | `createProduct, createVariant, adjustStock, listLowStock, productPerformance` | — (stock changes are always recorded with reason/actor) |
| **finance** | `Expenses`, `CarrierPayouts`, ledger entries on `Orders` (denormalised money snapshots) + `FinanceSettings` on Workspace | `recordExpense, computeOrderProfit, computeDashboardProfit, reconcileCarrierPayout, allocateAds` | orders, shipments, carriers (read-only) |
| **shipments** | `Shipments`, `Carriers` | `createShipment, cancelShipment, syncTracking, handleCarrierWebhook` | orders, integrations (carrier adapter) |
| **integrations** | `Integrations` | `connect, disconnect, listIntegrations, testConnection, handleWebhook(provider)` | adapters (§5); never stores plaintext secrets — see §6.5 |
| **automation** | `AutomationRules`, `AutomationRuns` | `createRule, evaluateTrigger, runAction, listRuns` | orders, customers, jobs (§10) |
| **ai-gateway** | `AIUsage` | `complete(prompt, context)`, `suggestReply`, `summarise`, `explainProfit` | integrations (provider keys via `Integrations`, never env-only in prod) |
| **billing** | `Subscriptions` | `getSubscription, listPlans, changePlan (manual), getUsage, checkOrderLimit, checkTeamLimit, checkAiCallLimit, checkWhatsappLimit, checkStoreLimit` — **no `startCheckout` / `handleBillingWebhook`**: no billing provider is connected in Phase 6 (provider `'manual'`, no payment collected) | workspaces |
| **audit** | `AuditLogs` | `log(actor, workspaceId, action, entity, before, after)` — called by services, never by routes directly | — |

**Rules for every module:**

1. Route file: auth → `workspaceScope` → `requireRole`/`requirePermission` →
   `validate(zod)` → exactly one service call → `sendSuccess`/`sendError`. No
   Mongoose query, no money arithmetic, no adapter call in a route.
2. Service file: validates business rules (allowed transitions, stock availability,
   subscription limits), enforces `workspaceId` on every query, writes the audit
   entry, and returns plain data. It does not know about `req`/`res`.
3. No module imports another module's routes. Shared cross-cutting code lives in
   `utils/` or `packages/shared/`, not copied per module.
4. A module ships with its own tests (§11). A module without tests is not done.

**Where the boundaries will flex later.** If — and only if — one module needs
independent scaling or a separate team, it can be extracted behind the same
service interface (the adapter/queue boundaries in §5/§10 are the extraction
seams). Until that day, extraction is premature optimisation and is forbidden
in the MVP.

---

## 5. Integration architecture — adapters, not hard-wiring

Every third-party provider is reached through a **provider-agnostic adapter
interface** defined in `apps/server/src/adapters/`. Business code depends on the
interface; only `adapters/` knows provider specifics. Swapping a carrier or adding
a second one is a new adapter file + a row in `Carriers`, not a rewrite of Orders.

### 5.1 Adapter contract (illustrative — exact signatures are fixed in API_DOCUMENTATION.md)

```js
// adapters/carriers/carrier.adapter.js — every carrier implements this
export class CarrierAdapter {
  async createShipment({ order, address, codAmountMinor, currency }) // → { trackingNumber, labelUrl, externalId }
  async cancelShipment({ externalId })
  async getTracking({ trackingNumber })                                // → normalised status
  async verifyWebhookSignature({ rawBody, signature, secret })        // → boolean
  normaliseWebhookEvent(rawEvent)                                      // → { externalId, status, occurredAt, idempotencyKey }
}
```

The same shape applies to `WhatsappAdapter`
(`sendTemplate`, `sendText`, `verifyWebhookSignature`, `normaliseInbound`),
`EcommerceAdapter` (`fetchOrders`, `pushOrderStatus`, `verifyWebhookSignature`),
and `MetaCapiAdapter` (`sendEvent`). **No adapter is claimed to work until it has
been implemented and tested against the provider's real documentation or sandbox**
(master prompt §13). A provider with only a stub adapter is listed in the UI as
*Not connected*.

### 5.2 WhatsApp — Official WhatsApp Business Platform

- Provider in MVP: Meta WhatsApp Cloud API (official). No unofficial / scraping
  client, ever — account-ban risk and no webhook signatures.
- Template messages only for business-initiated messages (order confirmation,
  shipping update, delivery reminder); free-form replies only inside the 24-hour
  customer-service window. Template names/IDs are stored per workspace in
  `Integrations.config`, never hardcoded.
- **Consent tracking:** `Customers.whatsappConsent` (`granted | denied | unknown`,
  `consentedAt`, `source`). No marketing template is sent without `granted`.
- **Message status webhooks:** `sent → delivered → read → failed`, stored on
  `Messages.status` + `Messages.providerMessageId`; retries with backoff via the
  job queue (§10); every send is logged in `Conversations`/`Messages` with its
  cost (see `DATABASE_SCHEMA.md` §14–15).
- **Cost tracking:** per-message cost in minor units on `Messages.costMinor` +
  aggregated in `AIUsage`-style monthly rollups per workspace, so the merchant
  sees WhatsApp spend next to ad spend.

### 5.3 Shipping — carriers

- `Carriers` is a **workspace-scoped configuration collection** (which carriers this
  merchant uses, credentials reference, COD settlement terms), not a hardcoded list.
  The first carrier is chosen in Phase 4 after verifying its real API/sandbox;
  the choice is recorded in `DEVELOPMENT_ROADMAP.md` with the verification evidence.
- Shipment creation, tracking sync, cancellation, and webhook processing all go
  through the adapter. Carrier webhooks are **idempotent** (§6.6): the same
  delivery event delivered twice creates one `OrderEvent` and one status change.
- `Delivered` normally originates from trusted carrier confirmation. A manual
  `Delivered` requires the `orders:mark-delivered` permission and writes a full
  audit entry (actor, reason, evidence note) — see `DATABASE_SCHEMA.md` §9.

### 5.4 E-commerce — YouCan / Shopify

- Adapter interfaces are defined in Phase 0; implementations land in Phase 4
  (one platform first, chosen by merchant demand). Until then the interface +
  a documented integration framework exist, and the UI shows the platform as
  *Coming soon*.
- Imported orders go through the **same** `orders.createOrder` service as manual
  and CSV orders, so duplicate detection, phone normalisation, and validation
  cannot be bypassed by an integration path. `Orders.externalOrderId` +
  `Orders.source` (`youcan | shopify | csv | manual | whatsapp`) identify origin.
- Webhook signature verification where the platform supports it; idempotency
  keys on every inbound event (§6.6).

### 5.5 AI Gateway — no single LLM lock-in

```
Client / services ──► ai/gateway.js ──► providers/openai.js | providers/anthropic.js | …
                          │  (provider chosen per workspace in Integrations.config)
                          ├─► AIUsage (tokens, costMinor, latency, workspaceId, purpose)
                          └─► guardrails: workspace monthly limit, purpose allow-list,
                              prompt/output size caps, PII minimisation
```

- **Abstraction:** services call `aiGateway.complete({ purpose, messages, maxTokens })`.
  They never import an LLM SDK. Adding a provider = one file in `ai/providers/` +
  a config entry; no service changes.
- **Usage & cost tracking:** every call writes an `AIUsage` row (model, input/output
  tokens, cost in minor units, workspace, purpose, success/error). Workspace-level
  monthly limits are enforced *before* the call; exceeding the limit returns a
  clean `AI_LIMIT_EXCEEDED` error, never a silent charge.
- **Data minimisation:** only the fields the prompt needs are sent (e.g. order
  totals and city, not full customer addresses unless the feature requires it).
  No passwords, tokens, or full payment data are ever sent to an LLM.
- **AI output is untrusted data.** It may *suggest* a reply, a risk flag, or a
  summary. It must never directly execute a financial or operational action
  (refund, status change, stock change, message send) without explicit human
  authorisation and server-side validation of the resulting action. AI-suggested
  text is shown as a draft the operator edits/sends; AI risk scores are shown
  as *signals*, not decisions.
- Provider credentials live in `Integrations` (encrypted at rest — §6.5), never in
  client code or in `ai/` source files. In Phase 1–2 the gateway exists with a
  **mock provider for tests** and no real provider wired until a key is supplied
  through the documented configuration flow.

### 5.6 Meta Conversions API (prepared, not built)

- Interface defined (`adapters/meta/metaCapi.adapter.js`), no implementation in
  the MVP. Events (`Purchase` on delivered/settled orders only — never on mere
  creation) are queued through the job system when the adapter is enabled.
  Sending a `Purchase` for an undelivered COD order would corrupt the merchant's
  ad optimisation; the design forbids it.

---

## 6. Security & multi-tenancy

Security is enforced on the server. The UI hides buttons; the server denies
requests. Every item below has a test in `TESTING_STRATEGY.md`.

### 6.1 Authentication

Reused from KDP (§2.1), with COD additions:

- Passwords: `bcryptjs`, cost factor 12, never logged, never returned.
  Minimum 8 characters; breached-password screening is a Phase 6 hardening item,
  not an MVP blocker — recorded in `SECURITY.md`.
- Sessions: JWT (short-lived access, 7 days in KDP — **COD: access 15 min +
  rotating refresh token in a second http-only cookie, 7 days**, revocation list
  on logout / password change / role removal). The rotating-refresh design
  is implemented in Phase 1 (access 15 min, refresh 7 days, single-use
  rotation, max 5 active sessions per user); KDP's single 7-day JWT was
  not retained.
- Cookies: `httpOnly`, `secure` in production, `sameSite: lax` (dev) / `none`
  (prod, cross-site frontend), `path: /`. CSRF: cookie-based auth +
  `sameSite`, plus an `Origin`/`Referer` check on state-changing requests
  from the browser client (the origin must match `CLIENT_URL`; a
  *mismatched* origin returns `403 CSRF_ERROR`, a missing origin is
  allowed). There is **no synchroniser / double-submit CSRF token** in
  Phase 1 — the token mechanism described in earlier drafts was replaced
  by the Origin check; Bearer-token API clients are exempt (no ambient
  credentials). The exact CSRF mechanism is fixed in `SECURITY.md`.
- Account recovery: emailed reset link, single-use, 1-hour expiry, token hashed
  in DB (never the raw token). Password-reset emails need an email provider in
  production (same open limitation as KDP) — configured via env, documented in
  `DEPLOYMENT.md`.
- Rate limiting: login `5 attempts / 15 min / IP + email`, password-reset
  `3 / hour / email`, global API `300 req / 15 min / IP` (tunable via env).
  `429` returns the standard error envelope with `Retry-After`.

### 6.2 Tenant isolation — the rule everything else depends on

> **Every tenant-owned record contains `workspaceId`. Every tenant-scoped query
> enforces it on the server. Never trust a `workspaceId` supplied by the frontend
> without verifying membership.**

Request flow for a tenant-scoped request:

```
1. requireAuth            → verifies JWT → req.user (id, status=active)
2. workspaceScope         → reads x-workspace-id (header; query/body only as fallback)
                            → Membership.findOne({ workspaceId, userId }) — MUST exist
                            → else 403 NOT_A_MEMBER (no silent default workspace)
                            → req.workspaceId, req.membership = { role, permissions }
3. requireRole /          → role/permission gate for the route
   requirePermission
4. validate (zod)         → strips unknown fields — including any client-sent
                            workspaceId, which is discarded; req.workspaceId is authoritative
5. service                → EVERY Mongoose query includes { workspaceId: req.workspaceId }
                            (find / findOne / update / delete / aggregate / count)
                            → creates set workspaceId from req.workspaceId, never from input
6. audit                  → sensitive operations write AuditLogs with workspaceId + actor
```

Additional defences:

- **Model-level guard (defence in depth):** a Mongoose pre-`find`/`findOne`/
  `update` plugin on tenant models that throws if the query has no `workspaceId`
  filter, except for explicitly allow-listed system queries (migrations, admin
  jobs with a `system: true` flag). This catches a forgotten filter in a new
  service before it reaches production. It is a safety net, not a substitute
  for writing the filter.
- **Tests prove isolation:** automated tests create two workspaces and assert
  that a user of workspace A cannot read, update, delete, or list any record of
  workspace B — by ID guessing, by filter manipulation, and by sending
  workspace B's ID in the header/body. See `TESTING_STRATEGY.md`.
- **No cross-workspace joins in the client.** The client never receives another
  workspace's data to filter locally.
- **Soft-delete vs hard-delete:** tenant records are soft-deleted (`deletedAt`)
  where history matters (orders, customers); queries exclude `deletedAt != null`
  by default via the same plugin. Hard delete is a workspace-erasure flow only
  (GDPR-style export/delete, Phase 6).

### 6.3 Roles & permissions

Roles are **per workspace** (a user can be Owner in one workspace, Viewer in
another). Stored on `WorkspaceMembers.role`. The global `Users.role` from KDP
(`user/admin`) is retained only for platform-level administration (support/super-admin)
and is never used to authorise tenant data access.

| Capability | Owner | Admin | Manager | Operator | Viewer |
|---|---|---|---|---|---|
| Manage workspace, billing, subscription | ✓ | — | — | — | — |
| Read billing / subscription + usage | ✓ | ✓ | — | — | — |
| Manage team (invite, roles, remove) | ✓ | ✓ | — | — | — |
| Manage stores, integrations, finance settings | ✓ | ✓ | — | — | — |
| Create / edit products, stock | ✓ | ✓ | ✓ | — | — |
| Create / edit / confirm / ship orders | ✓ | ✓ | ✓ | ✓ | — |
| Mark Delivered manually | ✓ | ✓ | ✓ | — | — |
| Cancel / return orders, issue refunds | ✓ | ✓ | ✓ | — | — |
| Record expenses, reconcile payouts | ✓ | ✓ | ✓ | — | — |
| View finance / profit / reconciliation | ✓ | ✓ | ✓ | —* | ✓ |
| Manage automation rules, AI settings | ✓ | ✓ | ✓ | — | — |
| Delete orders / customers / products | ✓ | ✓ | — | — | — |
| Read-only access to everything in workspace | ✓ | ✓ | ✓ | ✓ | ✓ |

\* Operator sees operational finance (COD to collect today) but not profit
margins / cost prices, unless the workspace enables it — cost visibility is a
workspace setting, because operators in Moroccan COD teams often should not see
margins. Enforced in the service layer (field-level filtering), not just the UI.

Permissions are checked as `requirePermission('orders:confirm')` etc. in
middleware *and* re-checked in the service for multi-step operations (e.g. a
status transition that also writes a ledger entry). Role names are the enum;
permission strings are the stable contract in `packages/shared/src/permissions.js`.

### 6.4 Phone normalisation (Moroccan)

Moroccan numbers arrive as `06xxxxxxxx`, `07xxxxxxxx`, `+2126xxxxxxxx`,
`2126xxxxxxxx`, with spaces/dashes. All are normalised to **E.164 `+2126…` /
`+2127…`** at write time (shared helper in `packages/shared/src/phone.js`,
used by server validation and by the CSV importer):

- Strip spaces, dashes, dots, parentheses.
- `0` prefix → replace with `+212`. `212` prefix → prepend `+`. Already `+212` → keep.
- Validate: `^\+212[67]\d{8}$` (mobile; landlines `+2125…` are accepted for
  customers but flagged — COD confirmation is mobile-first).
- Store **both** `phone` (normalised, used for lookup/dedup) and
  `phoneRaw` (as supplied, for display/audit) on `Customers` and on the
  order's customer snapshot. Duplicate detection keys on the normalised form —
  see `DATABASE_SCHEMA.md` §8.

### 6.5 Secrets

- Never plaintext passwords, API secrets, or integration tokens in the DB.
  Integration credentials are encrypted at rest (AES-256-GCM, key from env
  `SECRETS_ENCRYPTION_KEY`, per-workspace key-wrapping is a Phase 6 item) and
  only the *reference* (`integrations.credentialsRef`) is stored; the ciphertext
  lives in a separate encrypted field that is never selected by default
  (`select: false`) and never sent to the client.
- Secrets come from environment variables in production (`.env` locally,
  provider secret store in deployment). `.env.example` documents every variable
  with no real values. No secret is committed, hardcoded, or logged.
- Webhook secrets are verified where the provider supports signatures
  (HMAC-SHA256, constant-time comparison). A webhook that fails verification is
  rejected with `401` and logged — never processed "just in case".
- Error messages never leak secrets, stack traces (production), or whether an
  email/account exists (login/reset return the same message either way).

### 6.6 Idempotency & webhooks

- **Inbound webhooks** (carrier, YouCan, Shopify, WhatsApp, billing): the raw
  body is preserved for signature verification; the event's provider ID is
  stored as an idempotency key (`externalEventId`, unique per provider per
  workspace). A repeat delivery returns `200` with `duplicate: true` and
  creates no new `OrderEvent`, shipment change, or ledger entry. Processing is
  transactional where MongoDB supports it (single-document atomicity at
  minimum; multi-document transactions for order + event + ledger in Phase 3).
- **Outbound calls** (WhatsApp send, carrier create): each carries a client-side
  idempotency key (`Idempotency-Key` header or provider equivalent) so a retry
  after a timeout does not double-send or double-create a shipment.
- **Client retries:** `POST /orders` accepts an `Idempotency-Key` header; a
  retry with the same key within 24 h returns the original order instead of
  creating a duplicate. This is in addition to, not instead of, duplicate
  detection (§DATABASE_SCHEMA.md §8).

### 6.7 Audit logs

Every sensitive operation writes an `AuditLogs` row: actor, workspace, action,
entity type + ID, `before`/`after` (changed fields only — never passwords/tokens),
IP, user-agent, timestamp. Audited actions include: status transitions (esp.
manual Delivered), refunds, stock adjustments, role changes, integration
connect/disconnect, finance-setting changes, exports, and logins from a new
device. Audit logs are append-only (no update/delete API) and readable only by
Owner/Admin.

---

## 7. Money — integer minor units (the binding decision)

### 7.1 The rule

> **All money is stored and computed as INTEGER minor units (centimes for MAD).
> `24900` = 249.00 MAD. No floats. No Decimal128. No strings.**

| Concept | Representation |
|---|---|
| Stored value | `Number` (JS integer), MongoDB `Int32`/`Number` — always an integer |
| Field naming | `*Minor` suffix everywhere: `unitPriceMinor`, `totalMinor`, `codAmountMinor`, `costMinor`, `amountMinor` |
| Currency | Sibling field `currency: 'MAD'` (ISO 4217) on every money-bearing document/line |
| Display | `packages/shared/src/money.js`: `formatMinor(24900, 'MAD', 'fr-MA')` → `249,00 MAD` |
| Input | Client sends **minor units** (integer) or a decimal string parsed once at the boundary (`parseMoneyToMinor("249.99")` → `24999`); the server re-validates with Zod (`int, ≥ 0` unless the field explicitly allows negative, e.g. refunds) |
| Arithmetic | Integer arithmetic only. Division (e.g. allocating ad spend per delivered order) is done in integers with an explicit remainder rule — see §7.2 |
| Rounding | **Half-up** (`Math.round` on the exact rational, i.e. `0.5` rounds away from zero for positives). Documented per calculation; never banker's rounding, never truncation, never float `toFixed` on an unrounded float |

**Why not KDP's Decimal128?** Decimal128 is exact in MongoDB but every consumer
(JSON, the client, CSV export, aggregations, `recharts`) must convert it, and a
missed conversion silently produces `{"$numberDecimal": "…"}` or `NaN`. Integers
are exact in JS up to 2⁵³, exact in JSON, exact in MongoDB `$sum`, and trivially
testable (`24900 + 500 === 25400`). The only cost is discipline at the boundary
(parse once, format once) — which `packages/shared/src/money.js` centralises.

**Why not floats (BaloBali)?** `0.1 + 0.2 !== 0.3`. A ledger built on floats
drifts by centimes and can never be reconciled exactly. Unacceptable for a
product whose promise is profit accuracy.

### 7.2 Rounding & allocation policy (normative)

1. **Line totals:** `lineTotalMinor = roundHalfUp(unitPriceMinor × qty × (1 − discountRate))`
   computed per line in integers; the order total is the **sum of rounded lines**,
   never a re-rounding of an unrounded total. The order stores both the lines
   and the total so any discrepancy is detectable.
2. **Discounts:** percentage discounts are applied per line; fixed-amount discounts
   are applied at order level and stored as `discountMinor` (≥ 0, ≤ subtotal).
3. **Ad-cost allocation:** when a total ad spend is allocated across N delivered
   orders, each order gets `floor(total / N)` and the remainder (`total mod N`)
   goes to the earliest order in the set (deterministic, documented, and shown in
   the breakdown). The allocation method is a workspace setting
   (`per_order | per_delivered_order | revenue_based | manual`) — see §7.3.
4. **Currency conversion (future):** rates are stored per day per pair in
   `ExchangeRates` (same pattern as KDP's `ExchangeRate` model); conversion
   happens once, at the boundary, in integers, with the rate and date recorded
   on the converted record. No implicit conversion in a report. MVP is MAD-only;
   multi-currency fields exist so conversion can be added without a migration.
5. **Refunds / negative amounts:** represented as negative `amountMinor` on a
   ledger/expense entry with `type: 'refund'`, never by mutating the original
   order total.

### 7.3 Finance model — Delivered Profit Intelligence

```
Order (money snapshot, frozen at creation; corrected only by a new event, never silently edited)
  subtotalMinor, discountMinor, shippingFeeMinor, totalMinor (= COD to collect)
  productCostMinor (Σ unitCostMinor × qty, frozen from variant cost at order time)
  packagingCostMinor, outboundShippingCostMinor, returnShippingCostMinor (0 until incurred)

Ledger (append-only; one entry per money movement — see DATABASE_SCHEMA.md §9/§18)
  order placed → expected COD (receivable, not revenue)
  delivered (carrier-confirmed) → delivered COD (still not "collected")
  carrier payout reconciled → settled (collected) — ONLY here does it count as cash in
  returned → return shipping cost + product cost written back to stock (if resellable)
  expense recorded → expense (ads, packaging, fees, other)

Profit (per delivered order, computed — never stored as a single opaque number)
  grossProfitMinor = deliveredCodMinor − productCostMinor − outboundShippingCostMinor
                     − packagingCostMinor − returnShippingCostMinor
  netProfitMinor    = grossProfitMinor − allocatedAdsMinor − feesMinor − otherExpensesMinor
  Every report shows the breakdown. "Net profit" without a breakdown is a bug.
```

**Never double-count returned orders:** a returned order contributes `0` delivered
revenue, its product cost is excluded from delivered-order profit (or restored
to stock with a stock-movement record), and its return shipping is a cost. The
`financeService.computeOrderProfit` function has a dedicated test for exactly
this case, plus a test that a re-imported / re-finalised order cannot double-count
(the KDP audit lesson: royalty double-counting on re-import — same failure mode,
same guard: idempotency key + unique index on the ledger entry).

**COD reconciliation workflow:** `CarrierPayouts` (one per carrier settlement
period) lists the orders the carrier claims to have settled; the service matches
them by tracking/order number, flags mismatches (missing, wrong amount, duplicate),
and only matched amounts move `paymentStatus: collected → settled`. The outstanding
carrier balance is `Σ deliveredCodMinor − Σ settledMinor` per carrier per workspace,
visible on the Finance page at all times.

---

## 8. API standards

### 8.1 Versioning & envelope

- Base: `/api/v1/`. Breaking changes → `/api/v2/`; additive changes stay in v1.
- Success: `{ "success": true, "data": {}, "meta": {} }` — `meta` is `null` when
  unused; for lists it is `{ page, limit, total, totalPages, hasNext, hasPrev }`.
  This matches KDP's `ApiResponse` shape exactly (same field order).
- Error: `{ "success": false, "data": null, "meta": null, "error": { "code": "VALIDATION_ERROR", "message": "Invalid request", "details": [] } }`.
  `code` is a stable machine-readable string from `packages/shared/src/errors.js`;
  `message` is human-readable (and localised only for user-facing messages —
  API clients key off `code`, never off `message` text). `details` is an array of
  `{ field, message, code }` for validation errors.
- No stack traces in production. In development, the stack is logged server-side
  only, never returned.

### 8.2 Conventions

| Concern | Rule |
|---|---|
| Pagination | `?page=1&limit=20&sort=-createdAt` (max `limit=100`); response `meta` as above; cursor pagination is a Phase 5 option for high-volume exports, not the default |
| Filtering | `?status=delivered&city=Casablanca&storeId=…&from=2026-12-01&to=2026-12-31&carrierId=…&source=youcan&paymentStatus=cod_pending&q=0612…` — unknown params are ignored, never error |
| Sorting | `sort` allow-list per endpoint (defined in the route's Zod schema); anything else → `400 VALIDATION_ERROR` |
| Validation | Zod schemas per route (`validate.js`); server-side validation is authoritative — client validation is UX only |
| Auth | `requireAuth` on every `/api/v1/*` except `POST /auth/login`, `/auth/register`, `/auth/forgot-password`, `/auth/reset-password`, and public webhooks (which use signature verification instead) |
| Authorisation | `workspaceScope` + `requireRole`/`requirePermission` on every tenant route |
| Rate limiting | Global + per-route limiters (§6.1); webhooks have their own limiter (higher burst, signature-checked) |
| Idempotency | `Idempotency-Key` header honoured on `POST /orders`, `POST /expenses`, and webhook receivers (§6.6) |
| Errors | Central `errorHandler.js`; `ApiError` carries `{ status, code, message, details }`; unknown errors → `500 INTERNAL_ERROR` with a logged error ID the client can quote to support |

### 8.3 Resource outline (contracts fixed in API_DOCUMENTATION.md, Phase 1)

```
/api/v1/auth/*  /workspaces/*  /stores/*  /orders/*  /customers/*  /products/*
/shipments/*  /carriers/*  /returns/*  /finance/*  /expenses/*  /payouts/*
/automation/*  /integrations/*  /ai/*  /team/*  /settings/*  /billing/*  /pilot-feedback/*
/webhooks/carriers/:provider  /webhooks/whatsapp  /webhooks/meta-capi (501 stub)
```

Webhooks are **not** under `/api/v1/auth` — they authenticate by signature, not
by JWT, and must accept the provider's raw body (so `express.json()` is bypassed
for those routes and the raw buffer is preserved).

---

## 9. Request flow (end to end)

```
Browser (React SPA, Vite)
  │  fetch, credentials: 'include', header x-workspace-id
  │  TanStack Query (caching, retries for GET only — never auto-retry a POST)
  ▼
Vercel / static host (client) ──► Node.js host (server, Express)
  │  helmet · cors (allow-list) · morgan · rateLimit · express.json (10 MB, rawBody for webhooks)
  ▼
requireAuth → workspaceScope → requireRole/requirePermission → validate (zod)
  ▼
Route (thin) → Service (business rules, workspaceId on every query, audit write)
  │                 ├─► Mongoose models (Atlas) — transactions where multi-doc atomicity matters
  │                 ├─► Adapters (WhatsApp / carrier / ecommerce / Meta) — only via interface
  │                 ├─► AI Gateway — only via gateway, with usage row
  │                 └─► Queue.enqueue(job) — slow/external work never blocks the response
  ▼
sendSuccess / sendError (envelope §8) ──► client renders; Socket.IO pushes live
                                           updates only where subscribed (§10.3)
```

**Write-path example — creating an order (the flow every other write mirrors):**

1. Client POSTs `/api/v1/orders` with `Idempotency-Key`.
2. Middleware: auth → workspace → `orders:create` → Zod (phone normalised,
   money integers, items non-empty, variant IDs exist *in this workspace*).
3. `ordersService.createOrder`: duplicate check (phone + items + total within
   24 h, and `externalOrderId` unique — §DATABASE_SCHEMA.md §8) → reserve stock
   (controlled movement, reason `order_created`) → create `Order` + `OrderItems`
   + `OrderEvents[{ type: 'created' }]` in one transaction → upsert `Customer`
   by normalised phone → enqueue `order.created` jobs (WhatsApp confirmation
   if rule enabled, automation evaluation) → audit log.
4. Response `201` with the order. The WhatsApp/carrier work happens in the
   background; if it fails, the order still exists and the job retries — the
   BaloBali notification lesson (§2.2).

---

## 10. Background jobs, realtime, and file storage

### 10.1 Jobs — start without Redis, scale to BullMQ

The MVP must run on the cheapest possible hosting (no mandatory Redis — the
user declines paid add-ons without explicit approval). Therefore the queue is an
**interface**, not a library:

```js
// jobs/queue.js
export const queue = {
  enqueue(name, payload, opts) ,   // opts: { delayMs, attempts, idempotencyKey }
  // … plus a registry mapping name → handler
};
```

- **MVP implementation — `inProcessQueue.js`:** an in-process, in-memory queue
  with `setTimeout` scheduling, retry with exponential backoff, and a
  `jobs` table persisted in MongoDB (`JobRuns` — or `AutomationRuns` where the
  job is an automation run) so a restart does not silently lose work. Good
  enough for one server instance; documented limitation: no cross-instance
  distribution, jobs lost if the process dies before the DB write.
- **Scale implementation — `bullmqQueue.js`:** BullMQ + Redis, enabled by
  `QUEUE_DRIVER=bullmq` + `REDIS_URL`. Same `enqueue` interface, same handlers.
  A separate `workers/worker.js` process can then run handlers independently.
  Switching drivers is a config change, not a code change — that is the point
  of the interface.
- **Job types (Phase 1–4):** `whatsapp.send`, `carrier.createShipment`,
  `carrier.syncTracking`, `automation.evaluate`, `csv.import`, `csv.export`,
  `email.send`, `ai.complete`, `payout.reconcile`, `webhook.process`.
  Every handler is idempotent (safe to retry) and logs to its run record.
- **New dependency rule (master prompt §4):** before adding BullMQ/Redis (or
  any new dependency), the decision is recorded with *why it is needed,
  maintenance, security, and cost implications*. For BullMQ: needed only when
  a second server instance or sustained background volume exists; cost is a
  Redis instance; security is a private network / AUTH + TLS. Until then, the
  in-process queue is the default.

### 10.2 File storage — S3-compatible

- Uploads (product images, CSV imports, carrier labels, export files) go to
  **S3-compatible storage** (env-configured endpoint/bucket/keys — AWS S3, or
  any S3-compatible provider; the choice is recorded in `DEPLOYMENT.md` with
  cost). No files on the server's local disk in production (ephemeral hosts
  lose them). `multer` stages to memory/disk temporarily, then streams to S3.
- Stored objects are referenced by key in MongoDB (`Products.images[]: { key, url }`),
  never as base64 in a document. Signed URLs (short expiry) for private files;
  public CDN URLs only for product images the merchant chose to publish.
- Limits: image ≤ 5 MB (`jpeg/png/webp` only), CSV/XLSX ≤ 10 MB, scanned at
  the boundary for type (magic bytes, not extension).

### 10.3 Realtime — Socket.IO only where needed

Socket.IO is **not** a general data-fetching layer. It is used only for:

- Order-status changes pushed to the Orders board / dashboard of the same
  workspace (room = `workspace:<id>`, authenticated with the same JWT, and
  re-checked against membership on join — a socket that is not a member gets
  no room).
- Job progress (CSV import %, export ready) and new-order toast for operators.

Everything else is TanStack Query polling/refetch on mutation. If Socket.IO is
down, the app still works — it is an enhancement, not a dependency.

---

## 11. Frontend architecture

### 11.1 Principles

- **Modern, minimal, clear, professional, data-oriented, easy to learn.**
  Reuse KDP's proven component set (`ui/Button, Card, Table, Badge, Dialog,
  Input, Select, Skeleton, EmptyState, StatCard`) and layout (`Layout, Sidebar,
  Topbar, BottomNav` for mobile) — do not redesign from scratch.
- **Every metric is real backend data.** No decorative numbers, no hardcoded
  demo data, no "sample" dashboard. Empty states explain what to do next
  ("Import your first CSV" / "Connect a carrier").
- **Reusable primitives:** `Table` (sorting, pagination, bulk-select),
  `Filters` (date range, status, city, store, carrier, source), `StatusBadge`
  (one component, driven by `packages/shared/src/orderStatus.js`), `Money`
  (formats centimes), `Charts` (Recharts, fed by `/finance/*` and
  `/analytics/*` endpoints — never computed in the client from raw orders).
- **Forms:** React Hook Form + Zod (same schemas shape as the server where
  practical; server remains authoritative). Money inputs are decimal strings
  in the UI, converted to minor units once, at submit.

### 11.2 Internationalisation & RTL

- **Translation dictionaries, not hardcoded strings:** `apps/client/src/i18n/{en,fr,ar}.json`.
  Every UI string goes through `t('orders.status.delivered')`. A missing key
  falls back to English and is logged in development — a hardcoded string is a
  review failure.
- **Arabic RTL:** `dir="rtl"` on `<html>` when locale is `ar`; Tailwind logical
  properties / `rtl:` variants; numbers, money, and phone numbers stay LTR
  (`dir="ltr"` spans) so `+212 6…` and `249,00 MAD` never render reversed.
- **Locales:** dates/times formatted with `Intl.DateTimeFormat` in
  `Africa/Casablanca` (never the server's or the browser's raw UTC); currency
  with `Intl.NumberFormat` per locale (`fr-MA` default for money display).
- Server-side strings (emails, WhatsApp templates) use the workspace's locale
  setting, stored on `Workspaces.locale` / `Workspaces.defaultCurrency`.

### 11.3 Pages (Phase 1–5, in build order)

Auth (Login / Register / Forgot / Reset) → Onboarding (create workspace →
create store → invite team) → Dashboard → Orders (list/detail/board, CSV
import/export) → Customers → Products → Shipping (shipments, carriers) →
Finance (ledger, profit, reconciliation, expenses) → Analytics → Automation →
Integrations → Team → Settings → Billing. Mobile: every major page usable on
a phone (bottom nav, tables collapse to cards) — the KDP/BaloBali lesson that
the merchant works from a phone.

---

## 12. Configuration, environments & deployment

### 12.1 Environment-based configuration

- `apps/server/src/config/env.js` validates **all** env vars with Zod at boot
  and fails fast with a named error if a required var is missing. No
  `process.env.X` scattered through services.
- Required in every env: `NODE_ENV`, `MONGODB_URI`, `JWT_SECRET`,
  `JWT_COOKIE_NAME`, `CLIENT_URL` (CORS allow-list, comma-separated for
  multiple), `SECRETS_ENCRYPTION_KEY`.
- Optional / phase-gated: `REDIS_URL` + `QUEUE_DRIVER`, `S3_*`, `WHATSAPP_*`,
  `META_*`, `AI_PROVIDER` + provider keys (prefer `Integrations` storage in
  prod — env keys are the bootstrap/fallback), `EMAIL_*`. **No `STRIPE_*`
  or other billing-provider vars exist in Phase 6** — no billing provider
  has been chosen and plan changes are manual (`provider: 'manual'`);
  add provider vars only when a provider is actually connected.
  Every optional var is documented in `.env.example` with its phase.
- **No production secrets in the repo, in code, or in docs.** Ever.

### 12.2 Deployment topology (MVP — low cost)

| Piece | Target | Notes |
|---|---|---|
| Client (React SPA) | Vercel (proven for KDP Intelligence) | Static build; `vercel.json` rewrites for SPA routing (the KDP APK 404 lesson: a missing rewrite makes deep links 404) |
| Server + workers | A Node.js host (Render / Railway / VPS — chosen in `DEPLOYMENT.md` Phase 1, free tier first, **no payment card without Waha's explicit approval**) | Single instance in MVP; in-process queue (§10.1); `worker.js` runs in the same process until BullMQ is enabled |
| Database | MongoDB Atlas (existing Cluster0 — same pattern as BaloBali `balobali` DB; COD uses its own database, e.g. `cod-commerce-os`) | Network Access allow-list must include the host's egress IPs (the KDP Vercel-blocked lesson: Atlas IP allow-list is the first thing to check when the deployed backend cannot connect) |
| File storage | S3-compatible (env-configured) | See §10.2 |
| Redis | Only when `QUEUE_DRIVER=bullmq` | Not required for MVP |

CI: lint + unit/integration tests on every push; client build + server build
must pass before merge. No direct pushes to `main` for Phase 1+ (PR + passing
CI). Deployment is documented in `DEPLOYMENT.md`, including the Atlas
allow-list step and the Vercel rewrite step, so a fresh deploy is reproducible.

---

## 13. Testing strategy (summary — full detail in TESTING_STRATEGY.md)

| Layer | Tool | What it proves |
|---|---|---|
| Unit | Vitest | Money helpers (integer arithmetic, half-up rounding, allocation remainder), phone normalisation, transition map, profit calculation (incl. returned-order = 0, no double-count), Zod schemas |
| Integration (API) | Vitest + Supertest + `mongodb-memory-server` | Auth, tenant isolation (the §6.2 matrix), permissions, order CRUD + lifecycle + events, duplicate detection, CSV import + error report, webhook idempotency, finance/reconciliation, subscription limits |
| E2E | Playwright | Login → onboarding → create order → confirm → ship → delivered → finance shows settled profit; CSV import; mobile viewport smoke |
| Manual / checklist | — | Carrier + WhatsApp sandbox verification (real provider, recorded evidence) |

**Rules:** tests are not disabled to make a build pass; a failing test blocks
the phase; coverage is reported but the *isolation + finance* test lists are
the gate, not a percentage.

---

## 14. Risks, open decisions & assumptions

| # | Risk / decision | Impact if wrong | Mitigation / default |
|---|---|---|---|
| R1 | **Money as integers** is fixed now; migrating later is a full data migration | High | Fixed in Phase 0 (§7). No alternative is entertained without a written migration plan. |
| R2 | First carrier's real API differs from its docs / has no sandbox | Phase 4 slips | Choose the carrier in Phase 4 only after sandbox verification; adapter interface isolates the damage to one file. |
| R3 | WhatsApp template approval / 24-h window rules misunderstood | Messages rejected by Meta | Verify against current Meta docs before implementation (master prompt §13); templates are config, not code. |
| R4 | Atlas Network Access blocks the chosen host (KDP lesson) | Deployed backend cannot connect | `DEPLOYMENT.md` checklist; verify `/health` from the deployed host before calling Phase 1 done. |
| R5 | Session design (rotating refresh vs KDP's 7-day JWT) | Revocation may not work | Default is rotating refresh (§6.1); final choice recorded in `SECURITY.md` at Phase 1. |
| R6 | In-process queue loses jobs on crash | A WhatsApp/carrier job is lost | Jobs are persisted to MongoDB before ack; on boot, pending jobs are re-queued. BullMQ when a second instance exists. |
| R7 | Ad-allocation method chosen by merchant is misunderstood | Profit figures disputed | Allocation method + remainder rule are shown on every profit breakdown; method is a workspace setting, changeable with an audit entry. |
| R8 | Scope creep: "just add this carrier / this AI feature" | MVP never ships | Phases gate (§15); anything not in the phase's acceptance criteria goes to the roadmap backlog. |

**Assumptions (to confirm at Phase 0 approval):** (1) MongoDB Atlas Cluster0
is reused with a new database (no new cluster cost). (2) Vercel free tier for
the client. (3) Node host free tier first, no card without approval.
(4) One carrier + WhatsApp Cloud API in Phase 4; YouCan/Shopify adapters are
interfaces only until merchant demand picks one. (5) MAD-only in MVP;
multi-currency is schema-ready, not feature-complete.

---

## 15. Implementation sequence (phases — detail in DEVELOPMENT_ROADMAP.md)

| Phase | Goal | Exit criteria (all must pass) |
|---|---|---|
| **1 — Foundation** | Repo, auth, workspaces, roles, shared UI, env/config | Login/register, workspace create/invite, role gates enforced + tested, client + server build, `/health` live |
| **2 — Core Operations** | Orders, customers, products, lifecycle, events, CSV | Full order flow with events + duplicate detection + CSV import/export, tenant-isolation tests green |
| **3 — Finance** | Costs, ledger, profit, reconciliation, analytics | Profit breakdown correct incl. returns; payout reconciliation matches carrier statement; no double-count tests green |
| **4 — Integrations** | WhatsApp, first carrier, jobs, webhooks | Real sandbox-verified WhatsApp send + carrier shipment + webhook idempotency; jobs run via queue interface |
| **5 — Intelligence** | Automation, AI Gateway, advanced analytics, returns | Rules execute + retry + history; AI Gateway with usage/limits; returns flow with stock handling |
| **6 — Beta** | Security review, perf, E2E, docs, pilot merchants | Security checklist + E2E green, docs complete, pilot merchant onboarded |

**Gate rule:** do not start the next phase until the previous phase passes its
acceptance criteria. The checklist lives in `DEVELOPMENT_ROADMAP.md`.

---

## 16. Critical questions that genuinely block development

These are the only questions that must be answered before Phase 1 starts.
Everything else has a safe default recorded above.

1. **Atlas database:** reuse Cluster0 with a new database (e.g. `cod-commerce-os`)?
   Default: yes. Blocking only if a separate cluster is required.
2. **First carrier (Phase 4):** which Moroccan carrier should be integrated first
   (e.g. Amana, Ozon, Aramex, DHL — or another)? The adapter is generic, but the
   first implementation needs a real account/sandbox. *Not* blocking Phase 1–3.
3. **WhatsApp:** is there an existing WhatsApp Business / Meta app, or is that
   created in Phase 4? *Not* blocking Phase 1–3.
4. **Billing provider (Phase 6):** Stripe, or Moroccan payment provider?
   *Not* blocking Phase 1–5. **Still open at the end of Phase 6:**
   plan limits are enforced and plan changes are manual
   (`provider: 'manual'`); no provider, no prices, no checkout, no
   billing webhook exist yet. Choosing one is Waha's decision — see
   `docs/LAUNCH_READINESS.md`.
5. **Session model:** confirm rotating refresh tokens (§6.1) over KDP's single
   7-day JWT. Default: rotating refresh.

If (1) and (5) are confirmed, Phase 1 can start. (2)–(4) can wait until their phase.

---

## Appendix A — Glossary

| Term | Meaning in COD Commerce OS |
|---|---|
| Workspace | One merchant organisation; the tenant boundary. All tenant data hangs off it. |
| Store | A sales channel inside a workspace (e.g. website, YouCan store, Instagram). Orders belong to a store. |
| Delivered COD | COD amount for orders the carrier confirms delivered — a receivable, not cash. |
| Settled | COD the carrier has actually paid out and that has been reconciled — cash in. |
| Ledger | Append-only financial record; the source of truth for money, not the order's snapshot fields. |
| Adapter | Provider-agnostic interface + one implementation per provider (§5). |
| AI Gateway | The single entry point for all LLM calls; enforces limits, tracking, and guardrails (§5.5). |

## Appendix B — Document control

- Companion document: `DATABASE_SCHEMA.md` (all 23 collections, fields, indexes,
  and schema decisions — read together with this file).
- Next documents (Phase 0/1): `PRODUCT_REQUIREMENTS.md`, `API_DOCUMENTATION.md`,
  `SECURITY.md`, `DEVELOPMENT_ROADMAP.md`, `TESTING_STRATEGY.md`, `DEPLOYMENT.md`.
- Change log: any change to §7 (money), §6.2 (isolation), or §6.3 (roles) after
  Phase 0 approval requires a dated amendment note here and in the roadmap —
  these are the decisions that are expensive to reverse.

---

## Appendix C — Phase 1 implementation notes (2026-12-09)

What Phase 1 actually built, where it differs from the Phase 0 draft above.

- **§6.1 CSRF is an Origin/Referer check, not a synchroniser token.**
  Cookie-authenticated mutations must present an `Origin`/`Referer`
  matching `CLIENT_URL`; no CSRF cookie is set and no token header is
  required. `SECURITY.md` already states this; the architecture text and
  `API_DOCUMENTATION.md` §1.3 now agree with it.
- **§6.1 sessions: rotating refresh is the implemented design** (access
  15 min, refresh 7 days, single-use rotation, max 5 active sessions).
- **§6.2 tenant isolation is header-only with no silent default.**
  The only tenant identifier is the `x-workspace-id` header; missing
  header → `400 WORKSPACE_REQUIRED`, non-member → `403 FORBIDDEN` (never
  a 404 that leaks another workspace's existence), and a `:id` URL
  parameter that differs from the header is also `403`.
- **§6.3 matrix is the authority on permissions.** Where the API docs'
  draft tables disagreed, the matrix wins and the API docs were corrected:
  PATCH workspace = Owner only; store management = Owner/Admin;
  audit-log read = Owner/Admin. Enforcement is middleware
  (`requireRole` / `requirePermission` on `packages/shared/src/permissions.js`)
  *and* service-level where a check spans steps; the UI only hides buttons.
- **§6.3 roles are lowercase in the API** (`owner`, `admin`, `manager`,
  `operator`, `viewer`); the draft's capitalised role names do not appear
  in responses.
- **New model: `WorkspaceInvitation`** (see `DATABASE_SCHEMA.md` §3.1).
  Invites are SHA-256-hashed tokens with a 7-day expiry; the raw token is
  returned to the inviter in Phase 1 because no email provider is
  configured. Accepting creates an active `WorkspaceMember`; an expired
  invite returns `410`.
- **Register is not transactional.** User, workspace and Owner membership
  are created sequentially in one call; a mid-call failure can leave a
  user without a workspace. There is no email-verification flow in Phase 1,
  so new users are `status: "active"`.
- **Frontend (Phase 1):** Vite + React + TanStack Query, `cco_token` /
  `cco_refresh` HTTP-only cookies (nothing auth-related in localStorage),
  `x-workspace-id` header set from the active workspace, i18n EN/FR/AR
  with RTL. The client keeps only the active workspace id in localStorage
  (`cco.workspaceId`); the server re-verifies membership on every call.
- **Test infra:** server tests run against `mongodb-memory-server`, one
  database per Vitest worker under `apps/server/.test-dbs/` (created and
  removed per run). 76 tests pass (7 files), including the isolation and
  permission suites. No test touches Atlas.
