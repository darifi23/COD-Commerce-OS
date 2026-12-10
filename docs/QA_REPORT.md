# QA Report — COD Commerce OS UX Audit (Stages B + E + F)

**Date:** 2026-12-10 (runs 22:10–22:45 UTC)
**Scope:** Current tree, *before* redesign fixes land. Local real-browser testing
(Playwright + Chromium) against the production client build + real API server
on a throwaway local mongod, plus curl verification of staging.
**No push, no payment card, Waha's account never touched.**
**Spec:** `e2e/tests/qa-audit.spec.mjs` (new) · `e2e/tests/qa-staging.spec.mjs` (new)
**Raw findings:** `e2e/qa-findings.json` · **Screenshots:** `docs/qa-screenshots/` (38 files)

## Verdict

The app is in good shape: every route renders, every primary flow works, refresh/
routing is clean, and the 401 incident fix holds. **Two real defects** were found
live, both small and fixable without redesign:

1. **Q1 — Escape never closes any modal** (all 8 modals tested). The `Modal`
   component's own header comment says "Escape / backdrop click closes it", but
   there is no keydown handler in `apps/client/src/components/ui/Modal.jsx`.
   X button and backdrop click work.
2. **Q2 — Finance page overflows horizontally at 320–430 px** (up to 168 px).
   The "Profit by product" card (426 px) inside the `lg:grid-cols-2` grid forces
   the page wider than the viewport on phones.

Plus one by-design wart worth a decision: **Q3 — every Dashboard and OrderDetail
visit fires AI calls that always 429 on the free plan** (plan limit is 0), so
free-plan users see failed requests + console errors on every visit.

## Test counts

| Suite | Result |
|---|---|
| Existing Playwright suite (as-is: `auth` 2, `isolation` 1, `journey` 1) | **4/4 passed** (1.1 min). Note: one `POST /api/v1/ai/order-risk → 429` in the server log during the journey — see Q3. |
| New QA spec `qa-audit.spec.mjs` (4 tests) | **4/4 passed as tests** — these tests *record* findings instead of asserting, so defects show up as recorded FAILs below, not as test failures. Final runs: routes/render ✓, refresh/routing ✓, responsive ✓ (4 recorded fails), keyboard/a11y ✓ (2 recorded fails), main interactions ✓ (8 recorded Escape fails, one root cause). |
| Staging Playwright spec | **Blocked — could not run.** Chromium in this sandbox cannot reach *any* external site (`net::ERR_TUNNEL_CONNECTION_FAILED`, even via the egress proxy; `example.com` fails the same way). Staging was therefore verified with curl instead (see § Staging). The live-browser staging check still needs the parent agent's browser. |
| Server tests | Not re-run by this worker (prior audit: 345/345 pass). |

Deduplicated checks (latest run wins where a check was re-run after a harness fix):
- Route renders: **15/15 pass** (14 routes + `/orders/:id`).
- Refresh / routing records: **21/21 pass** (15 refreshes, back/forward, 4 logged-out
  redirects, unknown route).
- Interaction checks: **21 unique — 13 pass, 8 fail** (all 8 are Q1 Escape, one
  root cause). Stale harness failures from early runs (wrong button labels,
  duplicate-phone 409, Finance tab) were fixed in the spec and superseded;
  see § Harness notes.
- Responsive checks: **65 total — 61 pass, 4 fail** (all 4 are Q2 Finance).
- Accessibility spot-checks: **1/3 pass** (touch targets pass; keyboard Tab and
  modal Escape fail — Q1 + Q4).
- Console errors: **54 recorded, 0 page errors (JS exceptions)**. All 54 are
  explained: 43 × `429` (AI, Q3) and 11 × `401` (`/auth/me` from the logged-out
  checks — expected).
- Failed network requests: **84 recorded across runs** (incl. duplicates from
  re-runs): 43 × 429 AI, 11 × 401 expected, ~30 × `net::ERR_ABORTED` lazy-chunk
  cancels during rapid navigation — harness artifact, pages still rendered (Q6).

## Area / status / evidence

