# COD Commerce OS — Launch Readiness Report

> **For Waha to decide. This report is evidence, not a decision.**
> It does not declare the product launched, and it does not make the
> go / no-go call — that is yours, in §9. What it does is put every
> criterion, the evidence for it, and every open blocker in one place
> so the decision is an informed one.
>
> **Date:** 2026-12-10 (Phase 6 §6.8, updated by the Phase 6 coordinator
> after all three workers reported) · **Scope:** all of Phase 6.
> Tasks 6.1–6.4 results below are the workers' verified results,
> confirmed by the coordinator (see §2.1–§2.4 and §2.10).
>
> **Nothing in this repo is deployed or launched.** All work is local
> in `~/workspace/cod-commerce-os/`; pushes to GitHub await your
> approval per phase.

---

## 1. Verdict summary (evidence, not a decision)

| Criterion | Status at time of writing |
|---|---|
| Security review (6.1) | **PASS with open items** — 3 High findings fixed + proven by tests; npm audit unverifiable in this VM (open finding O6); no professional pentest (O1) |
| Performance at 10k+ orders (6.2) | **PASS** — 10,500 orders measured; dashboard 2,908 → 883 ms after a real fix; indexes verified; no N+1 found |
| Playwright E2E on staging (6.3) | **PASS on local staging** — 4/4 Playwright tests green (local server + client build, not a hosted staging deployment) |
| PDPA export + deletion (6.4) | **PASS** — export + workspace/account deletion implemented + tested (8 tests); API-only, no Settings UI yet |
| Finance accuracy (Phase 3) | **Proven to the centime** on fixtures (see §2) |
| Docs + API reconciliation (6.5) | **Done** — drift fixed, runbook written (see §3) |
| Billing / subscriptions (6.6) | **Done, manual provider only** — limits enforced + tested; no payment provider, no prices (see §4) |
| Pilot merchants (6.7) | **Blocked** — no merchants recruited; preparation only (see §5) |
| Staging / production deployment | **Does not exist** — no host, Atlas database, or domain provisioned |
| Integrations (live) | **Mock-only** — no live WhatsApp, carrier, or AI provider (see §6) |

**Bottom line of the evidence:** the product's core (orders, finance,
tenancy, billing limits) is implemented and tested, security and
performance gates pass on the evidence above, E2E passes on local
staging, and PDPA export/deletion works — but the launch criteria are
**not met**: there is no staging deployment, no pilot merchant has
completed a cycle, live integrations are mock-only, and the billing
provider, carrier, WhatsApp app, AI provider, email provider, Atlas
and host decisions are all still Waha's. The GO / NO-GO decision is
Waha's — record it in §9.

---

## 2. Per-criterion evidence

### 2.1 Security (6.1) — pass with open items

- `docs/SECURITY_REVIEW.md` + `apps/server/tests/security-review.test.js`
  (22 tests, all passing; 4 failed before the fixes, as designed).
- **3 High findings found and fixed, each proven by a test:**
  F1 logout/revoke did not kill the access token (requireAuth never
  checked the session) — now rejected unless the session is live;
  F2 unsigned webhooks accepted with no secret in any environment —
  now fail-closed in production (401), dev/test keep accept-and-warn;
  F3 `.env.example` JWT placeholders (40/51 chars) passed the ≥32-char
  check — startup now rejects placeholder-shaped secrets.
- Passed without change: tenant isolation/IDOR (B gets 404), NoSQL
  injection, stored-XSS returned as JSON only, CSRF foreign-Origin
  403, CORS allow-list, no stack traces, webhook HMAC + idempotency,
  AI endpoints mutate zero rows, AES-256-GCM credentials fail closed,
  bcrypt cost 12, rate limits. Secret scan of the working tree: zero
  hits; only `.env.example` files exist.
- **Open findings:** O1 no professional pentest (Medium); O2 denied
  cross-workspace attempts are not audit-logged (Low); O3 CSRF allows
  no-Origin requests by design (Low); O4 PDPA/CNDP legal check pending
  (Medium, needs a lawyer); O5 password-reset email provider
  unconfigured (Low, pre-existing); **O6 `npm audit` unverifiable in
  this VM** — the registry audit endpoint returns 403 `policy_denied`;
  offline audit is not authoritative, so dependency vulnerabilities
  are NOT proven clear; O7 no `.git` locally, so git-history secret
  scan could not run.
