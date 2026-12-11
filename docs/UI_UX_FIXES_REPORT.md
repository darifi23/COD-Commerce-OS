# UI/UX Fixes Report — DIAG-01 … DIAG-46 (final QA gate)

- **Date:** 2026-12-11. **Scope:** the audit-driven fix work on top of the redesign pushed as `961b52c`, verified **locally only** (nothing pushed; staging/live-phone verification still outstanding — the sandbox browser cannot reach external sites).
- **Method:** full server suite, client build + lint, i18n parity, the full Playwright suite, plus an independent real-browser pass (`e2e/tests/final-visual-qa.spec.mjs`) over every audited route × 9 viewports with throwaway accounts/data only. Every status below was confirmed against the current code and/or live browser behaviour — worker claims were not copied. Where a claim overstated the result, this report says so.
- **Headline:** **31 Fixed, 14 Partially Fixed, 1 Not Fixed.** The Critical defect (DIAG-01) is fixed and browser-proven. Of the 6 High findings, 5 are Fixed and 1 (DIAG-04, FilterBar migration) is Partial. No UX-01–UX-29 or Q1–Q6 regression was found. One new 1px overflow found by this gate (Finance @320, from the new FilterBar) was fixed in the shared component and re-verified.

## Verification evidence (exact counts)

| Check | Result |
|---|---|
| Server test suite (vitest + mongodb-memory-server) | **346/346 tests, 31/31 files passed** (537s) |
| Client build (`vite build`) | **Pass** — entry `index` 198.32 kB (65.72 gzip); `AnalyticsCharts` lazy chunk 452.14 kB (119.28 gzip) |
| Client lint (`eslint .`) | **Pass, 0 errors** (re-run after the QA fix below) |
| i18n parity (en/fr/ar) | **1,202 keys each, 0 missing, 0 extra** in fr and ar |
| Playwright suite (auth, journey, isolation, qa-audit, modal-regression, shared-components, diag-pages-fixes) | **13/13 passed** (4.9 min, serial, throwaway mongod) |
| Final visual QA spec (this gate) | **Pass** after the FilterBar fix: 189 overflow measurements (21 route-states × 9 widths 320–1920), all **0px** |
| Console errors during visual QA | 4, all the expected logged-out `401` from the `/auth/me` probe on auth pages; **0 JS errors** |
| Failed requests | 9 `ERR_ABORTED` lazy-chunk fetches from rapid navigation (Q6 harness artifact, pages rendered); **0 HTTP 5xx** |

Orders.jsx / Finance.jsx (edited concurrently by both workers) are coherent in the final tree: build, lint, shared-components spec and the visual pass all pass on them.

## Per-finding status