| Area | Status | Evidence |
|---|---|---|
| Navigation (all 14 routes + OrderDetail) | **Pass** | Every route renders `main` + >200 chars body, correct active nav. Screenshots `route-*-1280.png`. |
| Buttons (primary, per page) | **Pass** | All primary buttons clicked or verified present: Import/Export, New product/customer, Record payout, New rule, Request return, Create shipment, Invite member, Connect, Save. No dead buttons found. |
| Dropdowns (workspace, language, user menu) | **Pass** | All three open, list correct content, close on outside click. Language switch EN→FR→EN verified live (nav shows "Tableau de bord"). |
| Modals | **Fail (Q1)** | All 8 open correctly; **none closes on Escape**. Close via X / backdrop works. |
| Responsive | **Fail (Q2)** | 61/65 pass. Only Finance fails, at 320/375/390/430 px. |
| Refresh + routing | **Pass** | Refresh on all 15 routes keeps route + renders; back/forward works; logged-out users redirect to `/login` on all routes incl. deep links; unknown route → `/dashboard`. |
| Forms | **Pass** | Real submits verified: create customer (row appears), add expense 12.50 MAD (appears in list), Settings save (saved toast). Customer create first failed with a **409 duplicate phone** — that was my test data reusing the imported order's phone `0612345678`; with a unique phone it passed. Duplicate-phone validation works. |
| Console | **Pass with notes (Q3)** | 0 JS exceptions. 43 × 429 AI calls (by design, free plan), 11 × 401 expected logged-out. |
| Accessibility | **Fail (Q1, Q4)** | Touch targets ≥24 px at 390 px pass. No skip link; workspace switcher not reached within 15 Tabs (sidebar links come first in DOM order). Modal Escape fails (Q1). Focus visibility confirmed on the focused element. |
| Visual consistency | **Pass** | No clipped text or overlapping elements observed in screenshots at any viewport except Q2. Header/sidebar consistent across pages. |

## Findings

### Q1 — Escape does not close any modal (Medium)
- **Repro:** Log in → open any modal (Import CSV, Record carrier payout, New
  product, New rule, Request return, Create shipment, Invite member, Connect)
  → press `Escape` → dialog stays open (`getByRole('dialog')` count stays 1).
- **Root cause (code):** `apps/client/src/components/ui/Modal.jsx` has no
  `keydown`/`useEffect` Escape handler, although its header comment says
  "Escape / backdrop click closes it". Only the X button (`Close dialog`) and
  backdrop click call `onClose`.
- **Impact:** Keyboard users cannot dismiss dialogs; WCAG 2.2 Esc-to-close
  expectation unmet. Affects every modal in the app (single shared component).
- **Evidence:** 8/8 modal checks recorded FAIL with the same signature;
  `docs/qa-screenshots/integrations-connect-modal-1280.png`.

### Q2 — Finance page horizontal overflow at 320–430 px (Medium)
- **Repro:** `/finance` (Profit tab) at 390 px viewport → `document.scrollWidth`
  488 px vs `innerWidth` 390 px (**98 px overflow**). 320 px: 168 px; 375 px:
  113 px; 430 px: 58 px. 768 px and up: 0 px.
- **Root cause (measured):** A focused probe found the widest uncontained
  element is the **"Profit by product" card — 426 px wide** — inside
  `DIV.grid gap-4 lg:grid-cols-2`. Grid items default to `min-width: auto`,
  so the card's min-content (its inner table: Product / Delivered orders /
  Revenue / Net profit) forces the track wider than the ~358 px available.
  The per-order profit table below it is 578 px wide but is contained by
  nested `overflow-x-auto` scrollers. Filters, tabs and KPI cards are fine
  at 390 px (see `resp-finance-390.png` — top of page looks clean; the
  overflow is below the fold in the profit-breakdown cards).
- **Evidence:** `resp-finance-320/375/390/430.png`; probe output in run logs.

### Q3 — AI calls always 429 on the free plan, on every Dashboard + OrderDetail visit (Low — needs a product decision)
- **Repro:** Load `/dashboard` → `POST /ai/summary → 429 AI_LIMIT_EXCEEDED`;
  open any order → `POST /ai/order-risk → 429`. 43 such failures recorded
  across the runs (28 summary, 15 order-risk), each logging a browser console
  error ("Failed to load resource: 429").
- **Root cause (code, by design):** `apps/server/src/services/ai/gateway.js` —
  "on the free plan [the monthly AI call limit] is 0, so AI is off until the
  workspace upgrades". The client fires the calls unconditionally:
  `OrderAiPanel.jsx` auto-queries on mount; the Dashboard fires `ai/summary`
  on load. `OrderAiPanel` renders the gateway error message in the panel.
- **Impact:** Free-plan users (i.e. every new workspace) get failed requests
  and console errors on two of the most-visited pages, and an error state in
  the OrderDetail AI panel. Not a crash, but noisy and looks broken.
- **Suggestion (no new feature):** Gate the calls on plan/settings or on the
  `ai/settings` response, or swallow the plan-limit error silently in the
  panel instead of rendering it as an error.

### Q4 — No skip link; header controls are ~17 Tabs away (Low)
- **Repro:** On `/dashboard` at desktop width, pressing Tab 15 times from the
  top does not reach the workspace switcher — the 14 sidebar nav links come
  first in DOM order. No "skip to content" link exists anywhere in the app
  (code grep for `skip` in `App.jsx`/layout/modal: none).
