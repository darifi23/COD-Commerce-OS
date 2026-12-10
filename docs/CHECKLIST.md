# COD Commerce OS — Development Checklist

> **Living document.** Update this file — not the roadmap — when a task changes status.
> Statuses: `Not started` · `In progress` · `Blocked` · `Done`.
> "Done" means: implemented + tests green + docs updated + reviewed. A page that renders
> is not Done. Owner is a role until a person is assigned; reassign by editing the row.
>
> Last updated: 2026-12-10 (Phase 6 tasks 6.5–6.8 done by the docs/billing/pilot worker; tasks 6.1–6.4 are parallel work in progress — see their rows. Sendit live carrier adapter added as Phase 4 row 4.10, mock-tested only, live E2E blocked on Waha's account + keys.)

## Phase 0 — Foundation docs + skeleton

| Task | Status | Owner | Notes |
|---|---|---|---|
| README.md (vision, stack, layout, run instructions) | Done | Architect | States Phase 0 scope honestly |
| DEVELOPMENT_ROADMAP.md (Phases 1–6, gates, estimates) | Done | Architect | Estimates labelled as estimates |
| TESTING_STRATEGY.md | Done | QA Engineer | — |
| SECURITY.md | Done | Security Engineer | Incl. PDPA Law 09-08 note |
| DEPLOYMENT.md | Done | DevOps Engineer | Incl. no-card hosting constraint |
| CHECKLIST.md (this file) | Done | Architect | — |
| Root package.json (workspaces, honest placeholder scripts) | Done | Full-Stack Engineer | Scripts fail honestly, exit 1 |
| apps/server/package.json | Done | Backend Engineer | Versions matched to KDP Intelligence |
| apps/client/package.json | Done | Frontend Engineer | Versions matched to KDP Intelligence |
| .env.example (placeholders only) | Done | Backend Engineer | No real secrets |
| .gitignore | Done | DevOps Engineer | — |
| apps/server/src/index.js (stub: env + /health only) | Done | Backend Engineer | No fake routes |
| apps/client/src/main.jsx (placeholder page) | Done | Frontend Engineer | No fake dashboard data |
| Verify all Phase 0 files exist (`ls`) | Done | Architect | Verified 2026-12-09 |

## Phase 1 — Foundation

| Task | Status | Owner | Notes |
|---|---|---|---|
| 1.1 Tooling: ESLint + Prettier, Vite + Tailwind config, shared response/error helpers | Done | Full-Stack Engineer | Server 76/76 tests, client build + lint clean 2026-12-09 |
| 1.2 Database connection + env-validated config module | Done | Backend Engineer | Env-validated config; test env uses mongodb-memory-server, no Atlas |
| 1.3 Schemas: User, Workspace, WorkspaceMember, Store, AuditLog | Done | Database Architect | + WorkspaceInvitation (SHA-256 token, 7-day expiry); see DATABASE_SCHEMA.md §3.1 |
| 1.4 Auth: register/login/logout, bcryptjs, HTTP-only JWT cookies, password reset, session revocation | Done | Backend Engineer | Register sets status active (no email verification in Phase 1); reset token in response only in test env |
| 1.5 Workspaces: create, invite/join members, switch workspace | Done | Backend Engineer | Canonical POST /members + /members/invite alias; accept via /members/accept and /invites/:token/accept; expired → 410 |
| 1.6 Roles & permissions: Owner/Admin/Manager/Operator/Viewer, middleware + service enforcement, matrix doc | Done | Backend Engineer | Matrix §6.3 is authoritative: PATCH workspace Owner-only, stores Owner/Admin, audit read Owner/Admin |
| 1.7 Tenant isolation + isolation test suite | Done | Backend Engineer + QA Engineer | Header-only x-workspace-id, missing → 400, non-member → 403; live curl E2E verified 2026-12-09 |
| 1.8 Centralised errors, /api/v1/ envelope, Zod validation, rate limiting, headers, CORS | Done | Backend Engineer | CSRF is Origin/Referer check, not double-submit token (see API docs §1.3) |
| 1.9 Audit logging for sensitive operations | Done | Backend Engineer | Append-only, Owner/Admin read; 7 audit tests green |
| 1.10 Frontend: auth pages, onboarding, app shell, shared UI system, i18n EN/FR/AR + RTL, TanStack Query | Done | Frontend Engineer | + AcceptInvite page (/invite/:token); integration fixes 2026-12-09: register TDZ bug, locale/type field mapping, Owner-only settings gating |
| 1.11 Docs: SYSTEM_ARCHITECTURE.md, DATABASE_SCHEMA.md, API_DOCUMENTATION.md, PRODUCT_REQUIREMENTS.md | Done | Architect | Phase 1 implementation notes added to all three docs; API tables corrected to implemented behaviour (locale, header-only scope, Origin CSRF, matrix precedence, meta on members list, invite token, unimplemented endpoints marked) |
| Phase 1 exit gate: isolation + permission tests green, auth E2E verified, docs merged | Done | Architect | 76/76 server tests (7 files); client build 4.3s + lint clean; live E2E (register→login→workspace→store→invite/accept→cross-workspace 403) verified 2026-12-09 on in-memory DB |

## Phase 2 — Core Operations

| Task | Status | Owner | Notes |
|---|---|---|---|
| 2.1 Schemas: Product, ProductVariant, Customer, Order, OrderItem, OrderEvent + workspace indexes | Done | Database Architect | Models + indexes implemented; exercised by Phase 2 test suites |
| 2.2 Products & variants CRUD, SKU, prices, stock, low-stock alerts, performance | Done | Full-Stack Engineer | 9 products tests green; cost fields gated (Owner/Admin/Manager, or Operator/Viewer with showCostsToOperators) |
| 2.3 Controlled stock movements (reason + operation recorded) | Done | Backend Engineer | Atomic $inc guard + StockMovement per change; smoke verified 100 + Σmovements = stockQuantity |
| 2.4 Customers CRM: profiles, normalised phones, history, metrics, notes, tags | Done | Full-Stack Engineer | 7 customers tests green; metrics recomputed from order history. NOT built: POST /customers/merge and GET /customers/:id/export (marked as such in API docs §7) |
| 2.5 Orders: create/edit, numbers, items, prices/costs, discounts, shipping, COD, source, notes | Done | Full-Stack Engineer | Client prices rejected 422; active-store requirement enforced (422 if none); duplicate warning via duplicateOfOrderId |
| 2.6 Order lifecycle state machine + OrderEvent audit trail | Done | Backend Engineer | 9 lifecycle tests green; full journey verified live in smoke (new→…→delivered, paymentStatus collected, never settled). NOT enforced: max-3 confirmation-attempt limit (see DATABASE_SCHEMA App. D) |
| 2.7 Orders list: filters, search, pagination, sorting, bulk actions | Done | Full-Stack Engineer | 14 orders tests green; phone search (0612345678 → +212…) verified live; bulk/export audit rows fixed in QA (entityId was '' — see 2.11) |
| 2.8 CSV import (duplicate detection + error report) and CSV export | Done | Backend Engineer | 8 csv-import tests green incl. 1,000-row fixture; re-import creates 0 new orders (verified live). Import runs synchronously in-process (not a background job); errors capped at 50 rows |
| 2.9 Order detail + history timeline | Done | Frontend Engineer | OrderDetail renders OrderEvents (fromStatus/toStatus) + transition buttons; client build + lint clean |
| 2.10 Frontend: Orders, Customers, Products pages | Done | Frontend Engineer | Pages built; shared ./orderStatus export added and client lib now re-exports it (no more copy); Dashboard stores-list bug fixed (data is a bare array, not data.stores) |
| 2.11 Docs: DATABASE_SCHEMA + API docs extended (Phase 2) | Done | Architect | API docs §6–8 rewritten to the implemented backend (envelopes, *Minor fields, status enums, sort allow-list, import statuses, no settlementStatus, 'phone' source rejected, active-store rule); deviations noted in DATABASE_SCHEMA App. D |
| Phase 2 exit gate: lifecycle + import + stock tests green, full order journey E2E | Done | Architect | 124/124 server tests green (12 files, incl. new bulk/export audit regression test), confirmed on final QA run 2026-12-10; client build + lint clean; live smoke 34/34 passed. Nothing pushed — push awaits Waha's approval |

## Phase 3 — Finance (Delivered Profit Intelligence)

| Task | Status | Owner | Notes |
|---|---|---|---|
| 3.1 Money model: integer centimes, rounding policy doc, multi-currency-ready schema | Done | Backend Engineer | Half-up, per-line then summed; `currency: MAD`, non-MAD rejected. Rounding policy + ad-allocation default are documented defaults still awaiting Waha's explicit confirmation |
| 3.2 Schemas: Expense, CarrierPayout, ledger entries | Done | Database Architect | Implemented; deviations from §18/§19 recorded in DATABASE_SCHEMA App. E (no Carrier model, carrierName identifier, payoutReference, status enum) |
| 3.3 Cost configuration (product, packaging, shipping, return, fees, other) | Done | Full-Stack Engineer | GET/PATCH /finance/settings (Owner/Admin PATCH); per-order snapshots win, delivered/returned fall back to defaults (500/2500/2500) |
| 3.4 Profit engine: per-order + aggregate gross/net profit with breakdown | Done | Backend Engineer | Delivered basis; gross excludes fees; net = gross − ads − fees − other; every figure carries its breakdown. Fixture net 6,300 verified to the centime |
| 3.5 Ad-cost allocation: per-order / per-delivered / revenue-based / manual | Done | Backend Engineer | Default per_delivered_order; remainder to LARGEST order (differs from SYSTEM_ARCHITECTURE §7.2); per-expense allocation overrides supported. Default still awaiting Waha's explicit confirmation |
| 3.6 Financial ledger + COD reconciliation workflow | Done | Backend Engineer | Append-only ledger; settlement ONLY via explicit CarrierPayout (Owner/Admin); partial payout leaves remainder outstanding; double-settle rejected 422; dispute reverses via ledger entries |
| 3.7 Returns in finance: excluded from collected revenue, costed once | Done | Backend Engineer | Returned = 0 revenue, product/packaging/outbound/return costs counted exactly once (TESTING_STRATEGY fixture normative over API docs §10.6); POST /finance/returns/:orderId records it, reverses settlement if settled; superseded in Phase 5 |
| 3.8 Dashboard analytics from real backend data | Done | Full-Stack Engineer | NEW in QA: GET /dashboard/overview, /analytics/orders|revenue|delivery-performance|customers, /carriers — all real aggregations, empty workspace returns zeros/empty series. Dashboard kpis use the frontend's field names (realisedProfit = settled-basis net, expectedProfit, outstandingCod, overdueCod) |
| 3.9 Frontend: Finance + Analytics pages, reconciliation views | Done | Frontend Engineer | Finance/Reconciliation/Analytics/Dashboard pages wired to the real endpoints; returned/cancelled profit rows stay visible with 0 revenue + cost breakdown; carrier filter/payout modal fixed to use real carrierId only when set (never `name:<name>` as carrierId); by-carrier rows show payout carrierName, returnRate not deliveryRate |
| 3.10 Docs: finance rules + rounding policy | Done | Architect | API docs §9.1/§9.2/§10/§11 rewritten to the implemented API (delivered basis, *Minor keys, carrierName, Owner/Admin payouts, remainder-to-largest, returned-cost rule, /finance/settings, /finance/returns, new dashboard/analytics/carriers endpoints); DATABASE_SCHEMA §18/§18.1/§19 + App. E updated |
| Phase 3 exit gate: centime-level finance fixtures green, reconciliation verified | Done | Architect | 174/174 server tests green (19 files, incl. 12 dashboard/analytics + 1 parallel-creation race regression test), client build + lint clean, live smoke 67/67. Transient 409 flake diagnosed (customer upsert race, keyPattern {workspaceId,phone}) and FIXED with atomic upsert + regression test. Gate PASSED 2026-12-10 — see GOAL.md. Ad-allocation default + rounding policy still await Waha's explicit confirmation |

## Phase 4 — Integrations

| Task | Status | Owner | Notes |
|---|---|---|---|
| 4.1 Adapter framework: provider-agnostic interfaces, encrypted credentials | Done (backend) | Backend Engineer | AES-256-GCM, key from INTEGRATION_ENCRYPTION_KEY; health-check gate; mock WhatsApp + mock carrier; Meta Cloud adapter built, never exercised (no credentials) |
| 4.2 Background jobs: Redis + BullMQ, retries, dead-letter, observability | Done (backend) | Backend Engineer | In-process queue default; BullMQ+Redis behind QUEUE_DRIVER=bullmq + REDIS_URL; retries exponential backoff, dead-letter, GET /jobs |
| 4.3 WhatsApp Business Platform: templates, consent, status webhooks, retries, logs, cost | Done (backend, mock) | Backend Engineer | Docs verified 2026-12-10 (Graph API v27.0); mock adapter default; real Cloud adapter untested — BLOCKER: no WhatsApp Business app/credentials |
| 4.4 First carrier adapter: shipment, tracking, cancellation, status sync, COD data | Done (backend, mock) + Sendit live adapter implemented (mock-tested only) | Backend Engineer | Mock carrier only (deterministic tracking MOCK-<orderNumber>). **Sendit (first live carrier, chosen 2026-12-10): adapter + districts sync + webhook + settlement import + test parcel implemented, 46 new tests in `tests/sendit.test.js`, full suite 338/338 green 2026-12-10; live E2E BLOCKED — no Sendit account/keys (Waha deferred creating the account). See row 4.10.** |
| 4.10 Sendit live carrier: adapter, districts sync, webhook, settlement import, test parcel, UI | Done (mock-tested) — live E2E Blocked | Backend + Frontend + QA Engineer | Adapter (`adapters/carriers/sendit.js`, 737 lines) vs documented API surface (official WooCommerce plugin + Storeep/Dropify help, read 2026-12-10); field names not evidenced are flagged `[AMBIGUOUS]` in source — verify against a real account before going live. Constraints enforced pre-call: district required per parcel (neighbourhood in Casa/Mohammedia), COD ≤ 5,000 MAD/parcel (422, never split), Moroccan phones only, idempotent re-attach on lost responses. Districts sync job `sendit.districts_sync` (weekly staleness); webhook token `?token=…` (constant-time, HMAC alternative, prod fail-closed; dev fallback accepts only when no token exists anywhere — documented). Settlement: NO settlement API — statement-CSV import only (`POST /finance/carrier-payouts/import/sendit`), test-parcel lines rejected. UI: Integrations Sendit section (connect/health/sync/logs, tokenised webhook URL from `GET /carriers/sendit/webhook-url`, test-mode toggle) + Shipping Sendit block + COD-cap warning; i18n 1,168 keys EN/FR/AR, 0 missing; client build 10.8s + lint clean. QA 2026-12-10: full suite 338/338 (30 files), live smoke 19/19 (mocked HTTP only — connect NOT exercised, no live Sendit calls). **Open gaps:** Shipping has no district picker and no test-parcel button (routes exist, UI does not call them — Sendit parcels need an explicit `districtId` via API until the picker lands). **BLOCKED on Waha:** Sendit merchant account + API keys + pickup city/district + written remittance/fee confirmation. |
| 4.5 Webhook processing: signature verification, idempotency keys | Done (backend) | Backend Engineer | HMAC-SHA256 raw-body verification (WhatsApp X-Hub-Signature-256, carrier HMAC); WebhookEvent idempotency; duplicate → 200 {duplicate:true}. QA 2026-12-10: no-secret dev fallback documented (§12.3) — production MUST configure the secret, otherwise forged webhooks are accepted |
| 4.6 E-commerce adapter interfaces: YouCan, Shopify, integration framework | Done (backend) | Backend Engineer | Interfaces only — every method 501 NOT_IMPLEMENTED; no live calls, no fake connected states |
| 4.7 Meta Conversions API: prepared only (interface + docs) | Done (backend) | Backend Engineer | Stub only — sendEvent throws 501 NOT_IMPLEMENTED; Purchase only ever for delivered/settled orders |
| 4.8 Frontend: Integrations page, Shipping page | Done | Frontend Engineer + QA Engineer | Provider-keyed contract reconciled (QA 2026-12-10): provider-keyed routes added backend-side; Jobs panel wired to real GET /jobs; Shipping `codAmount`→`codAmountMinor` fix; server-side search; optional carrier (mock default); i18n parity 862 keys EN/FR/AR |
| 4.9 Docs: integration setup guides, webhook contract, adapter guide | Done | QA Engineer | New docs/INTEGRATION_SETUP.md (setup per provider, webhook contract, adapter authoring, env vars, troubleshooting); API docs §9.1/§12.2 rewritten to the implemented contract + §16.1 QA notes; DATABASE_SCHEMA §21 + Appendix F updated |
| Phase 4 exit gate: WhatsApp + carrier E2E vs sandbox/real, idempotency tests green | Partial | Architect | Gate — see verdict below. Mock E2E green (338/338 server tests, 30 files, 2026-12-10; live smoke 33/33 mock + 19/19 Sendit smoke on mocked HTTP); live WhatsApp + carrier E2E vs sandbox/real is BLOCKED (no credentials; Sendit chosen 2026-12-10, adapter implemented + mock-tested, live E2E awaits Waha's account + keys) — NOT a pass |

## Phase 5 — Intelligence

| Task | Status | Owner | Notes |
|---|---|---|---|
| 5.1 Automation engine: trigger + conditions + actions + history + retry + errors | Done | Backend Engineer + QA Engineer | Triggers `order_created, order_status_changed, order_delivered, order_no_answer, order_returned, order_high_value` (high-value ≥ 50000 centimes); actions `send_whatsapp_template, create_task, send_internal_note, add_order_note, set_order_tag` (flat objects); loop guard depth > 3; idempotency `ruleId:orderId:eventId`; retries via `automation.run` job, 3 attempts then `dead`; 11/11 tests |
| 5.2 Starter automations: confirmation message, high-value follow-up, no-answer retry | Done | Backend Engineer + QA Engineer | `POST /automation/rules/templates/seed` idempotent on `templateKey`, 3 templates, all disabled by default; high-value template fires on a 74700-centime order in live smoke |
| 5.3 Returns management: workflow, reasons, restock, return cost in finance | Done | Backend Engineer + QA Engineer | Flow `requested → approved → received/restocked → exchanged/refunded` (+ `rejected`); restock requested at creation, applied at `receive` via `return_restock` StockMovement; finance exactly once via `recordReturn` + `Return.financeApplied`; `POST /finance/returns/:orderId` superseded but kept working; 7/7 tests; live smoke 10/10 incl. settled-reversal + exchange replacement order |
| 5.4 AI Gateway: provider-agnostic, usage/cost tracking, workspace limits, data minimisation | Done (mock only) | Backend Engineer + QA Engineer | Providers `deterministic` (cost 0) + `mock_llm` (`[MOCK]`, fixed mock rate 20 in / 60 out centimes per 1,000 tokens); limits enforced before the call, `429 AI_LIMIT_EXCEEDED` + `limited` usage row; cost integer centimes; usage rows never store prompts; 8/8 tests. BLOCKER: real AI provider + budget cap still unapproved by Waha |
| 5.5 First AI features: message suggestions, risk insights, summaries, explanations | Done | Backend Engineer + QA Engineer | `POST /ai/suggest-message, /ai/order-risk, /ai/summary, /ai/explain-performance`; every response carries `provider`/`mode`/`usage`; AI never executes financial/operational actions; suggest call mutates nothing (verified in live smoke) |
| 5.6 Advanced analytics + read-only natural-language analytics | Done | Backend Engineer + QA Engineer | `GET /analytics/cohorts|cities|products|carriers` (real data; products carry no profit split) + `POST /analytics/natural-language` (read-only, `422` on unparseable/write requests); 7/7 tests; live smoke 7/7 |
| 5.7 Frontend: Automation + Returns pages, AI panels with usage display | Done | Frontend Engineer + QA Engineer | Automation/Returns/Analytics pages + `OrderAiPanel`/`AnalyticsAiPanel`/`AiUsage` reconciled to the implemented backend contract (8 mismatches fixed — see API docs §17); i18n parity 1,091 keys EN/FR/AR, 0 missing; build ~14s, lint clean |
| 5.8 Docs: automation reference, AI Gateway docs, AI limits + cost policy | Done | QA Engineer | New `docs/AUTOMATION_AND_AI.md` (automation reference, AI Gateway, limits + cost policy, deterministic/mock labelling, no-auto-execution rule, loop guards); API docs §9.2/§11/§12.1/§12.4 rewritten to the implemented API + §17 Phase 5 notes; `DATABASE_SCHEMA.md` §13/§16/§17/§22 + Appendix G; `GOAL.md` updated |
| Phase 5 exit gate: automation + AI Gateway tests green, limits demonstrated | Partial | Architect | Gate — see verdict below. Full suite 243/243 (25 files), client build + lint clean, live smoke 35/35; AI cap → 429 + `limited` row demonstrated. PARTIAL because live AI/carrier/WhatsApp E2E is BLOCKED (no provider, no carrier, no WhatsApp credentials) — mock-only, NOT a pass |

## Phase 6 — Beta

| Task | Status | Owner | Notes |
|---|---|---|---|
| 6.1 Security review: SECURITY.md checklist, dependency audit, secret scan, IDOR/injection checks | Done | Security Engineer | docs/SECURITY_REVIEW.md + tests/security-review.test.js 22/22. 3 High fixed + proven by tests (F1 logout/revoke didn't kill access token; F2 unsigned webhooks accepted in any env — now fail-closed in prod; F3 .env.example JWT placeholders passed length check — now rejected at startup). Open: O1 no professional pentest, O6 npm audit unverifiable in this VM (registry 403 policy_denied), O2/O3/O4/O5/O7 low/medium. One pre-existing auth test updated (stronger assertion, not weakened) |
| 6.2 Performance testing: 10k+ orders, dashboard timing, indexes, N+1 review | Done | Backend Engineer + QA Engineer | docs/PERFORMANCE.md + scripts/perf-10k.mjs. 10,500 orders measured: dashboard 2,908 → 883 ms after fixing 5× profit-report recompute; orders list 35 ms; profit report 575 ms; 14 Order / 6 Customer / 5 Expense indexes verified; N+1 none found. format:check fixed on the 14 pre-existing Phase 2–3 files |
| 6.3 E2E testing (Playwright): critical journeys on staging | Done (local staging) | QA Engineer | e2e/ Playwright 4/4 pass on local staging (real server + client build, throwaway mongod). Journey verified to the centime (delivered 49800, settled 49800, gross = net = 28800). Bugs fixed: all client forms broken (Input refs not forwarded), dashboard AI-panel workspace race, end-date-exclusive filters. Caveat: local staging, not hosted staging |
| 6.4 Data export + deletion workflows (PDPA Law 09-08) | Done | Backend Engineer | routes/services/validation pdpa + tests/pdpa.test.js 8/8 + docs/PDPA_DATA.md. Export (JSON + CSV, secrets never exported), workspace + account deletion with anonymised audit retained 90 days. API-only, no Settings UI yet; 90-day purge is a documented ops job, not automated |
| 6.5 Documentation completion: all docs current, API docs match real API, runbook | Done | Architect | API docs drift fixed (§1.6 idempotency-key, §1.7 rate limits, §2 revoke-all, §3 AI/consent codes, §12.3 stores webhook + §13 files/upload marked not implemented, §12.5 billing rewritten, §18 Phase 6 notes); DATABASE_SCHEMA §20 corrected + §24 PilotFeedback (old §24–§26 → §25–§27); SYSTEM_ARCHITECTURE billing/webhook rows; PRODUCT_REQUIREMENTS §12.5 marked done; README status rewritten; new docs/DEPLOYMENT_RUNBOOK.md; .env.example billing + AI comments fixed |
| 6.6 Billing/subscriptions: Subscription model, plan limits enforced in backend | Done | Backend Engineer | Subscription model + billingService (provisional plans, provider 'manual', no prices, no payment collected) + /api/v1/billing + Billing page (/billing, real data, Owner/Admin) + pilot-feedback API. Limits enforced in services for orders/seats/AI — proven by 17 new tests in tests/billing.test.js (over-limit order 403 incl. real free limit 100 blocking the 101st, invite 403, AI 429; downgrade keeps data). Bug found by full-suite run 1 (2026-12-10): seat-limit check ran before duplicate checks, so a duplicate invite returned 403 instead of 409 — FIXED (duplicate/self checks first, limit second); workspaces 17/17 after fix. Known gap: WhatsApp/store limit checks implemented + unit-tested but NOT wired into send/store-create paths (pre-launch) |
| 6.7 Pilot merchants: 2–3 real Moroccan COD merchants, feedback + fix cycle | Blocked (preparation done) | Product Designer + Full-Stack Engineer | Preparation done: docs/PILOT_ONBOARDING.md (checklist, merchant needs, staging steps, test script, feedback loop) + in-app feedback form on Billing page wired to POST /api/v1/pilot-feedback (stored per workspace, Owner/Admin triage) + staging-ready build note. BLOCKER: no merchants recruited — recruitment is Waha's decision, agents cannot invent merchants. No pilot has run, no feedback exists |
| 6.8 Launch readiness: go / no-go decision with the user | Done (report) — decision open | Architect | docs/LAUNCH_READINESS.md written: per-criterion evidence, open blockers, known limitations, GO/NO-GO section left blank for Waha. Product is NOT launched and no go/no-go was decided by any agent |
| Phase 6 exit gate: user go/no-go | Partial — all verifiable criteria green | Architect | Coordinator final gate run 2026-12-10: server 292/292 (29 files, sequential, exit 0), Playwright 4/4 re-run, server lint + format clean, client build + lint clean. PARTIAL because pilot merchants (0 recruited), hosted staging backend (does not exist — frontend staging went live 2026-12-10, see Staging deployment below), live AI/carrier/WhatsApp E2E, billing provider, and Waha's go/no-go are all still BLOCKED on Waha. Beta is not launched until user says so |

## Staging deployment — first deploy (2026-12-10)

| Task | Status | Owner | Notes |
|---|---|---|---|
| Frontend staging on Vercel | Done | Frontend Engineer + QA/docs worker | Vercel project `cod-commerce-os-staging` (prj_cJoC9Pm9T5MryeBWKD7nxNKob4p8), https://cod-commerce-os-staging.vercel.app/, deployment dpl_5pgKsNkj55eqPbaUWchxQ6dJfca9 READY, main @ 4f076859. Independently verified 2026-12-10 (Vercel connector + curl): homepage 200, `<title>COD Commerce OS</title>`, bundle `/assets/index-BKQr3wf-.js` 200, CSS 200; local build re-run succeeds in 9.43s with the same bundle hash. `VITE_API_URL` unset (bundle evidence: no backend hostname baked in, client falls back to relative `/api/v1`); API calls 404 until the backend exists. Outstanding: real browser render + console check not done yet |
| Backend staging on Railway Free | Blocked (Waha-only steps) | Waha | Railway Free chosen 2026-12-10 ($0/mo, $5/mo credit, no card — verified against https://docs.railway.com/pricing/free-plan; Fly.io rejected: $1 one-time/7 days without a card, $5/mo needs a card — https://docs.fly.io/about/free-plan; Vercel serverless rejected: commercial-use + long-lived-worker limits). `apps/server/railway.json` created locally (NIXPACKS, `node src/index.js`) + `docs/STAGING_DEPLOY_CHECKLIST.md` prepared — both local-only, not on GitHub (no `.git` in local tree, nothing pushed). BLOCKERS: (1) Waha must create/log in to Railway with GitHub `darifi23` and deploy from `darifi23/COD-Commerce-OS`, root `apps/server`; (2) Waha must create Atlas database `cod-commerce-os-staging` on Cluster0 + approve Network Access (likely `0.0.0.0/0`) and paste the real `MONGODB_URI` into Railway; (3) then the frontend must be redeployed with `VITE_API_URL` (Vite bakes it at build time). No Railway service exists, no Atlas staging DB exists, no env vars set, no secrets generated |
| Staging smoke (register → delivered → reconciliation → profit) | Blocked | QA Engineer | Cannot run until the backend is deployed and `VITE_API_URL` is set; runbook §7 order applies. Until then, smoke evidence is local-only (Playwright 4/4, server smoke suites) |

## Backlog / deferred (not in any phase yet)

| Item | Status | Owner | Notes |
|---|---|---|---|
| Visual workflow editor for automations | Not started | — | Explicitly out of MVP |
| Multi-warehouse inventory | Not started | — | Schema kept extensible (Phase 2) |
| Additional carriers / marketplaces | Not started | — | After first carrier proves the adapter pattern |
| Additional currencies beyond MAD | Not started | — | Schema ready (Phase 3); UI + rates later |
| Mobile app (APK) | Not started | — | Only if Phase 6 beta justifies it |