- **Gate:** zero known critical/high findings open — met for findings
  found by this review; O6 means the dependency-audit part is
  unverified, not clean.

### 2.2 Performance (6.2) — pass

- `docs/PERFORMANCE.md` + `apps/server/scripts/perf-10k.mjs`:
  10,500 orders, 200 customers, in-memory Mongo, this VM (shared,
  load avg 3.5–11.5 — absolute ms are not production numbers).
- Measured (median of 3, warm-up): orders list p1 35 ms / filtered
  31 ms / search 101 ms; **dashboard overview (30d, 5,250 orders)
  2,908 → 883 ms after the fix** (~70% faster); profit report (60d,
  all 10,500) 575 ms; customers list p1 10 ms.
- **Real fix:** dashboard recomputed the full profit report 5× per
  call (KPIs + revenue series + 3 dimensions); delivery-performance
  3×. Now 1 shared report each; profit figures identical across runs
  (netProfit 91,376,300 centimes).
- Indexes verified live: 14 Order, 6 Customer, 5 Expense indexes;
  explain on the list query is index-driven (20 docs examined, 1 ms).
  **N+1: none found** in any hot path. Remaining slow spots: full-
  document profit-report load (no projection), in-memory profit math,
  `skip()` deep pagination (noisy: 77 ms clean vs up to ~800 ms
  contended — re-measure on a quiet machine).

### 2.3 End-to-end testing (6.3) — pass on local staging

- Playwright suite in `e2e/` (config, global setup/teardown,
  `auth.spec.mjs`, `isolation.spec.mjs`, `journey.spec.mjs`):
  **4/4 passed** on local staging (throwaway local mongod + real API
  server :5000 + production client build on vite preview :5173).
- Journey verified to the centime via API: signup → first store →
  product → CSV import (1 order, 2×249 MAD) → confirm → ready →
  ship → in transit → deliver → carrier payout 498.00 MAD → profit
  report (delivered 49800, settled 49800, expected 0, gross = net =
  28800 minor; UI shows "MAD 498.00" / "MAD 288.00"). Delivered ≠
  settled proven mid-journey (collected before payout, settled after).
  Auth round-trip and tenant isolation also pass.
- **Bugs found by E2E and fixed:** (1) Critical — every client form
  was broken: `Input`/`Select`/`Textarea` did not forward refs, so
  react-hook-form fields were never registered and every form
  submitted empty values; fixed with `forwardRef`. (2) Dashboard AI
  panel race — first AI-summary request went out without
  `x-workspace-id` and the error alert stuck on every fresh login;
  fixed by syncing the workspace id synchronously. (3) Date filters
  excluded today (end-date exclusive at midnight) — the Reconciliation
  page's default range hid today's delivered orders; fixed to
  inclusive end-of-day, with regression tests.