| ID | Sev | Status | What changed (files) | Evidence |
|---|---|---|---|---|
| DIAG-01 | Critical | **Fixed** | `Modal.jsx` portals to `document.body` (`createPortal`); `.page-enter` lost its `both` fill (`index.css`) | Browser: Products + Customers modals at 390/1280/1920 — backdrop covers full viewport incl. sidebar, title + X + first field visible, portalled; `modal-regression` spec; `diag-fix-modal-{products,customers}-{390,1280,1920}.png` |
| DIAG-02 | High | **Fixed** | `Modal.jsx` flex-column: fixed header, scrollable body, `ModalFooter` slot | `modal-regression` spec asserts header still visible after scrolling body to bottom |
| DIAG-03 | High | **Fixed** | New `Tabs` primitive (`ui/Tabs.jsx`), adopted in Orders + Finance; `aria-controls` points at each button's own panel | Code + `shared-components` spec |
| DIAG-04 | High | **Partially Fixed** | `FilterBar` adopted in Orders + Finance (now 5 of 9 list pages with Products/Customers/Members); **Shipping, Automation, Returns, Reconciliation still hand-roll** their filter rows. QA fix: FilterBar label/select now `min-w-0 max-w-full` (see below) | Code census per page; visual QA overflow 0 everywhere |
| DIAG-05 | High | **Fixed** | Automation + Integrations use `useListParams` (URL sync); search debounce present on every live-search page (Orders/Products/Customers/Shipping). Finance/Reconciliation/Analytics have no text search; Returns order search is submit-based, so no debounce is owed there | Browser: `?trigger=order_created` and `?jobsStatus=completed` survive refresh; back/forward verified; `diag-pages-fixes` spec |
| DIAG-06 | High | **Fixed** | Analytics cards `min-w-0` (plus DIAG-35 Card rule) | Browser: Analytics overflow **0px at all 9 widths** incl. 390 (was 39px); `diag-fix-analytics-390.png` |
| DIAG-07 | High | **Fixed** | Billing `UsageBar`: limit 0 → grey bar + "Not included on this plan"; red only when `used >= limit > 0` | `diag-pages-fixes` spec (2× "Not included"); `diag-fix-billing-{390,1280}.png` |
| DIAG-08 | Medium | **Fixed** | `useFocusTrap` `initialFocus` (default first field); Modal wires it | Browser: focus lands on `#product-name` / `#customer-name` on open at all 3 widths |
| DIAG-09 | Medium | **Partially Fixed** | `Menu` primitive created (`ui/Menu.jsx`) but **header menus not migrated** (UserMenu/WorkspaceSwitcher/LanguageSwitcher still hand-rolled) | Code census: no page/layout imports the Menu primitive |
| DIAG-10 | Medium | **Partially Fixed** | `Notice` primitive created, adopted in 9 pages (Orders, Finance, Products, Customers, Members, OrderDetail, Returns, Shipping, Integrations); **62 copy-pasted banner class strings remain** elsewhere (was ~75) | Code census |
| DIAG-11 | Medium | **Fixed** | `FilterBar` renders the shared `Select` | Code |
| DIAG-12 | Medium | **Fixed** | Billing root `p-6` removed | Code; Billing overflow 0 at 9 widths |
| DIAG-13 | Medium | **Fixed** | Success colour unified to `brand-50/700`; zero `emerald-50`/`green-50` banners remain | Code census |
| DIAG-14 | Medium | **Partially Fixed** | `emerald-600` one-off gone; `ForgotPassword.jsx` success icon still `text-brand-600` (documented display-only token, but the finding asked for brand-700 or documentation — documentation exists in `UNIFIED_DESIGN_SYSTEM.md` §1.1) | Code census |
| DIAG-15 | Medium | **Fixed** | Modal `size` prop (`sm/md/lg/xl`) + documented rule; Returns modal still passes legacy `className="max-w-2xl"` (= xl width, documented as migrate-when-touched) | Code |
| DIAG-16 | Medium | **Partially Fixed** | `CardHeader` used in 8 page files; Products low-stock header (`px-4 pt-4`), Automation and Customers filter rows still hand-roll padding | Code census |
| DIAG-17 | Medium | **Partially Fixed** | `.section-title` adopted for page h2s; Onboarding h2 still raw `text-base font-semibold` | Code census |
| DIAG-18 | Medium | **Fixed** | Single `dateLocale(locale)` helper in `lib/utils.js`; **0** copy-pasted date-locale ternaries remain | Code census |
| DIAG-19 | Medium | **Fixed** | `formatPercent` in `lib/utils.js` (17 call sites); Billing price via `formatMoney` | Code |
| DIAG-20 | Medium | **Partially Fixed** | `Checkbox` primitive adopted in Orders only; Automation (2 sites) and Returns still bare `h-4 w-4` checkboxes without accent/44px wrapper | Code census |
| DIAG-21 | Medium | **Partially Fixed** | Sidebar collapse toggle has `.focus-ring`; FilterBar select inherits shared Select ring; **Header hamburger still has no `.focus-ring`** | Code census (`Header.jsx`) |
| DIAG-22 | Medium | **Partially Fixed** | ink-850 (modal) vs ink-900 (card) documented in `UNIFIED_DESIGN_SYSTEM.md` + `tailwind.config.js` comment; ~6 `dark:text-white` stragglers remain vs `.section-title`'s `dark:text-slate-100` | Code census |
| DIAG-23 | Medium | **Partially Fixed** | `TableSkeleton` + `LoadingState` created, adopted in Orders + Finance only; other list pages still centre a `Spinner` | Code census |
| DIAG-24 | Medium | **Fixed** | Neutral placeholders; no founder name/brand in en/fr/ar copy | Code census (all 3 locales) |
| DIAG-25 | Medium | **Fixed** | Dev jargon removed from user copy; Orders empty state now "Orders imported from CSV will appear here." | Code census |
| DIAG-26 | Medium | **Partially Fixed** | Reconciliation payout button back to `md`; main Integrations card actions `md`; **Sendit connect button still `size="sm"`** (card action) | Code census |
| DIAG-27 | Medium | **Partially Fixed** | `KpiCard` adopted on Dashboard, Reconciliation, Analytics; **Finance keeps its own `ProfitBreakdown` card pattern** (arguably intentional — Finance cards are breakdowns — but it is not the shared pattern) | Code census |
| DIAG-28 | Medium | **Fixed** | OrderDetail pills labelled "Status: …", "Payment status: …", "Shipping status: …" | `diag-pages-fixes` spec; `diag-fix-orderdetail-1280.png` |
| DIAG-29 | Medium | **Fixed** | `formatMoney` renders "MAD -210.00", normalises `-0` to "MAD 0.00"; OrderDetail discount fixed. Known leftover (accepted): ProfitBreakdown "+ MAD 0.00" on a zero line | Code; RTL screenshot shows locale-correct Arabic negative |
| DIAG-30 | Medium | **Fixed** | Integrations equal-height cards (`h-full flex-col`, `mt-auto` footer), `whitespace-nowrap` status badges | Code; `diag-fix-integrations-1280.png` |
| DIAG-31 | Low | **Fixed** | OrderDetail root is `space-y-6` in current code (workers reported Not Reproducible; either way it conforms now) | Code |
| DIAG-32 | Low | **Fixed** | No `h-3.5` row-action icons remain in Products/Customers | Code census |
| DIAG-33 | Low | **Fixed** | `ModalFooter` adopted in confirm modals (Automation, Finance, Members, Orders, Products); form modals keep the submit row inside the form per the documented rule in `Modal.jsx` | Code census |
| DIAG-34 | Low | **Fixed** | Billing plan cards use `Card` (+ current-plan variant class) | Code |
| DIAG-35 | Low | **Fixed** | `min-w-0` is part of `Card` | Code; 0 overflow at 9 widths on all routes |
| DIAG-36 | Low | **Partially Fixed** | Creation verbs unified ("New product/customer/shipment/rule"); "Create task" breaks the pattern, and action verbs (Record carrier payout / Request return / Invite member) remain per action type | Code census (en strings) |
| DIAG-37 | Low | **Partially Fixed** | `common.forbiddenTitle/Hint` used by Analytics, Integrations, Reconciliation; Finance, Automation, Returns still page-specific keys | Code census |
| DIAG-38 | Low | **Not Fixed** | Arbitrary values remain: `grid-cols-[1fr_1fr_1fr_auto]` + `grid-cols-[1fr_auto]` (Automation), `-start-[21px]` (Shipping); no `BuilderRow`/`Timeline` component. Worker claim of Fixed does not hold | Code census |
| DIAG-39 | Low | **Fixed** | Automation remove buttons: "Remove condition: …" / "Remove action: …" | `diag-pages-fixes` spec |
| DIAG-40 | Low | **Fixed** | Finance meta line is a `<dl>` with border separators | Code |
| DIAG-41 | Low | **Fixed** | Reconciliation carrier-less group labelled "No carrier" | Code |
| DIAG-42 | Low | **Fixed** | Customers name + last-order meta `whitespace-nowrap` | `diag-pages-fixes` spec; `diag-fix-customers-390.png` |
| DIAG-43 | Low | **Fixed** | Settings Plan read from billing subscription (shows "Free" on Free plan) | `diag-pages-fixes` spec |
| DIAG-44 | Low | **Fixed** | Theme control has Light/Dark/System text labels + filled active pill | `diag-pages-fixes` spec; dark mode toggled in visual QA |
| DIAG-45 | Low | **Fixed** | Orders filters behind a "Show filters" disclosure on phones | `diag-pages-fixes` spec; `diag-fix-orders-filters-390.png` |
| DIAG-46 | Low | **Fixed** | Import modal hint is now "CSV file only", no duplicated "No file chosen" | `diag-pages-fixes` spec |