- **Impact:** Keyboard users must tab through the whole sidebar on every page
  load before reaching the header. Minor; a skip link is the standard fix.

### Q5 — Duplicate accessible names on empty states (Info)
- The Orders page renders **two "Import CSV" buttons** while the list is empty
  (header action + empty-state action). Same pattern on Finance (two
  "Add expense" buttons: header + empty-state). Harmless for users, but it
  breaks strict-locator test helpers (the shared `importOrdersViaUI` helper
  is a race because of it — it passed in the existing suite only by timing
  luck) and is confusing for screen-reader users. Consider distinct
  `aria-label`s.

### Q6 — `net::ERR_ABORTED` lazy-chunk cancels during fast navigation (Info, not a defect)
- ~30 recorded `requestfailed` entries for JS chunks (`products-*.js`,
  `Modal-*.js`, `AnalyticsAiPanel-*.js`, `Dashboard-*.js`, …) with
  `net::ERR_ABORTED`. These are requests cancelled when the test navigated
  away / reloaded mid-load; every affected page still rendered. No user
  impact observed.

## Per-route refresh results

All pass. Refresh on each route keeps the URL and renders real content
(body 447–2,789 chars, no "Authentication required" while logged in):

| Route | Refresh | | Route | Refresh |
|---|---|---|---|---|
| /dashboard | Pass (1,698) | | /shipping | Pass (731) |
| /orders | Pass (1,098) | | /automation | Pass (761) |
| /products | Pass (474) | | /returns | Pass (537) |
| /customers | Pass (520) | | /team | Pass (451) |
| /finance | Pass (1,326) | | /billing | Pass (1,816) |
| /reconciliation | Pass (1,266) | | /settings | Pass (744) |
| /analytics | Pass (2,789) | | /orders/:id | Pass (1,359) |
| /integrations | Pass (1,916) | | | |

Back/forward: pass. Logged-out `/dashboard`, `/orders`, `/finance`,
`/orders/:id` → all redirect to `/login`: pass. Unknown route
`/does-not-exist-qa` → `/dashboard`: pass.

## Per-viewport responsive results

Pages checked at each width: Dashboard, Orders, OrderDetail, Finance,
Reconciliation, Products, Settings (+ Login/Register at 390 px only).
Overflow = `document.documentElement.scrollWidth − innerWidth`.

| Viewport | Dashboard | Orders | OrderDetail | Finance | Reconciliation | Products | Settings |
|---|---|---|---|---|---|---|---|
| 320 | 0 | 0 | 0 | **168** | 0 | 0 | 0 |
| 375 | 0 | 0 | 0 | **113** | 0 | 0 | 0 |
| 390 | 0 | 0 | 0 | **98** | 0 | 0 | 0 |
| 430 | 0 | 0 | 0 | **58** | 0 | 0 | 0 |
| 768 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 1024 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 1280 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 1440 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 1920 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |

Login / Register at 390 px: 0 px overflow, pass.
Note: the probe flags table internals as "clipped" on Orders/OrderDetail/
Products at phone widths — those tables sit inside `overflow-x-auto`
wrappers and scroll internally by design; page-level overflow is 0 there,
so they are not failures.

## Console + network findings

- **0 page errors (JS exceptions)** across all journeys.
- **43 × 429** — `POST /ai/summary` (28) and `POST /ai/order-risk` (15),
  free-plan AI limit 0 (Q3). Expected by server design, noisy in the client.
- **11 × 401** — `GET /auth/me`, all from the logged-out redirect checks
  (expected).
- **~30 × `net::ERR_ABORTED`** — lazy-chunk cancels during rapid
  navigation/reload (Q6, harness artifact).
- No other failed requests. No failed asset loads, no 500s.

## Staging verification (curl — browser blocked, see below)

Staging frontend `https://cod-commerce-os-staging.vercel.app/`, backend
Railway `/health` → `{"status":"ok","version":"0.1.0","db":"connected"}`.

| Check | Result |
|---|---|
| Register throwaway account via API | 201 (user `6b1b27b03766cf858ce72848`, workspace "QA Probe WS") |
| Login | 200 |
| Login `Set-Cookie` attributes | **Both cookies carry `Secure`, `SameSite=None`, `HttpOnly`, `Path=/`** (access `Max-Age=900`, refresh `Max-Age=604800`) — the 401 root cause is fixed live |
| `GET /auth/me`, `/dashboard/overview`, `/orders`, `/finance/reconciliation`, `/finance/profit`, `/products`, `/billing/subscription` (cookie + workspace header) | All **200** with real data — no "Authentication required" while logged in |
| Frontend routes `/login`, `/dashboard`, `/orders`, `/reconciliation` | All **200** (SPA fallback works) |
| PDPA delete of the throwaway account | `deleted:true`, workspace deleted with it |
| Login afterwards | **401** "Invalid email or password" — account is gone |