- **Gate caveat:** this is local staging, not a hosted staging
  deployment — the roadmap gate ("green against a staging
  deployment") is met in substance locally, not against hosted infra,
  because no staging deployment exists yet.

### 2.4 PDPA data export + deletion (6.4) — pass

- `GET /api/v1/pdpa/export` (+ orders/customers CSV), `POST
  /pdpa/workspace/delete`, `POST /pdpa/account/delete`, in
  `apps/server/src/services/pdpaService.js` + routes + validation;
  `tests/pdpa.test.js` **8/8 passing**; `docs/PDPA_DATA.md`.
- Export is the full workspace bundle (members, customers, products,
  orders + events, expenses, ledger, payouts, returns, messages,
  integrations, automations, AI usage, imports, shipments, carriers,
  stores, audit logs) with an audit entry; secrets are never exported
  (credential ciphertexts, invite token hashes, password hashes,
  refresh tokens — proven by test). Export is tenant-isolated
  (B-member and viewer get 403).
- Deletion (Owner only, exact workspace name required) deletes every
  workspace-scoped collection; audit logs are **anonymised, not
  deleted** (actor → `[deleted]`, IP/user-agent scrubbed) and retained
  90 days as the deletion audit trail; user accounts are not deleted
  by workspace deletion. Account deletion deletes all owned
  workspaces, removes other memberships, deletes pending invitations,
  revokes all sessions (old cookies → 401), and writes an anonymised
  `account.deleted` row. Tests prove wrong confirmation deletes
  nothing and other owners' workspaces survive account deletion.
- **Known limits:** API-only, no Settings-page UI yet; the 90-day
  audit purge is a documented ops job, not yet automated;
  backup-window enforcement is a hosting/Atlas setting to confirm
  before beta; no CNDP filing (legal, not software).
- Server lint on `pdpaService.js` is now clean (the 3 unused-var
  errors reported in the draft were fixed by the 6.4 worker before
  handoff — coordinator re-verified with `npx eslint`).

### 2.5 Finance accuracy (Phase 3, carried) — proven

- Hand-computed 10-order fixture (6 delivered, 2 returned, 2
  cancelled; ads 5,000) reproduced **to the centime**: delivered
  revenue 149,400 / gross 48,400 / **net 43,400** centimes; partial
  payout 49,800 → settled 49,800 / outstanding 99,600; double-settle
  rejected 422; full payout → settled 149,400 / outstanding 0.
- TESTING_STRATEGY fixture: net 6,300 centimes, normative.
- Returned orders contribute 0 revenue; return shipping costed
  exactly once. "Delivered" never means "collected" — only a matched
  CarrierPayout sets `settled`.
- Ad-allocation default (`per_delivered_order`, remainder to the
  largest order) and the rounding policy (half-up, per-line then
  summed) are **documented defaults still awaiting Waha's explicit
  confirmation** — finance is correct per the documented rules, but
  the rules themselves are unconfirmed.

### 2.6 Documentation (6.5) — done

- `README.md`, all `docs/` files reviewed against the real code.
  Drift fixed in this pass (see API docs §18):
  client `Idempotency-Key` does not exist; rate limits are 300/15 min
  (API) and 20/IP+email/15 min (auth), not the draft's numbers;
  `POST /auth/revoke-all` was undocumented; `POST
  /webhooks/stores/:storeId` and `POST /files/upload` do not exist.
- New: `docs/DEPLOYMENT_RUNBOOK.md` (deploy, env vars, Atlas setup,
  health checks, rollback, what is NOT live).
- `DATABASE_SCHEMA.md` §20 corrected (`SUBSCRIPTION_LIMIT`, not
  `SUBSCRIPTION_LIMIT_EXCEEDED`) + §24 PilotFeedback (old §24–§26
  renumbered to §25–§27); `SYSTEM_ARCHITECTURE.md` billing/webhook
  rows corrected (no `startCheckout`, no billing webhook, no
  `STRIPE_*` vars); `PRODUCT_REQUIREMENTS.md` §12.5 marked done with
  the manual-provider caveat.
- `docs/CHECKLIST.md` Phase 6 rows 6.5–6.8 updated; `GOAL.md` updated.

### 2.7 Billing / subscriptions (6.6) — done, manual provider only

- `Subscription` model + `billingService` + `/api/v1/billing`
  (subscription, plans, change-plan, usage, invoices) + Billing page
  (`/billing`, Owner/Admin) — all real backend data.
- Limits enforced in services and **proven by tests**
  (`tests/billing.test.js`, 17 tests): over-limit order create → 403
  `SUBSCRIPTION_LIMIT` (both a stored-limit test and the real free
  limit of 100 orders/month blocking the 101st); over-limit member
  invite → 403 (free plan: 3 seats); over-limit AI call on the free
  plan → 429 `AI_LIMIT_EXCEEDED`, then 200 after upgrade to starter.
  Downgrade never deletes data (proven: orders stay readable).
- **Honest limits:** provider is `'manual'` — no billing provider,
  no prices (`priceMinor: null`), no checkout, no billing webhook,
  invoices are `[]`. Plan changes are Owner-only and audited.
- **Known gap (pre-launch):** WhatsApp and store limit checks are
  implemented and unit-tested but **not yet wired** into the WhatsApp
  send / store-create paths. They must be wired before any paid plan
  is sold.

### 2.8 Pilot merchants (6.7) — blocked, preparation only

- Preparation done: `docs/PILOT_ONBOARDING.md` (checklist, merchant
  needs, staging access steps, test script, feedback loop), pilot
  feedback form (in-app on the Billing page, wired to
  `POST /api/v1/pilot-feedback`, stored per workspace), staging-ready
  build note.
- **No pilot merchant has been recruited. No pilot has run. No pilot
  feedback exists.** Recruitment of 2–3 real Moroccan COD merchants
  is Waha's decision and cannot be done by agents.
- Pilot acceptance criterion (a pilot merchant completing a full
  order-to-reconciliation cycle unaided) is therefore **not met**.

### 2.9 Integrations — mock-only

| Integration | Status |
|---|---|
| WhatsApp Business | Mock adapter only. Real `meta_cloud` adapter implemented, never exercised against Meta. No app, phone number, or token. |
| First carrier | Mock only. No carrier chosen; no account/sandbox. Amana public sandbox not verifiable (search 2026-12-10). Tracking is `MOCK-<orderNumber>`. |
| YouCan / Shopify | Interfaces only — every method `501 NOT_IMPLEMENTED`. |
| Meta Conversions API | Stub only — `501 NOT_IMPLEMENTED`. |
| AI provider | Deterministic + `mock_llm` only. No real LLM, no budget cap approved. |
| Email | No provider — reset links and invite emails are not sent. |
| File uploads | No storage — `POST /files/upload` does not exist. |

### 2.10 Test evidence (this report's scope)

- Phase 5 baseline (parent report): **243/243 server tests (25
  files)**, client build + lint clean, live smoke 35/35 on mocks.
- Phase 6 §6.6–6.7 addition: **17 new billing/pilot-feedback tests**
  (`tests/billing.test.js`), all passing; existing tests that exceed
  free-plan limits were updated to run on paid plans (permissions
  fixture → growth; AI fixtures → starter; Phase 4 permissions test →
  starter; 1,000-row CSV import → scale) — no test was disabled or
  weakened, and the limit enforcement they now exercise is the new
  behaviour under test.
- Full-suite runs by this worker (2026-12-10, local, `apps/server npm test`):
  - Run 1 — **266/268 pass (27 files)**. 2 failures: `workspaces.test.js:154`
    (duplicate-invite returned 403 `SUBSCRIPTION_LIMIT` instead of 409 —
    this worker's seat-limit check ran before the duplicate check; fixed
    by checking duplicates/self first, limit second — see `docs/CHECKLIST.md`
    Phase 6 notes) and one further failure whose detail was lost in the
    truncated tail output (not identified; not re-observed in run 2).
  - Run 2 (after the fix) — **287/289 pass (28 files)**. 2 failures, both
    re-verified green in isolation afterwards: `auth.test.js`
    refresh-reuse test failed because the 6.1 worker was editing that file
    mid-run (current file passes standalone, **26/26**); `csv-import.test.js`
    1,000-row fixture hit its 120 s timeout under parallel-worker CPU
    contention (passes standalone). No full-suite run has yet been green in
    a single shot while parallel workers are still editing; the coordinator's
    final gate run is the authority.
- Client: build succeeds (~23s), lint clean; i18n parity **1,131 keys
  EN/FR/AR, 0 missing**.
- **Coordinator final gate run (2026-12-10, after all workers
  finished):** full server suite sequential
  (`npx vitest run --fileParallelism=false`, to avoid the 60 s
  `beforeAll` mongod-boot hook timeouts seen under parallel load on
  this 1.5-CPU VM) — **292/292 pass, 29 files, exit 0** (1,034 s).
  This is the first single green full-suite run; it includes the
  coordinator's fix for the billing 101st-order E11000 race (one-time
  retry in `customersService.upsertByPhone` — billing 17/17 + race
  test pass). Playwright re-run by the coordinator (client rebuilt
  with `VITE_API_URL=http://localhost:5000/api/v1`): **4/4 pass**.
  Server lint clean, format check clean, client build (~10 s) +
  lint clean, all re-verified by the coordinator.

