# COD Commerce OS — Development Roadmap

> **Phase 0 (this document's baseline) is complete:** docs + skeleton only.
> All estimates below are **estimates in work-days** (1 work-day ≈ 6–8 focused hours),
> not commitments. They assume one senior full-stack engineer/agent working in small
> verifiable steps, with the user available for the approval gates. Add buffer for
> reviews, phone verification, and third-party credential delays.
>
> **Gate rule:** no phase starts until the previous phase passes its exit gate
> (acceptance criteria + tests + docs updated). If a gate fails, the phase is not
> "almost done" — it is not done.

## How to read this roadmap

Each phase lists: **Goal → Tasks → Acceptance criteria → Dependencies → Exit gate →
Estimate → Risks**. The living status of every task is tracked in
[docs/CHECKLIST.md](CHECKLIST.md), not here — this document is the plan, the checklist
is the record.

## Phase 0 — Foundation docs + skeleton ✅ DONE

**Goal:** agree the plan, the structure, and the rules before writing business logic.

- Architecture documentation (this roadmap + README).
- Database/API direction defined at plan level (schemas and contracts are written in
  Phase 1, not invented here).
- Repo skeleton: npm workspaces, server/client `package.json`, `.env.example`,
  `.gitignore`, `/health` stub, client placeholder page.
- Testing, security and deployment strategies documented.

**Exit gate:** all Phase 0 files exist, contain no fake functionality, and the stub
server returns `{"success":true,"status":"ok"}` on `/health`. **Done.**

---

## Phase 1 — Foundation (auth, tenancy, shared UI)

**Goal:** a secure multi-tenant foundation that every later phase builds on. If this
phase is wrong, everything built on top is wrong — it gets the most testing.

### Tasks

| # | Task |
|---|---|
| 1.1 | Repo/tooling: ESLint + Prettier, Vite + Tailwind config, shared response/error helpers |
| 1.2 | Database connection + config module (env-validated, fails fast on missing required vars) |
| 1.3 | Mongoose schemas: `User`, `Workspace`, `WorkspaceMember`, `Store`, `AuditLog` |
| 1.4 | Auth: register, login, logout, password hashing (bcryptjs), HTTP-only cookie sessions (JWT), password reset flow, session revocation |
| 1.5 | Workspaces: create workspace, invite/join members, switch workspace |
| 1.6 | Roles & permissions: Owner / Admin / Manager / Operator / Viewer — middleware + service-level enforcement, permission matrix documented |
| 1.7 | Tenant isolation: `workspaceId` on every tenant record; server-side membership check on every tenant-scoped request; tenant-isolation test suite |
| 1.8 | Centralised error handling, consistent `/api/v1/` response envelope, request validation (Zod), rate limiting, security headers, CORS |
| 1.9 | Audit logging for sensitive operations (auth events, role changes, workspace membership) |
| 1.10 | Frontend: auth pages, onboarding, app shell, shared UI system (tables, filters, modals, forms, badges, empty states), i18n dictionaries EN/FR/AR with RTL, TanStack Query client |
| 1.11 | Docs: `docs/SYSTEM_ARCHITECTURE.md`, `docs/DATABASE_SCHEMA.md` (Phase 1 entities), `docs/API_DOCUMENTATION.md` (auth + workspace endpoints), `docs/PRODUCT_REQUIREMENTS.md` |

### Acceptance criteria

- Register → login → create workspace → invite member → member sees only that
  workspace's data; a user in workspace A gets `403/404` (never data) for workspace B
  resources — proven by automated tests, not manual clicking.
- All 5 roles enforced in backend middleware/services; UI hiding alone is not accepted.
- Wrong password, expired token, revoked session, and rate-limit cases all return the
  documented error envelope with no stack trace in production mode.
- Audit log records who did what, when, in which workspace, for every sensitive action.
- Auth pages + app shell usable on mobile; EN/FR/AR switch works, Arabic renders RTL.

### Dependencies

- MongoDB Atlas database/cluster decision (see [DEPLOYMENT.md](DEPLOYMENT.md) — Cluster0
  reuse is **pending** the user's decision; local MongoDB or a fresh Atlas cluster can
  unblock development).
- User approval of the Phase 0 plan (this roadmap).

### Exit gate

Tenant-isolation + permission test suite green; auth flows verified end-to-end;
architecture/schema/API docs merged. **No Phase 2 work starts before this gate passes.**

### Estimate

**12–18 work-days** (estimate). Largest single risk is under-testing tenancy — budget
for it explicitly.

### Risks

- **Tenant leak via a missed query filter** — mitigated by the isolation test suite
  and a code-review rule: no tenant query without a workspace filter.
- **JWT/cookie misconfiguration** (cookies not HTTP-only, CORS too permissive) —
  mitigated by the security checklist in [SECURITY.md](SECURITY.md).
- **Scope creep** (billing, integrations) — deferred to their own phases; say no.

---

## Phase 2 — Core Operations (orders, customers, products)

**Goal:** the daily operational core — merchants can run their COD business in the product.

### Tasks

| # | Task |
|---|---|
| 2.1 | Schemas: `Product`, `ProductVariant`, `Customer`, `Order`, `OrderItem`, `OrderEvent` (append-only), with workspace-scoped indexes (`workspaceId+createdAt`, `+status`, `+customer phone`, `+orderNumber`, `+externalOrderId`) |
| 2.2 | Products & variants: CRUD, SKU, cost/selling price, stock quantity, low-stock alerts, product performance |
| 2.3 | Controlled stock movements: every stock change records reason + operation (no silent edits) |
| 2.4 | Customers (CRM): profiles, normalised phone numbers, order history, delivered/cancelled counts, return rate, delivered revenue, notes, tags |
| 2.5 | Orders: create/edit, internal order number, external order ID, customer/city/address, items, prices/costs, discounts, shipping, COD amount, source channel, notes |
| 2.6 | Order lifecycle state machine: New → Pending Confirmation → Confirmed → Ready to Ship → Shipped → In Transit → Delivery Problem → Delivered / Returned / Cancelled / No Answer — backend-validated transitions, actor + timestamp + previous/new status + source recorded in `OrderEvent` |
| 2.7 | Orders list: filter (date range, status, city, store, customer, carrier, source, payment status), search, pagination, sorting, bulk actions |
| 2.8 | CSV import (with duplicate detection + import error report) and CSV export |
| 2.9 | Order detail + history timeline (from `OrderEvent`, never silently overwritten) |
| 2.10 | Frontend: Orders, Customers, Products pages (tables, filters, modals, forms, status badges) |
| 2.11 | Docs: DATABASE_SCHEMA + API docs extended for Phase 2 entities |

### Acceptance criteria

- Illegal status transitions are rejected by the backend with a clear error; legal
  ones always append an `OrderEvent`.
- Duplicate detection catches re-imported orders (same external ID / same
  customer+phone+items within a window) and reports them instead of creating doubles.
- CSV import of 1,000 rows completes with a per-row error report; no partial silent failures.
- Stock never changes without a recorded movement; stock counts reconcile against order events.
- Customer metrics (delivered count, return rate, delivered revenue) are computed from
  real order history and match a hand-checked fixture.

### Dependencies

- Phase 1 exit gate (auth, tenancy, permissions).
- Sample data: real anonymised order CSVs from the user, or a generated fixture set —
  needed before import testing is meaningful.

### Exit gate

Order lifecycle + import + stock test suites green; a full order journey
(New → Confirmed → Shipped → Delivered) works end-to-end with a complete audit trail.

### Estimate

**15–22 work-days** (estimate).

### Risks

- **Duplicate orders from re-imports** — the most common COD operational bug; mitigated
  by idempotency keys + duplicate-detection tests.
- **Phone normalisation** (Moroccan numbers: `06…`, `+212…`, spaces) — one canonical
  format, tested with fixtures.
- **CSV format variance** — strict validation + error report, never silent coercion.

---

## Phase 3 — Finance (Delivered Profit Intelligence)

**Goal:** the product's core differentiation — true delivered-order profitability and
COD reconciliation. This phase is what makes COD Commerce OS different from a generic
order dashboard.

### Tasks

| # | Task |
|---|---|
| 3.1 | Money model: integer centimes (MAD × 100) everywhere, documented rounding policy (half-up, per-line then summed — see TESTING_STRATEGY), multi-currency-ready schema (currency field, MAD default) |
| 3.2 | Schemas: `Expense`, `CarrierPayout`, financial ledger entries |
| 3.3 | Cost configuration: product cost, packaging, outbound shipping, return shipping, payment/transaction fees, other operational expenses |
| 3.4 | Profit engine: per-order and aggregate gross/net profit with full calculation breakdown (every figure explainable) |
| 3.5 | Advertising cost allocation: per-order / per-delivered-order / revenue-based / manual — merchant-configurable |
| 3.6 | Financial ledger + COD reconciliation workflow: expected COD vs delivered COD vs actually settled vs outstanding carrier balance |
| 3.7 | Returns handling in finance: returned orders excluded from collected revenue, return shipping costed, never double-counted |
| 3.8 | Dashboard analytics: delivered profit, collection rate, return rate, cost breakdown, carrier performance — all from real backend data, no decorative metrics |
| 3.9 | Frontend: Finance + Analytics pages, reconciliation views, profit breakdown components |
| 3.10 | Docs: finance calculation rules + rounding policy documented in DATABASE_SCHEMA / API docs |

### Acceptance criteria

- A hand-computed fixture (e.g. 10 orders across delivered/returned/cancelled) reproduces
  the system's profit, collected revenue and outstanding balance **to the centime**.
- Returned orders contribute 0 to collected revenue and their costs appear exactly once.
- Reconciliation workflow moves a delivered order's COD from "awaiting settlement" to
  "settled" only via an explicit payout record — never automatically on delivery.
- Every profit figure in the UI links to / expands into its calculation breakdown.

### Dependencies

- Phase 2 exit gate (orders, lifecycle, returns statuses exist).
- User confirms the ad-cost allocation default and the rounding policy.

### Exit gate

Finance test suite (including centime-level fixtures) green; reconciliation workflow
verified with a realistic payout scenario.

### Estimate

**12–18 work-days** (estimate).

### Risks

- **Floating-point money errors** — mitigated by integer centimes + dedicated money tests.
- **Double-counting returns** — mitigated by ledger design (one entry per financial event)
  and the return-specific test cases.
- **Ambiguous ad allocation** — mitigated by making the rule explicit, configurable,
  and visible in the breakdown; no hidden defaults.

---

## Phase 4 — Integrations (WhatsApp, carrier, jobs, webhooks)

**Goal:** connect the product to the real world — messaging, shipping, and background work.

### Tasks

| # | Task |
|---|---|
| 4.1 | Adapter framework: provider-agnostic interfaces, credentials stored encrypted server-side, never in frontend code |
| 4.2 | Background jobs: Redis + BullMQ (only now that slow external work exists), retry policy, dead-letter handling, job observability |
| 4.3 | WhatsApp Business Platform: template messages, consent tracking, message status webhooks, retry handling, message logs, cost tracking |
| 4.4 | First carrier adapter: shipment creation, tracking, cancellation, delivery-status sync, COD settlement data where supported |
| 4.5 | Webhook processing: signature verification where supported, idempotency keys, duplicate delivery creates no duplicate events |
| 4.6 | E-commerce adapter interfaces prepared: YouCan, Shopify, documented integration framework (no fake "connected" states) |
| 4.7 | Meta Conversions API: prepared only (interface + docs) — not claimed as working |
| 4.8 | Frontend: Integrations page (connect/disconnect, status, logs), Shipping page |
| 4.9 | Docs: integration setup guides, webhook contract, adapter authoring guide |

### Acceptance criteria

- A carrier webhook delivered twice produces exactly one status change and one event
  (idempotency proven by test).
- A WhatsApp message send failure retries per policy, is logged, and never loses the
  order context; consent is checked before sending.
- No integration is shown as "connected" in the UI unless credentials verify against
  the provider (sandbox or real docs).
- Webhook signature verification rejects forged payloads in tests.

### Dependencies

- Phase 3 exit gate.
- **Real credentials / sandbox access** for WhatsApp + the chosen first carrier —
  these require the user's accounts and approvals; this is the most likely delay.
- Current provider API docs verified before implementation (APIs change; do not build
  from memory).

### Exit gate

WhatsApp + first carrier working end-to-end against sandbox/real provider; webhook
idempotency + signature tests green.

### Estimate

**15–25 work-days** (estimate) — wide range because provider docs, sandbox access and
credential approval are outside the team's control.

### Risks

- **Credential/access delays** — mitigate by building against documented mocks/test
  adapters first, swapping in real credentials when available.
- **Provider API drift** — verify docs immediately before implementing each adapter.
- **Webhook storms / duplicates** — idempotency keys + queue-based processing from day one.

---

## Phase 5 — Intelligence (automation, AI Gateway, advanced analytics, returns)

**Goal:** turn the operational system into an intelligent one — automation and AI that
save time without ever acting on unverified output.

### Tasks

| # | Task |
|---|---|
| 5.1 | Automation engine: rules with trigger + conditions + actions + enabled flag + execution history + retry policy + error reporting (deterministic triggers/actions first; no visual workflow editor in MVP) |
| 5.2 | Starter automations: new-order confirmation message, high-value order follow-up task, no-answer retry reminder |
| 5.3 | Returns management: return/exchange workflow, return reasons, restock handling, return cost in finance |
| 5.4 | AI Gateway abstraction: provider-agnostic, usage + cost tracking, workspace-level limits, error handling, data minimisation, provider config |
| 5.5 | First AI features (behind the gateway, clearly labelled): customer message suggestions, order-risk insights, operational summaries, performance explanations |
| 5.6 | Advanced analytics: cohort / city / product / carrier views, natural-language analytics (read-only queries only) |
| 5.7 | Frontend: Automation + Returns pages, AI panels with usage display |
| 5.8 | Docs: automation rule reference, AI Gateway docs, AI limitations + cost policy |

### Acceptance criteria

- An automation rule fires exactly when its trigger + conditions match, logs its run,
  and retries/fails visibly — never silently.
- AI suggestions never execute financial or operational actions; every AI action
  requires human authorisation + validation.
- AI usage/cost per workspace is tracked and capped; exceeding the limit degrades
  gracefully (feature disabled with a clear message, not a crash).
- Returns flow updates stock, finance and order status consistently.

### Dependencies

- Phase 4 exit gate (jobs + webhooks exist for automation actions).
- AI provider choice + budget cap approved by the user.

### Exit gate

Automation + AI Gateway test suites green; returns workflow verified end-to-end;
AI cost/limit behaviour demonstrated.

### Estimate

**15–22 work-days** (estimate).

### Risks

- **AI output treated as fact** — mitigated by labelling, validation, and the
  no-auto-execution rule.
- **Automation loops** (a rule triggering itself) — mitigated by run history, max-depth
  guards, and disabled-by-default risky rules.
- **AI cost overrun** — mitigated by workspace limits + cost tracking from the first AI call.

---

## Phase 6 — Beta (security, performance, E2E, docs, pilot)

**Goal:** prove the product is safe and usable with real merchants before any launch claim.

### Tasks

| # | Task |
|---|---|
| 6.1 | Security review: re-run the SECURITY.md checklist, dependency audit, secret scan, penetration-style checklist (auth bypass, tenant leak, IDOR, injection) |
| 6.2 | Performance testing: list pagination at 10k+ orders, dashboard query timing, index verification, N+1 review |
| 6.3 | End-to-end testing (Playwright): critical journeys — signup → workspace → import orders → confirm → ship → deliver → reconcile → profit report |
| 6.4 | Data export + deletion workflows (PDPA Law 09-08): merchant data export, account/workspace deletion |
| 6.5 | Documentation completion: README, all docs/ files current, API docs match the real API, deployment runbook |
| 6.6 | Billing/subscriptions: `Subscription` model, plan limits enforcement (orders/users/AI usage), upgrade/downgrade paths — only after the core product is proven |
| 6.7 | Pilot merchants: 2–3 real Moroccan COD merchants onboarded, feedback loop, bug-fix cycle |
| 6.8 | Launch readiness decision: go / no-go against the exit gate, with the user |

### Acceptance criteria

- Zero known critical/high security findings open; all findings tracked or fixed.
- Playwright critical-journey suite green against a staging deployment.
- A pilot merchant completes a full order-to-reconciliation cycle unaided.
- Subscription limits enforced in the backend (a free-plan merchant cannot exceed
  limits by calling the API directly).

### Dependencies

- Phase 5 exit gate.
- Pilot merchants recruited; staging environment deployed (see DEPLOYMENT.md).

### Exit gate

User's explicit go/no-go. Beta is not "launched" until the user says so.

### Estimate

**10–15 work-days** (estimate) + pilot feedback cycle (calendar time, not just work-days).

### Risks

- **Pilot feedback requiring rework** — expected; budget a fix cycle, do not treat
  pilot as a demo.
- **Performance surprises at real volume** — mitigated by Phase 6.2 load testing before
  pilot, not after.
- **Launch pressure** — the exit gate is the user's decision, not a date.

---

## Overall estimate

| Phase | Estimate (work-days) |
|---|---|
| Phase 0 — Foundation docs + skeleton | Done |
| Phase 1 — Foundation | 12–18 |
| Phase 2 — Core Operations | 15–22 |
| Phase 3 — Finance | 12–18 |
| Phase 4 — Integrations | 15–25 |
| Phase 5 — Intelligence | 15–22 |
| Phase 6 — Beta | 10–15 |
| **Total (Phases 1–6)** | **79–120 work-days (estimate)** |

These are estimates, not a schedule. Calendar time will be longer: approvals, credentials,
pilot feedback and the user's availability all add elapsed time without adding work-days.

## Cross-cutting risks (all phases)

1. **Tenant isolation failure** — the single highest-severity risk. Permanent mitigation:
   isolation tests in CI, code-review rule, no tenant query without a workspace filter.
2. **Financial inaccuracy** — integer centimes, ledger design, centime-level fixtures.
3. **Third-party dependency delays** (WhatsApp, carriers, AI provider) — mock/test adapters
   first; never block the whole phase on one credential.
4. **Hosting cost / payment-card constraint** — see DEPLOYMENT.md: no card is added to any
   provider without the user's explicit approval.
5. **Scope creep** — anything not in the current phase's task list goes to the backlog
   (CHECKLIST.md "Not started" / future), not into the current phase.
