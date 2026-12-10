# Staging audit — 401 incident, API + code audit, runbook §7 smoke (2026-12-10)

QA + DOCS worker report. Local only; nothing pushed. Staging: frontend
https://cod-commerce-os-staging.vercel.app/ (Vercel), backend
https://cod-commerce-os-server-production.up.railway.app/api/v1 (Railway,
Atlas DB `cod-commerce-os-staging`). All API checks below used the diag
test account `diag-test-20261210@example.com` (workspace "Diag WS",
id `6b1afd98114b2b318922694d`) via curl with a cookie jar + `x-workspace-id`.
Waha's account (`waha@gmail.com`, workspace "Darifi") was never touched.
Both test accounts were deleted at the end via the PDPA endpoint (see §6).

## 1. The 401 incident — root cause (proven, not inferred)

Waha registered (workspace "Darifi"), looked logged in, but Reconciliation
showed "Finance data could not be loaded — Authentication required".

- Login `Set-Cookie` (curl, 2026-12-10 19:33 UTC): `cco_token=…; Max-Age=900;
  Path=/; Expires=…; HttpOnly` — **no `Secure`, no `SameSite` attribute**
  (browser default = Lax). Same for `cco_refresh`.
- Code (`apps/server/src/middleware/auth.js`, pre-fix): `secure` and
  `sameSite: 'none'` only when `NODE_ENV === 'production'`, else Lax.
  Railway was evidently not running with `NODE_ENV=production`, so every
  cross-site fetch (Vercel origin → Railway origin) went out without the
  cookie.
- Control, same request: `GET /finance/reconciliation` **without** cookie →
  `401 {"code":"UNAUTHENTICATED","message":"Authentication required"}`;
  **with** cookie → `200` with real data. Re-confirmed in this audit.
- Second defect in the same incident: the shell looked logged in while
  every data call 401'd. `AuthContext` set `user` from the login response
  body; nothing in the app reacted to a 401 from a data call (each page
  just rendered its own error state, `retry: false`). A full reload would
  have bounced Waha to `/login` (`/auth/me` 401 → `user: null`), but
  inside one SPA session the logged-in shell persisted.

## 2. The fix (landed in the local tree during this audit by the parallel workers)

- **Server** (`apps/server/src/middleware/auth.js`): new `cookieSecure()` —
  Secure when `COOKIE_SECURE=true` **or** `NODE_ENV=production`;
  `SameSite=None` only ever together with `Secure=true` (browsers reject
  None without Secure). New test `apps/server/tests/cookie-policy.test.js`.
  Railway action still required: set `COOKIE_SECURE=true` (see runbook §5).
  NOTE: `apps/server/src/config/env.js` still allows only
  `NODE_ENV ∈ {development, test, production}` — **never set
  `NODE_ENV=staging` on Railway; the server fails fast on invalid env.**
- **Frontend** (`apps/client/vercel.json`, new): same-origin proxy —
  `{"rewrites":[{"source":"/api/:path*","destination":
  "https://cod-commerce-os-server-production.up.railway.app/api/:path*"}]}`.
  With it, the browser only ever talks to the Vercel origin, so the auth
  cookies are first-party and Lax would already work; the cookie hardening
  is belt-and-braces for any direct Railway call. Contract: `VITE_API_URL`
  must be the relative `/api/v1` in the Vercel dashboard (Vite bakes it at
  build time → redeploy after changing); an absolute URL bypasses the
  rewrite and reintroduces cross-site cookies.
- **Global 401 handling** (`apps/client/src/services/api.js` +
  `contexts/AuthContext.jsx`): after the single refresh attempt, a
  remaining 401 dispatches a window event; AuthContext clears user +
  workspaces and the route guard sends the user to `/login`. The same
  refresh-once-then-notify rule was added to `upload()` and `download()`,
  which previously had no 401 retry at all (CSV export/import would fail
  outright on an expired access token while JSON calls self-healed).