---

## 3. Open blockers (Waha's decisions — no agent can clear these)

| # | Blocker | Why it blocks launch |
|---|---|---|
| 1 | **Pilot merchants not recruited** (2–3 real Moroccan COD merchants) | No real merchant has completed a cycle; the pilot acceptance criterion is unmet |
| 2 | **No staging/production deployment** (host, Atlas database, domain all undecided) | E2E cannot run against staging; nothing is hosted |
| 3 | **No carrier chosen** (no account/sandbox) | Live shipping/tracking/settlement is unproven; mock only |
| 4 | **No WhatsApp Business app/credentials** | Live messaging is unproven; mock only |
| 5 | **No AI provider + budget cap approved** | Live AI is unproven; deterministic/mock only |
| 6 | **No billing provider + no prices set** | No paid plan can be sold; plan changes are manual |
| 7 | **Atlas reuse vs separate cluster undecided** | Production data placement is undecided |
| 8 | **Backend host undecided** (Vercel serverless vs Railway vs Fly.io) | Staging cannot be provisioned |
| 9 | **No email provider** | Password-reset/invite emails cannot be sent |
| 10 | **Ad-allocation default + rounding policy unconfirmed** | Finance rules are documented but not Waha-confirmed |
| 11 | **`npm audit` unverifiable in this VM (O6)** | Dependency vulnerabilities are not proven clear; re-run `npm audit` from an allowed network before beta |
| 12 | **No professional pentest (O1)** | The security review is agent-run; a professional pentest is still open (Medium) |

