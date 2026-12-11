# Final Visual QA Report — audit-fix gate (2026-12-11)

Real-browser verification of the combined DIAG-fix tree, local only: production client build (`vite preview` :5173) + real API (:5000) + throwaway mongod, throwaway test accounts/data only (deleted with the staging DB at teardown; Waha's real account untouched). Harness: `e2e/tests/final-visual-qa.spec.mjs` (this gate) on top of the existing suite. Findings JSON: `e2e/qa-final-findings.json`.

## Suite results

| Suite | Result |
|---|---|
| Server (vitest, mongodb-memory-server) | **346/346 tests, 31/31 files** |
| Client build + lint | **Pass / 0 lint errors** |
| i18n parity en/fr/ar | **1,202 keys each, 0 missing** |
| Playwright: auth, journey, isolation, qa-audit, modal-regression, shared-components, diag-pages-fixes | **13/13 passed** (4.9 min) |
| Playwright: final-visual-qa (this gate) | **Passed** (2.1 min) after one fix — see below |

## Routes × viewports matrix

19 routes — Dashboard, Orders, Order Detail (delivered order), Customers, Products, Finance, Reconciliation, Analytics, Automation, Returns, Shipping, Integrations, Team, Settings, Billing, Login, Register, Forgot Password, 404 — each measured at 320 / 375 / 390 / 430 / 768 / 1024 / 1280 / 1440 / 1920, plus Finance-dark and Dashboard-RTL states: **189 horizontal-overflow measurements**.

- First run: 187 × 0px; **Finance @320 = 1px** (light and dark). Culprit isolated by element scan: the new shared `FilterBar` "Ad allocation" label+select row (right edge 321.1px in a 320px viewport) could not shrink below content width.
- Fix (shared component, `FilterBar.jsx`): label `min-w-0 max-w-full`; select/input `min-w-0`. Client rebuilt, lint clean.
- Re-run: **189/189 at 0px**; probe confirms Finance `scrollWidth == clientWidth == 320`. Analytics @390 is 0px (DIAG-06, was 39px); Billing @390 0px.

Per-route document titles verified for all 15 authed routes ("Dashboard — COD Commerce OS", …); auth pages and 404 use the base title; 404 renders the designed page (`diag-fix-404-1280.png`).

## Modal checks

DIAG-01/02/08, Products "New product" and Customers "New customer" at 390 / 1280 / 1920 (all six combinations):

- Dialog portalled to `document.body`; backdrop covers the full viewport including the sidebar (top/left 0, width/height == viewport).
- Title, Close (X) and first field all inside the viewport on open.
- Focus lands on the first field (`#product-name` / `#customer-name`), not the X.
- Escape closes. `modal-regression` spec additionally asserts the header stays visible after scrolling the modal body to the bottom (DIAG-02 sticky header) and the submit button is reachable.

Every other modal opened and closed at 1280 with a visible title: Orders Import CSV, Team Invite member, Automation New rule, Returns Request return, Shipping New shipment, Reconciliation Record carrier payout.

## Interaction checks

- **URL sync (DIAG-05):** Automation `?trigger=order_created` and Integrations `?jobsStatus=completed` survive refresh; back/forward navigation restores state.
- **Dark mode (UX-01, DIAG-44):** toggled via the user menu (Light/Dark/System labelled radios); `dark` class applied; Dashboard + Finance screenshots captured; Finance-dark overflow 0 at 9 widths.
- **RTL / Arabic:** language switched to Arabic with the throwaway account: `dir=rtl`, `lang=ar`, sidebar mirrored, Arabic labels throughout, money locale-correct ("د.م. 498,00", negative "د.م. 210,00-"). Dashboard overflow 0 at 9 widths; Orders @390 overflow 0. Screenshots: `diag-fix-rtl-dashboard-1280.png`, `diag-fix-rtl-orders-390.png`. (The diagnosis never covered RTL; this is the first verification. Deep Arabic copy review still outstanding.)
- **Tabs/filters/search:** covered by `shared-components` + `diag-pages-fixes` specs (Orders/Finance Tabs + FilterBar + checkbox; Automation/Integrations URL filters; Orders phone filter disclosure).
- **Keyboard/touch:** qa-audit keyboard-a11y + touch-target test passed; modal Escape/focus verified above.

## Console / network

- Console errors: **4**, all the expected logged-out `401` from the `/auth/me` probe on Login/Register/Forgot Password. **0 JavaScript errors, 0 pageerrors.**
- Failed requests: **9** `ERR_ABORTED` lazy-chunk fetches caused by rapid programmatic navigation (known Q6 harness artifact; every page rendered). **0 HTTP 5xx.**

## Regression results (UX-01…UX-29, Q1–Q6)

No regression found. Highlights: dark mode reachable (UX-01), ErrorBoundary in place (UX-02), URL-synced lists (UX-03), debounced search on live-search pages (UX-04), modal Escape + focus trap (UX-05/Q1), brand-700 AA contrast (UX-06), Tabs ARIA (UX-11), 44px touch targets (UX-14, qa-audit), Analytics lazy chunk (UX-16; entry 198 kB, charts 452 kB lazy), per-route titles + 404 (UX-19), Finance overflow 0 at 320–430 (Q2, was up to 168px), no AI-429 console noise (Q3), skip link present (Q4). Q5/Q6 unchanged by design.

## Before/after screenshot index

Audit baselines (never overwritten): `docs/qa-screenshots/diag-*.png` (63 shots) and `diag01-before-{390,1920}.png` / `diag01-after-{390,1920}.png`.

After shots from the fix workers (reused): `diag-fix-analytics-390.png`, `diag-fix-automation-1280.png`, `diag-fix-billing-{390,1280}.png`, `diag-fix-customers-390.png`, `diag-fix-integrations-1280.png`, `diag-fix-orderdetail-1280.png`, `diag-fix-orders-filters-390.png`.

After shots from this gate: `diag-fix-login-390.png`, `diag-fix-404-1280.png`, `diag-fix-modal-products-{390,1280,1920}.png`, `diag-fix-modal-customers-{390,1280,1920}.png`, `diag-fix-modal-orders-import-1280.png`, `diag-fix-modal-team-invite-1280.png`, `diag-fix-modal-automation-rule-1280.png`, `diag-fix-modal-returns-request-1280.png`, `diag-fix-modal-shipping-create-1280.png`, `diag-fix-modal-reconciliation-payout-1280.png`, `diag-fix-dark-dashboard-1280.png`, `diag-fix-dark-finance-1280.png`, `diag-fix-rtl-dashboard-1280.png`, `diag-fix-rtl-orders-390.png`.

## Not verified

- Live staging and Waha's phone (sandbox cannot reach external sites) — required after push/deploy.
- Real carrier/WhatsApp/AI/billing integrations (mock-only, credentials/providers still missing).
- Arabic copy quality beyond rendering/overflow.