- **Not yet proven live:** the fix is in the local tree only at audit time.
  It still needs: push (Waha's approval) → Railway redeploy with
  `COOKIE_SECURE=true` → Vercel redeploy with `VITE_API_URL=/api/v1` →
  live-browser login + Reconciliation check. That browser check is the
  parent agent's job, not this audit's (no live browser here).

## 3. API audit (curl, diag account, 2026-12-10 ~19:33–19:35 UTC)

`GET /health` → 200 `{"status":"ok","version":"0.1.0","db":"connected"}`;
`GET /version` → 200 `{"apiVersion":"v1","version":"0.1.0"}`. Login 200.
Every list below returned real (initially empty) data unless noted.

| Endpoint (as the page calls it) | Status | Result |
|---|---|---|
| GET /auth/me | 200 | PASS — user + workspaces, currentWorkspaceId |
| GET /workspaces; GET /workspaces/:id | 200 | PASS |
| GET /workspaces/:id/members | 200 | PASS — 1 member (owner) |
| PATCH /workspaces/:id (same name) | 200 | PASS — update works |
| GET /stores (empty → after create: 1) | 200 | PASS |
| POST /stores | 201 | PASS — "Diag Store", id `6b1afead…6aa0`, default, manual |
| GET /dashboard/overview | 200 | PASS — zeros, hasData false; after delivered order: kpis incl. realisedProfit -12000, expectedProfit 24900, outstandingCod 24900 |
| GET /orders; GET /orders/duplicates | 200 | PASS |
| POST /orders | 201 | PASS — CMD-000001, totalMinor 24900, status new, paymentStatus cod_pending |
| POST /orders/:id/transition → confirmed | 200 | PASS |
| → ready_to_ship | 200 | PASS |
| → shipped | 200 | PASS |
| → delivered (no note) | 400 | EXPECTED FAIL — VALIDATION_ERROR "A note is required when moving an order to delivered" (OrderDetail UI knows this; see §4) |
| → delivered (with note) | 200 | PASS — status delivered, paymentStatus **collected**, deliveredCodMinor 24900, settledMinor 0 |
| GET /orders/:id; GET /orders/:id/events | 200 | PASS — 5 events, created→…→delivered |
| GET /orders/export?format=csv | 200 | PASS — real CSV row for CMD-000001 |
| GET /orders/import/template | 200 | PASS — real template CSV |
| GET /orders?status=delivered&sort=-createdAt | 200 | PASS — `-createdAt` sort accepted |
| GET /customers; POST /customers | 200 / 201 | PASS — "Diag Test" +212600000000, id `6b1afeb7…2abb` |
| GET /customers/:id | 200 | PASS |
| GET /products; GET /products/low-stock | 200 | PASS |
| POST /products | 201 | PASS — "Diag Test Product", variant DIAG-001, 24900/9000, stock 10, product status draft, variant active |
| GET /products/:id; GET /products/:id/performance | 200 | PASS — deliveredOrders 1, deliveredRevenueMinor 24900, grossProfitMinor 15900 |
| GET /products/:id/variants/:id/stock | 200 | PASS — stockQuantity 9 after the order reserved 1 |
| GET /finance/settings | 200 | PASS — packaging 500, outbound 2500, return 2500 |
| GET /finance/profit | 200 | PASS — deliveredOrders 1, revenue.delivered 24900, profit.grossProfit = netProfit = 12900 (24900−9000−500−2500 ✓) |
| GET /finance/profit/by-product|by-city|by-carrier | 200 | PASS — rows [] before, real rows after (by-product: 1 row) |
| GET /finance/ledger; GET /finance/expenses | 200 | PASS |
| GET /finance/reconciliation | 200 | PASS — expectedCodMinor 24900, deliveredCodMinor 24900, settledMinor 0, **outstandingMinor 24900** (see §5) |
| GET /finance/reconciliation/exceptions | 200 | PASS |
| GET /finance/carrier-payouts | 200 | PASS — [] (none recorded, as instructed) |
| GET /carriers | 200 | PASS — [] |
| GET /analytics/orders|revenue|delivery-performance|customers | 200 | PASS — real 30-day series (zeros, then 1 delivered) |
| GET /analytics/cohorts|cities|products|carriers | 200 | PASS |
| GET /integrations | 200 | PASS — [] |
| GET /integrations/whatsapp/health | 200 | PASS — status not_connected |
| GET /integrations/carrier%3Asendit/health | 200 | PASS — status not_connected (note: the unencoded `/integrations/sendit/health` 404s "Unknown integration provider: sendit" — provider keys are `carrier:sendit`; the client encodes correctly, so this is a test-URL error, not a bug) |
| GET /integrations/carrier%3Amock/health | 200 | PASS — not_connected |
| GET /carriers/sendit/webhook-url | 404 | EXPECTED — "No Sendit webhook token — connect Sendit first"; the page only queries it when connected |
| GET /carriers/sendit/districts | 200 | PASS — districts [] (mock adapter, none synced) |
| GET /carriers/sendit/rates?city=Casablanca | 422 | EXPECTED — SENDIT_DISTRICT_REQUIRED "No Sendit district found for city 'Casablanca' — sync districts first" (mock, no districts synced) |
| POST /carriers/sendit/test-parcel {} | 400 | EXPECTED — VALIDATION_ERROR phone required; route live, no parcel created |
| GET /shipments | 200 | PASS — [] (no parcel created) |
| GET /jobs | 200 | PASS — driver in_process |
| GET /automation/rules|runs|tasks | 200 | PASS |
| GET /returns | 200 | PASS — [] (no return created) |
| GET /billing/subscription|plans|usage|invoices | 200 | PASS — free plan, provider manual, limits 100 orders/mo, 3 seats, 1 store |
| GET /ai/settings; GET /ai/usage | 200 | PASS — provider deterministic, 0 calls |
| GET /imports; GET /pilot-feedback | 200 | PASS |
| GET /finance/reconciliation **no cookie** | 401 | PASS (control) — UNAUTHENTICATED "Authentication required" |
| GET /finance/reconciliation **no x-workspace-id** | 400 | PASS — WORKSPACE_REQUIRED |
| GET /finance/reconciliation **foreign workspace id** | 403 | PASS — "You are not a member of this workspace" |

Totals: 49 GETs in the sweep — 47 × 200, 2 × 404 (both explained above, neither
a defect). All creates/transitions as specified: 1 store, 1 product,
1 customer, 1 order (CMD-000001, delivered). No WhatsApp sent, no carrier
parcel created, no payout recorded.

## 4. Code audit — pages in `apps/client/src/pages/` + services

Reconciliation 401 strings — CONFIRMED exact: error title comes from
`i18n/en.js` `finance.loadErrorTitle` = "Finance data could not be loaded";
description is `apiErrorMessage(error)` = the server's
"Authentication required" (`requireAuth` throws
`ApiError.unauthorized('Authentication required', 'UNAUTHENTICATED')`).
No auto-retry (`retry: false` on every Reconciliation query, as on every
page); only a manual Retry button (`reconQuery.refetch()`). No redirect or
session clear on 401 in the pre-fix code — fixed by the parallel frontend
worker during this audit (see §2). `queryClient` default retries twice
except on 401, but every page overrides with `retry: false`.

Register locale — NOT A BUG (confirmed from code + live): `Register.jsx`
defaults the language select to the UI locale, submits it as `locale`
(the API field; sending `language` would be silently stripped by the
backend Zod schema), and the server stores it. Live proof: the
`locale-check-20261210@example.com` account returns `locale: "en"`.

### Defects found (code-established, not guessed)

| # | Page / file | Defect | Severity |
|---|---|---|---|
| D1 | Orders (`pages/Orders.jsx`) | **No manual order-creation UI at all.** No page or component calls `orderService.create` (verified by repo-wide grep). Orders can only enter via CSV import or direct API. For a COD ops tool whose core object is the order, a merchant cannot create an order from the UI. | High (product gap) |
| D2 | Integrations (`services/integrations.js`) | **No WhatsApp send call in the client.** `POST /integrations/whatsapp/send` exists server-side, but the client service exposes only templates + message log; no page sends a message. WhatsApp sending is reachable only via automation rules or direct API. | Medium |
| D3 | Shipping (`pages/Shipping.jsx`, header comment "OPEN GAP") | **No Sendit district picker, no test-parcel button.** Backend routes exist (`GET /carriers/sendit/districts`, `GET /carriers/sendit/rates`, `POST /carriers/sendit/test-parcel`) but the page never calls them; `POST /shipments` accepts `districtId/districtName` but the form never sends one. Sendit parcels can only get a district via API (and rates 422 without one — proven live, §3). Known gap, already documented in code. | Medium |
| D4 | `services/api.js` (pre-fix) | **No global 401 handling; `upload()`/`download()` had no 401→refresh retry.** Shell stayed "logged in" while data calls 401'd; CSV export/import failed outright on an expired access token. **Fixed by the frontend worker during this audit** (§2) — re-verify on the redeployed staging build. | High — fixed in tree, unproven live |
| D5 | `middleware/auth.js` (pre-fix) | **Cookie policy keyed only on `NODE_ENV=production`.** Root cause of the incident (§1). **Fixed in tree** (`COOKIE_SECURE=true` also yields Secure + SameSite=None) + `cookie-policy.test.js`. Railway must set `COOKIE_SECURE=true`. | High — fixed in tree, unproven live |
| D6 | Finance / Reconciliation / Products (`services/finance.js` `defaultFinanceRange`, `pages/Products.jsx`, `pages/Reconciliation.jsx`, `pages/Finance.jsx`) | **Date defaults use UTC (`new Date().toISOString().slice(0,10)`)** while the workspace timezone is Africa/Casablanca (UTC+1) and the server interprets ranges in workspace time. Near local midnight the default range can be off by one day. Display formatting already uses the workspace timezone (`formatDate` defaults to Africa/Casablanca) — only the defaults are UTC. | Low |
| D7 | Automation (`pages/Automation.jsx:338`) | Action rows get ids from `Date.now()`; two actions added in the same millisecond would collide (React key + state identity). Trivial. | Low |
| D8 | Integrations Sendit connect (`services/integrations.js` PROVIDER_CATALOG) | `pickupCity`/`pickupDistrict` are free-text inputs — no dropdown can be populated honestly (no Sendit locations endpoint for the client yet). Documented in code; mistyped pickup district would fail at the provider. | Low (known) |
| D9 | Audit trail (`apps/server/src/services/integrationsService.js:381`, `apps/server/src/services/senditService.js:355` vs `apps/server/src/models/AuditLog.js` `AUDIT_ACTIONS`) | **Sendit audit actions are missing from the enum, so their audit rows are silently lost.** The code writes `sendit.districts_sync_started` and `sendit.test_parcel_created`, but the enum has only the generic `integration.sync_started` (etc.) — the re-run log shows `Failed to write audit log … is not a valid enum value` for both. Operations succeed; the audit row just never lands. Same bug class as the Phase 2 bulk/export audit bug and the Phase 6 `billing.plan_changed` enum bug, both previously fixed by adding the missing action. Found in the clean re-run's logs, not by a failing test (the audit write failure is swallowed). | Medium (audit gap) |

### Checked and NOT defects

- Dashboard reads `kpis` (`realisedProfit`, `expectedProfit`, `outstandingCod`,
  `overdueCod`) exactly as the API returns; member count uses `meta.total`
  (`listMembers` returns the raw envelope); store count uses `meta.total`.
- `orderService.transition` to `delivered` requires a note server-side;
  `OrderDetail.jsx:108` documents it and the transition form collects it.
- Payout row renders `formatMoney(payout.totalAmount)` — correct: the
  serializer sets `totalAmount = amountMinor` (centimes).
- Reconciliation carrier filter never sends the `/carriers` `id` for
  name-only carriers (`name:<name>`); it sends `carrierName` instead.
  Payout creation sends a real `carrierId` only when one exists.
- Settings sends only `name/timezone/locale` (currency is read-only;
  `language` is mapped to `locale`); workspace PATCH verified live (200).
- `sort=-createdAt` is accepted by the orders list (verified live).
- Tenant isolation: no header → 400 `WORKSPACE_REQUIRED`; foreign
  workspace → 403 (verified live).
- No dead buttons / empty handlers / TODOs found in pages or services
  (grep for `onClick={() => {}}`, TODO, FIXME: none).
- Store `source` → `type` mapping (`toStoreType`: `web`→`website`,
  `phone`→`other`) is correct; the Dashboard/Onboarding `SOURCES` list
  including `phone` is a UI label, not an API value.
- Finance profit shape matches the page: `report.profit.grossProfit /
  netProfit`, `revenue.*`, `costs.*`; arithmetic verified to the centime
  (§3, §5).

## 5. Runbook §7 smoke (curl + code; live-browser steps marked)

Runbook §7 order: register → login → workspace → store → product → order →
delivered → reconciliation shows delivered COD outstanding (never settled
without a payout) → profit report returns delivered-basis figures.

| Step | Result | Evidence |
|---|---|---|
| GET /health, GET /version | PASS | 200, db connected, apiVersion v1 |
| Register | PASS (pre-existing accounts) | diag account created 2026-12-10 19:29 UTC during diagnosis; locale-check account proves `locale:"en"` round-trips. No new registration was made in this audit (would create a third throwaway). |
| Login | PASS | 200, user + workspace "Diag WS"; Set-Cookie observed (Lax, no Secure — the incident) |
| Workspace | PASS | GET /workspaces/:id 200; PATCH 200 |
| Store | PASS | POST /stores 201 — "Diag Store", default, manual |
| Product | PASS | POST /products 201 — variant DIAG-001, 24900/9000, stock 10 → 9 after order |
| Order | PASS | POST /orders 201 — CMD-000001, 24900, new/cod_pending |
| Delivered | PASS | confirmed → ready_to_ship → shipped → delivered (note required; with note 200). paymentStatus collected, deliveredCodMinor 24900 |
| Reconciliation shows delivered COD outstanding, never settled | PASS | expectedCodMinor 24900, deliveredCodMinor 24900, **settledMinor 0, outstandingMinor 24900** — no payout recorded |
| Profit (delivered basis) | PASS | deliveredOrders 1, revenue.delivered 24900, settled 0, gross = net = 12900 |
| Dashboard | PASS | hasData true, totalOrders 1, deliveredOrders 1, outstandingCod 24900 |
| Billing (§7.6) | PASS | GET /billing/subscription 200 — free plan, provider manual, paymentConfigured false |
| Jobs (§7.5, in_process) | PASS | GET /jobs 200, driver in_process, [] |
| Frontend sign-in page loads; dashboard loads with real figures | NEEDS BROWSER | Not claimed — parent agent to verify in a live browser after redeploy |
| Full user journey in the browser (login → pages render) | NEEDS BROWSER | Same — curl proves the API, not the render |

## 6. Verification counts (Task D)

- Server test suite: first full run 2026-12-10 (started 19:36:31, while the
  parallel workers were still editing files and a client build ran
  concurrently): **330 passed, 7 failed, 8 skipped (345 total), 28/31
  files passed, duration 833.44s.** The visible failure mode was
  `MongoNetworkError: connect ECONNREFUSED 127.0.0.1:43339` in
  `tests/helpers.js clearDb` (an in-memory mongod instance refusing
  connections) — infrastructure, not an assertion — and the run's output
  was piped through `tail`, so the 3 failed files were not captured.
  **Clean re-run (started 19:51:20, no other load, output to file):
  31/31 files, 345/345 tests passed, exit 0, 535.37s** — the first run's
  failures were flakes. The new `cookie-policy.test.js` passes standalone
  too: **7/7** (including the end-to-end login Set-Cookie assertions for
  both `COOKIE_SECURE=true` and the Lax default). One real finding from
  the re-run's logs (tests green, audit silently lost — see D9 in §4):
  `sendit.districts_sync_started` and `sendit.test_parcel_created` are
  not in the AuditLog action enum.
- Client build: PASS — `npm --prefix apps/client run build`, 29.21s, exit 0.
  The bundle contains no Railway host and no `VITE_API_URL` literal; the
  `/api/v1` fallback is present, so the Vercel rewrite applies.
- Client lint: PASS — `npm --prefix apps/client run lint`, exit 0.
- Server lint: PASS — `npm --prefix apps/server run lint`, exit 0.
- i18n parity (checked directly, no parity script exists in the repo):
  **1,168 keys in each of en/fr/ar, 0 missing, 0 extra.**

## 7. Cleanup (done 2026-12-10 ~19:51 UTC)

- `diag-test-20261210@example.com` — **deleted**, `deleted:true`,
  userId `6b1afd98114b2b318922694a`, workspace "Diag WS"
  (`6b1afd98114b2b318922694d`) deleted with it. Login afterwards → 401
  "Invalid email or password", confirming the account is gone.
- `locale-check-20261210@example.com` — **deleted**, `deleted:true`,
  userId `6b1afe2c114b2b3189226966`, workspace "Locale WS"
  (`6b1afe2c114b2b3189226969`) deleted with it. Login afterwards → 401.
- Waha's account was never touched. The diag store/product/customer/order
  (CMD-000001) were deleted together with the "Diag WS" workspace.

## 8. Left unverified (and why)

- The 401 fix end-to-end on the live deployment (push + Railway
  `COOKIE_SECURE=true` + Vercel redeploy with `VITE_API_URL=/api/v1` +
  browser login) — needs the push (Waha's approval) and a live browser;
  this worker has neither.
- Exact Railway env values (`NODE_ENV`, `COOKIE_SECURE`, `CLIENT_URL`) as
  currently set in the Railway dashboard — no dashboard access from here;
  the backend worker / coordinator to confirm.
- Whether the deployed Vercel bundle already contains the proxy-era code
  — the redeploy happens after the push; the local build (29.21s) is the
  only build verified here.
- WhatsApp send, carrier parcel creation, payout recording, return
  creation — deliberately not exercised (outside the allowed creates).
- Playwright E2E was not re-run (local staging E2E is the Phase 6 gate's
  job; this audit used curl + code).