**Staging browser check NOT done:** Playwright/Chromium in this sandbox cannot
reach any external site (`net::ERR_TUNNEL_CONNECTION_FAILED`, even with the
egress proxy configured; `https://example.com` fails identically). This is a
sandbox limitation, not a staging defect — curl reaches staging fine. The
live-browser staging pass (login → every page renders real data in a real
browser) still needs the parent agent's browser. The API-level evidence above
is strong, but it is not a render check.

## Prior-audit defects — status

| # | Defect (from `docs/STAGING_401_AUDIT.md`) | Status now |
|---|---|---|
| D1 | No manual order-creation UI | **Still open** — confirmed live: Orders page offers only Import CSV / Export; no "New order" button. (Recommendation only; do not build per task.) |
| D2 | No WhatsApp-send UI | **Still open** (carried from prior audit; not re-verified in browser) |
| D3 | No Sendit district picker / test-parcel UI | **Still open** (carried from prior audit; not re-verified in browser) |
| D4 | No global 401 handling | **Fixed and verified live (local + staging API):** logged-out users are redirected to `/login`; no "Authentication required" while logged in |
| D5 | Cookie policy keyed only on `NODE_ENV=production` | **Fixed and verified live on staging:** `Secure` + `SameSite=None` on both cookies |
| D6–D8 | UTC date defaults; `Date.now()` action ids; free-text Sendit pickup fields | Untouched (lows, carried) |
| D9 | Sendit audit-enum bug | Fixed in tree per prior audit (not re-verified here) |

## Interaction failures — repro steps

1. **Q1 Escape (all modals):** log in → Orders → "Import CSV" → press
   `Escape` → modal stays open. Same for payout/product/rule/return/shipment/
   invite/connect modals. Workaround: X button or backdrop click.
2. **Q2 Finance overflow:** set viewport 390×844 → `/finance` → page scrolls
   horizontally ~98 px; the "Profit by product" card is 426 px wide.
3. **Q3 AI 429s:** fresh free-plan workspace → open `/dashboard` → browser
   console shows `POST /ai/summary 429`; open any order → `POST
   /ai/order-risk 429` and the AI panel shows the gateway error.

## Harness notes (for the next QA run)

- The shared helper `importOrdersViaUI` is flaky by construction (Q5 — two
  "Import CSV" buttons); the QA spec clicks `.first()` instead.
- One early run's test timeout restarted the Playwright worker and the
  `afterAll` findings write overwrote the first run's data; the spec now
  merges with any existing `qa-findings.json`. Counts in this report are
  deduplicated (latest run wins); the raw JSON still contains the duplicate
  rows from re-runs.
- Finance "Add expense" lives on the **Expenses tab**, not the default Profit
  tab; Settings "Save changes" is **disabled until the form is dirty** —
  both are by design, the spec now handles them.
- One staging curl run hit a transient approval timeout (login returned
  `000`); a bounded retry seconds later returned 200. Transient, not a
  staging defect.
- Local QA accounts (`qa-main-*`, `qa-route-*`, `qa-resp-*`, `qa-a11y-*`)
  existed only in the throwaway local mongod, which global teardown stops
  and wipes. The one staging account (`qa-probe-xyz@example.ma`, workspace
  "QA Probe WS") was deleted via PDPA with `deleted:true` and login-afterwards
  401 confirmed. Waha's account (`waha@gmail.com`, workspace "Darifi") was
  never touched; no real data was created or modified anywhere.

## Screenshots

All under `docs/qa-screenshots/`:
`route-{dashboard,orders,orderdetail,products,customers,finance,reconciliation,analytics,integrations,shipping,automation,returns,team,billing,settings}-1280.png`,
`resp-{dashboard,orders,orderdetail,finance,reconciliation,products,settings}-{320,375,390,430,768,1024,1280,1440,1920}.png` (subset saved per width;
all widths measured, screenshots kept for 390/1280 + every failing width),
`resp-login-390.png`, `resp-register-390.png`, `a11y-dashboard-390.png`,
`integrations-connect-modal-1280.png`, `orders-export.csv`,
`orders-import-template.csv`.

## Not tested

- Live-browser rendering on staging (sandbox proxy blocks Chromium — needs the
  parent agent's browser).
- Submitting a carrier payout with real money movement, creating a return /
  shipment / automation rule end-to-end, WhatsApp send, Sendit parcel
  creation (deliberately not exercised; mock-only / money-adjacent).
- Pagination with many rows (only 1 order existed per workspace), bulk
  order actions, invite acceptance flow, password reset flow.