## Regression check — UX-01…UX-29 and Q1–Q6

None reintroduced. Evidence: qa-audit spec 4/4 (every route + dropdowns + modals + forms, refresh/routing, overflow at 9 viewports, keyboard a11y + touch targets); visual QA (dark mode reachable and toggled — UX-01; per-route titles + designed 404 — UX-19; Escape closes modals + focus trap/first-field focus — UX-05/Q1; URL-synced lists survive refresh/back — UX-03; Orders/Products/Customers/Shipping search debounced — UX-04; brand-700 primary actions/links — UX-06; Tabs ARIA — UX-11; Finance overflow 0 at 320–430 — Q2, was up to 168px; no AI 429 console noise, neutral AI gating — Q3; skip link present — Q4; Analytics still a separate lazy chunk, entry bundle unchanged in shape — UX-16; ErrorBoundary wraps the app — UX-02). Q5 (duplicate accessible names on empty states) and Q6 (chunk `ERR_ABORTED` on rapid navigation) remain as documented by-design/harness behaviour, unchanged.

## New finding from this gate (fixed + re-verified)

Finance overflowed by **1px at 320px** (light and dark): the new FilterBar "Ad allocation" label+select row could not shrink below its content width. Fix in the shared component (`apps/client/src/components/ui/FilterBar.jsx`): label `min-w-0 max-w-full`, select/input `min-w-0`. Rebuilt, lint clean, visual QA re-run: **189/189 measurements 0px**, probe confirms `scrollWidth == clientWidth == 320`.