## 4. Known limitations carried from Phases 1–5

- Webhooks accepted unverified when no secret is configured in
  dev/test only — **production now fails closed (401)** after the
  Phase 6 fix (F2); production MUST still set
  `WHATSAPP_APP_SECRET` / `CARRIER_WEBHOOK_SECRET`.
- BullMQ untested against live Redis.
- `format:check` now passes on the 14 pre-existing Phase 2–3 files
  (formatted in Phase 6; coordinator re-verified — all server files
  Prettier-clean).
- No email verification on registration; register creates user +
  workspace sequentially, not in a transaction.
- Customer merge and single-customer export not implemented; no max-3
  confirmation-attempt enforcement; no nightly metrics reconciliation.
- CSV import runs synchronously in-process (202 returns after
  processing); errors capped at 50 rows.
- Analytics revenue-series `netProfit` excludes workspace-level
  fee/other expenses (aggregate profit report is authoritative).
- Dashboard/Analytics UI gates finance behind Manager+ while the API
  also allows Viewer reads.
- WhatsApp/store plan limits not yet wired (see §2.7).
- Coordinator fix in Phase 6: concurrent customer upserts for a
  not-yet-existing customer could still race to E11000 in the
  direct-service parallel path (billing 101st-order test) — fixed
  with a one-time retry in `customersService.upsertByPhone`; billing
  test now passes (17/17) plus the Phase 3 race test.

## 5. What "launch" would require (checklist for the decision)

- [ ] Staging deployed + health-checked (runbook §7).
- [x] 6.1 security gate: zero known critical/high findings open (3 High fixed + proven; npm audit unverifiable in this VM — see blocker 11).
- [x] 6.2 performance gate: 10k+ orders, dashboard timing, indexes, N+1 (dashboard 883 ms after fix).
- [x] 6.3 Playwright critical journeys green **on local staging** (4/4; hosted staging does not exist yet — see §2.3 caveat).
- [x] 6.4 PDPA export + deletion working.
- [x] Server lint clean — confirmed by coordinator in the final gate run (server lint + format clean, client lint clean).
- [ ] 2–3 pilot merchants recruited and each completed a full
      order-to-reconciliation cycle unaided (or every blocker recorded
      and fixed).
- [ ] Waha's decisions recorded: carrier, WhatsApp app, AI provider +
      budget cap, billing provider + prices, Atlas, backend host,
      email provider, ad-allocation default + rounding policy.
- [ ] Server lint clean (including `pdpaService.js`).
- [ ] Phases 1–6 pushed to GitHub with Waha's approval.

## 6. GO / NO-GO — for Waha

> **This section is left for Waha. No agent has decided it, and the
> product is not launched.**
>
> **Decision:** ☐ GO — launch (state the scope: staging pilot / production pilot / full launch)
> ☐ NO-GO — do not launch yet (state what must change first)
>
> **Decided by:** ______________________ **Date:** __________
>
> **Notes / conditions:**
>
> _Write the decision here when it is made. The evidence in §§1–5 is
> the basis; if the decision is GO, name the scope and the date, and
> record which blockers in §3 were accepted, deferred, or cleared._