## Remaining limitations / open items

- Partial migrations: DIAG-04 (4 pages), DIAG-09 (header menus), DIAG-10 (62 banners), DIAG-20, DIAG-23, DIAG-27, DIAG-37 — all safe, incremental follow-ups; none blocks use.
- DIAG-38 not fixed (cosmetic arbitrary values).
- Staging + Waha's phone not verified from the sandbox; needs a live-browser check after push/deploy.
- ProfitBreakdown "+ MAD 0.00" zero line left as-is (accepted).
- RTL/Arabic: verified this gate (see FINAL_VISUAL_QA_REPORT.md) — `dir=rtl`, `lang=ar`, 0 overflow; deeper Arabic copy review still outstanding.

## Final summary

- **Resolved:** 31/46 Fixed, 14/46 Partially Fixed, 1/46 Not Fixed.
- **Critical:** 1/1 Fixed (DIAG-01, browser-proven at 390/1280/1920 on Products and Customers).
- **High:** 5/6 Fixed; DIAG-04 Partial (FilterBar on 5/9 list pages).
- **Routes/viewports tested:** 19 routes (Dashboard, Orders, Order Detail, Customers, Products, Finance, Reconciliation, Analytics, Automation, Returns, Shipping, Integrations, Team, Settings, Billing, Login, Register, Forgot Password, 404) × 9 widths (320/375/390/430/768/1024/1280/1440/1920), plus dark-mode Finance and RTL Dashboard states — 189 overflow measurements, all 0px after the QA fix.
- **Console/network:** 0 JS errors, 0 HTTP 5xx; 4 expected logged-out 401s; 9 chunk-abort harness artifacts.
- **Regressions discovered:** 1 (Finance 1px @320), fixed and re-verified in this gate. No UX/Q regression.
- **Ready to ask Waha to approve a GitHub push?** Yes — with the partial items above stated plainly. Nothing here blocks a push; the partials are incremental adoption work, and staging verification happens after deploy.
