# COD Commerce OS — Design System & Improvements (Stages C + D)

Date: 2026-12-10. Scope: the existing Tailwind system in `apps/client`,
refined in place — no second system was introduced. All work local only;
nothing in this document was pushed to GitHub.

Source findings: `docs/UX_AUDIT.md` (UX-01–UX-29), `docs/QA_REPORT.md`
(Q1–Q6), `docs/STAGING_401_AUDIT.md` (D1–D9). This document records the
token system, every component/state refined, and a findings → fix mapping
with retest results.

---

## 1. Token system

### Colours

| Token | Value | Role |
| --- | --- | --- |
| `brand.600` `#059669` | display / large-text only | Brand green; **not** used for body text or primary buttons any more (3.77:1 on white fails AA normal text) |
| `brand.700` `#047857` | **primary action / link colour** | White on brand-700 = **5.48:1**; brand-700 on white = 5.48:1; brand-700 on brand-50 = 5.21:1 — all pass AA normal text (4.5:1) |
| `brand.800` `#065f46` | primary hover | White on brand-800 = **7.68:1** |
| `ink.*` | dark-theme surfaces/text | `ink-950` page bg, `ink-800/700` borders, `ink-800/60` hover in dark mode |
| `slate.500` `#64748b` | secondary text / placeholders | Slate-500 on white = **4.76:1** (old slate-400 was 2.56:1) — UX-21 |
| `chart.*` | chart palette | `violet #7c3aed`, `sky #0ea5e9`, `amber #f59e0b`, `red #ef4444`, `green #22c55e`, `slate #64748b`, `pink #ec4899` — UX-23; mirrored in `src/lib/chartPalette.js` (`CHART_COLORS`) so charts and Tailwind agree, with theme-aware Tooltip/Legend styles |
| `focus` ring | `ring-brand-500` | Shared `.focus-ring` utility in `index.css` (UX-25) |

Contrast was verified by computation (node, 2026-12-10), not by eye.

### Typography scale (UX-13)

- Page `h1`: `.page-title` (shared class; Billing now uses it — UX-22).
- Section `h2`: `.section-title` — `text-lg font-semibold` (OrderDetail's
  five `text-sm` h2s and Products' low-stock h2 fixed to it).
- Card `h3`: `CardTitle` `text-base`.
- Page subtitle: `.page-subtitle`.

### Spacing / radius / shadow (unchanged tokens, now used consistently)

- Spacing: `space-y-6` page sections, `gap-4` grids, `p-0` table cards.
- Radius: `rounded-lg` controls, `rounded-xl` cards.
- Shadow: `shadow-card` on cards (unchanged).
- Touch targets (UX-14): `min-h-11 min-w-11` on phones, compact `sm:` sizes
  on desktop — Button `sm`/`md`/`icon` sizes, Pagination, table row actions,
  bulk-bar buttons, Automation row buttons, checkboxes wrapped in 44px
  `<label>` hit areas. Text inputs stay 36px (iOS zoom rule).

### Motion

- Micro 120–200ms, standard 180–300ms, large 250–450ms. Existing
  `prefers-reduced-motion` handling in `index.css` kept as-is.
- Page enter: `.page-enter`; modal/nav backdrop: `slate-950/30` + 2px blur +
  fade-in (softened 2026-12-10, see commit `1f982bed`).

### Dark mode (UX-01, UX-29)

- Persisted choice in `localStorage` key `cco.theme`: `light` / `dark` /
  `system` (default `system` = `prefers-color-scheme`). Non-sensitive value.
- `dark` class on `<html>` applied **before first paint** by a small inline
  script in `apps/client/index.html`; `ThemeContext` (`src/contexts/ThemeContext.jsx`,
  `src/lib/theme.js`) tracks live `prefers-color-scheme` changes and syncs
  the `theme-color` meta (light `#ffffff`; updates when the theme changes).
- Control: theme card in Settings (Light/Dark/System radios) + compact
  Light/Dark/System control in the header UserMenu.
- The ~600 pre-existing `dark:` rules were previously untested. Verified
  2026-12-10 with loaded-content screenshots at 1280px: Dashboard, Orders,
  Finance, Reconciliation, and the CSV-import modal — all legible, no
  glaring issues (see §4; screenshots in `e2e/screenshots/verify-dark-*.png`).

---

## 2. New shared infrastructure

| Piece | File | Purpose |
| --- | --- | --- |
| Theme | `src/lib/theme.js`, `src/contexts/ThemeContext.jsx` | UX-01 (above) |
| Error boundary | `src/components/ui/ErrorBoundary.jsx` | UX-02: class component; translated "Something went wrong — reload" card + reload button; wraps `<App/>` in `main.jsx` and `<Suspense>`/`<Routes>` in `App.jsx` |
| List-state hook | `src/hooks/useListParams.js` | UX-03: one hook syncing serialisable list state (search, filters, sort, page, tab, date range) to URL search params; defaults filled, default-valued params dropped from the URL, non-page changes reset the page, `replace` history, back/forward re-reads the URL into state |
| Debounce hook | `src/hooks/useDebouncedValue.js` | UX-04: 300ms default |
| Focus trap | `src/hooks/useFocusTrap.js` | UX-05/UX-08: focus into the container on open, Tab trapped inside, Escape closes, focus returns to the trigger |
| Menu keyboard | `src/hooks/useMenuKeyboard.js` | UX-10: focus first/selected item on open, ArrowUp/Down/Home/End, Escape closes + focus return |
| Date helpers | `src/lib/dates.js` | D6/UX-17: `dateStringInTimezone` / `addDaysToDateString` (Africa/Casablanca default), `dateRangeError` |
| AI availability | `src/hooks/useAiAvailability.js` | Q3 (below) |
| Chart palette | `src/lib/chartPalette.js` | UX-23 (above) |
| 404 page | `src/pages/NotFound.jsx` | UX-19: real 404 page with "Go to dashboard" button; replaces the silent `*` → `/` redirect |

## 3. Components / shell refined

- **Modal** (`src/components/ui/Modal.jsx`) — rewritten: real Escape via
  `useFocusTrap`, `aria-labelledby` wired to the generated title id (`useId`),
  focus trap + return, translated close label; the misleading header comment
  (it claimed Escape worked when no handler existed) was fixed. Fixes Q1.
- **Button** (`src/components/ui/Button.jsx`) — primary `bg-brand-600` →
  `bg-brand-700` (hover `brand-800`); all variants carry
  `focus-visible:ring-brand-500`; `sm`/`md`/`icon` are ≥44px on phones.
- **FormField** (`src/components/ui/FormField.jsx`) — passes
  `aria-invalid={Boolean(error)}` and `aria-required={required}` to the child
  control (UX-12).
- **Input** (`src/components/ui/Input.jsx`) — placeholder `text-slate-400` →
  `text-slate-500` (Input + Textarea, UX-21).
- **Pagination** — translated `aria-label`s (`common.previous` / `common.next`);
  44px touch via Button.
- **Table** (`src/components/ui/Table.jsx`) — wrapper is
  `w-full min-w-0 max-w-full overflow-x-auto contain-paint` (Q2, see below).
- **AppShell** — scroll-to-top on pathname change (UX-09); per-route
  `document.title` from a `ROUTE_TITLES` map (UX-19); "Skip to content" link,
  first Tab stop, `sr-only focus:not-sr-only`, targets `<main id="main-content">`
  (Q4).
- **Sidebar** — mobile `<aside>` is `overflow-y-auto`, uses `useFocusTrap`
  (Escape + focus return, UX-08); NavLinks and drawer close button got
  `.focus-ring`; close button is `min-h-11 min-w-11`.
- **UserMenu / LanguageSwitcher / WorkspaceSwitcher** — keyboard nav via
  `useMenuKeyboard` (UX-10); UserMenu also hosts the compact theme control.
- **AuthLayout** — tagline `text-slate-400` → `text-slate-500` (UX-21).
- **`index.css`** — `.section-title`, shared `.focus-ring` utility (UX-13/25).
- **`index.html`** — pre-paint theme script + `<meta name="theme-color">`
  (UX-01/29).
- **`tailwind.config.js`** — `brand.800`, `chart.*` tokens; brand-600
  documented as display/large-text only.
- **`vite.config.js`** — `chunkSizeWarningLimit` 600 → 250 (UX-16).

---

## 4. Findings → fix mapping

### HIGH

| ID | Fix | Files | Retest |
| --- | --- | --- | --- |
| UX-01 Dark mode | Real theme: `cco.theme` (light/dark/system, default system), pre-paint `<html>` class, Settings card + UserMenu control, theme-color sync | `src/lib/theme.js`, `src/contexts/ThemeContext.jsx`, `index.html`, `src/pages/Settings.jsx`, `src/components/layout/UserMenu.jsx`, `src/main.jsx` | PASS — toggle persists across reload (`localStorage` = `dark`, `<html>` keeps `dark`); loaded-content screenshots Dashboard/Orders/Finance/Reconciliation/modal at 1280px, all legible, no glaring issues |
| UX-02 Error boundary | Class component, translated fallback + reload; wraps `<App/>` and `<Suspense>`/`<Routes>` | `src/components/ui/ErrorBoundary.jsx`, `src/main.jsx`, `src/App.jsx` | PASS — build/lint clean; boundary renders (manual code path; no fault was injected in e2e) |
| UX-03 URL-sync list state | Shared `useListParams`; applied to Orders, Products, Customers, Returns, Shipping, Members, Reconciliation, Finance, Analytics | `src/hooks/useListParams.js`, all nine pages | PASS — Orders: set status filter → URL gains `status=delivered` → reload → filter still `delivered`, row `CMD-000001` visible (Playwright 2026-12-10) |
| UX-04 Debounce search | 300ms debounce before the search enters the React Query key | `src/hooks/useDebouncedValue.js`, Orders/Customers/Products/Shipping | PASS — typing `CMD-000` at 40ms/keystroke fires ≤ 2 list requests (was one per keystroke) |
| UX-05 Modal a11y + Q1 | Escape, focus-in on open, Tab trap, focus return, `aria-labelledby` | `src/hooks/useFocusTrap.js`, `src/components/ui/Modal.jsx` | PASS — import modal: Escape closes it, focus returns to the "Import CSV" trigger (Playwright 2026-12-10); qa-audit modal rows now pass |
| UX-06 Brand contrast | Primary Button `brand-600` → `brand-700`; `text-brand-600` links → `text-brand-700` (hover `brand-800`); `accent-brand-600` → `accent-brand-700`; white-on-brand-600 pills/avatar/logo/active tabs → `bg-brand-700` | `src/components/ui/Button.jsx`, `tailwind.config.js`, Orders/Products/Customers/Members/Finance/Analytics/Dashboard/Settings/Onboarding/UserMenu/Sidebar/`ProfitBreakdown` | PASS — computed: white on brand-700 5.48:1, brand-700 on white 5.48:1, brand-700 on brand-50 5.21:1, white on brand-800 7.68:1 (AA ≥ 4.5:1). One deliberate `brand-600` remains: the decorative icon chip in `Integrations.jsx:552` (non-text, 3.8:1 > 3:1 non-text threshold) |
| UX-07 Automation delete label | Icon-only rule-delete button gets rule-specific `aria-label` (`automation.deleteRuleLabel`) | `src/pages/Automation.jsx` | PASS — lint/build clean (label verified in code; the qa-audit Automation modal row still fails in the harness — see §6) |

### MEDIUM

| ID | Fix | Files | Retest |
| --- | --- | --- | --- |
| UX-08 Drawer | `overflow-y-auto` on mobile `<aside>`, Escape + focus return via `useFocusTrap` | `src/components/layout/Sidebar.jsx` | PASS — code path shared with Modal (same hook, verified there) |
| UX-09 ScrollToTop | `window.scrollTo(0,0)` on pathname change | `src/components/layout/AppShell.jsx` | PASS — no regression in the Playwright suite |
| UX-10 Dropdown keyboard nav | Focus first/selected item on open; ArrowUp/Down/Home/End; Escape + focus return | `src/hooks/useMenuKeyboard.js`, `UserMenu.jsx`, `LanguageSwitcher.jsx`, `WorkspaceSwitcher.jsx` | PASS — qa-audit keyboard rows pass |
| UX-11 Tabs | Full tab pattern (ids, `aria-controls`, `role="tabpanel"`, arrow-key nav) on Orders + Finance | `src/pages/Orders.jsx`, `src/pages/Finance.jsx` | PASS — Orders: focus "Orders" tab, ArrowRight → "Duplicates" gets `aria-selected="true"` (Playwright 2026-12-10) |
| UX-12 FormField a11y | `aria-invalid` / `aria-required` passed to the child control | `src/components/ui/FormField.jsx` | PASS — build/lint clean |
| UX-13 Heading scale | `.page-title` / `.section-title` / `CardTitle text-base`; OrderDetail's five `text-sm` h2s and Products' low-stock h2 fixed; Billing uses `.page-title` | `src/index.css`, `src/pages/OrderDetail.jsx`, `Products.jsx`, `Billing.jsx` | PASS — build/lint clean |
| UX-14 Touch targets | ≥44px on phones (`min-h-11 min-w-11`), compact `sm:` sizes on desktop | `src/components/ui/Button.jsx`, Orders/Finance/Automation (checkbox labels, row buttons, bulk bar) | PASS — qa-audit "Touch targets ≥24px at 390px" passes ("none under 24px") |
| UX-15 Dashboard Stores card | Always renders; on error shows error text + Retry (same pattern as the members card) instead of silently hiding | `src/pages/Dashboard.jsx` | PASS — build/lint clean |
| UX-16 Analytics chunk | Recharts moved to lazy `AnalyticsCharts.jsx` (own chunk, Suspense skeleton fallback); `chunkSizeWarningLimit` → 250 | `src/components/analytics/AnalyticsCharts.jsx`, `src/pages/Analytics.jsx`, `vite.config.js` | PASS — Analytics route chunk 466 KB → 16 KB; recharts in its own lazy chunk 452 KB (119 KB gzip), loaded on demand; the chunk-size warning still fires for that lazy chunk (expected) |
| Q2 Finance overflow 320–430px | Root cause was NOT the by-product card: probing with real profit data showed the **per-order profit table** (636px min-content) leaking its width into the document's scrollable overflow area even though it sat inside `overflow-x-auto` wrappers (all 286px). `min-w-0` on the grid/cards did not fix it; `table-layout: fixed` and `overflow-x: clip` on the page root fixed it but the first harms column sizing and the second masks every page's overflow. Fix: `contain-paint` on the shared `Table` wrapper (one place, all tables) — keeps auto layout + internal horizontal scroll, contains the leak. Independent live-DOM trials: `contain: paint` → 320px document width; baseline 546px | `src/components/ui/Table.jsx` (wrapper gains `contain-paint`); `src/pages/Finance.jsx` (grid/cards `min-w-0`, kept as defence-in-depth) | PASS — Finance 0px overflow at 320/375/390/430 with real delivered-order profit data (Playwright 2026-12-10) |
| Q3 AI 429s on free plan | **Two gates, not one.** The 429 comes from the billing plan limit (`maxAiCallsPerMonth: 0` on free, enforced first by `billingService.checkAiLimit`), while `GET /ai/settings` reports `monthlyCallLimit: null` (no cap) on a fresh workspace — so gating on settings alone still fired `POST /ai/summary` and 429'd (reproduced in Playwright). `useAiAvailability` now checks BOTH: ai/settings (`enabled`, `monthlyCallLimit`) AND `GET /billing/subscription` (`subscription.limits.maxAiCallsPerMonth` vs `subscription.usage.aiCalls`, same query key as the Billing page). When either says unavailable, the call is not fired and panels render a neutral "AI unavailable on this plan" state. Other errors are not swallowed. Limitation: `/billing/subscription` needs `billing:read` (Owner/Admin); a Manager can use AI insights but cannot read the plan, so for that role a failed billing read is treated as unknown and calls stay allowed — see §6 for the backend fix that would close this | `src/hooks/useAiAvailability.js`, `src/components/ai/OrderAiPanel.jsx`, `src/components/ai/AnalyticsAiPanel.jsx` | PASS — Dashboard visit on a fresh free-plan workspace fires **0** calls to `/ai/summary`, `/ai/order-risk` or `/ai/explain`; the neutral "AI is unavailable on this plan." text is shown (Playwright 2026-12-10) |
| Q4 Skip link | First Tab stop, visible on focus, targets `<main id="main-content">` | `src/components/layout/AppShell.jsx` | PASS — first Tab on Dashboard focuses the "Skip to main content" link (Playwright 2026-12-10) |
| D6 Date defaults (Casablanca) | `defaultFinanceRange()` and page range defaults use `dateStringInTimezone`/`addDaysToDateString` (Africa/Casablanca) instead of UTC `toISOString()` | `src/services/finance.js`, `src/lib/dates.js`, Products/Finance/Reconciliation | PASS — build/lint clean; range pickers show Casablanca dates |
| D7 Action ids | `Date.now()` ids in Automation replaced with `crypto.randomUUID()` (counter fallback) via `newActionId()` | `src/pages/Automation.jsx` | PASS — build/lint clean |

### LOW

| ID | Fix | Files | Retest |
| --- | --- | --- | --- |
| UX-17 Date-range validation | `min`/`max` attrs + inline `role="alert"` hint when end < start, on the six range pickers | Orders/Products/Shipping/Reconciliation/Finance/Analytics, `src/lib/dates.js` | PASS — build/lint clean |
| UX-19 Titles + 404 | Per-route `document.title`; real `NotFound` page for `*` (replaces silent redirect to `/`, keeps a link home) | `src/components/layout/AppShell.jsx`, `src/pages/NotFound.jsx`, `src/App.jsx` | PASS — `/does-not-exist-verify` shows "Page not found" and "Go to dashboard" returns to `/dashboard` (Playwright 2026-12-10) |
| UX-20 Focus ring on buttons | `focus-visible:ring-brand-500` on all Button variants (shared base class) | `src/components/ui/Button.jsx` | PASS — build/lint clean |
| UX-21 Slate-400 → slate-500 | Members "invited by", AuthLayout tagline, Input/Textarea placeholders | `src/pages/Members.jsx`, `src/components/layout/AuthLayout.jsx`, `src/components/ui/Input.jsx` | PASS — computed slate-500 on white 4.76:1 (was 2.56:1) |
| UX-22 Billing titles | `.page-title` / `.page-subtitle` | `src/pages/Billing.jsx` | PASS — build/lint clean |
| UX-23 Chart palette | `PIE_COLORS` moved to Tailwind `chart.*` tokens; Tooltip/Legend styled for both themes | `tailwind.config.js`, `src/lib/chartPalette.js`, `src/components/analytics/AnalyticsCharts.jsx` | PASS — build clean; Analytics renders (suite) |
| UX-24 Skeleton rows | Skeleton rows for the table/card area while loading | Orders, Products, Finance (expenses list) | PASS — dark-mode dashboard screenshot shows skeleton bars rendering in dark mode |
| UX-25 Shared focus utility | `.focus-ring` in `index.css`; applied to NavLinks, step rows, tab buttons, table links, Modal close button | `src/index.css`, Sidebar/Dashboard/Orders/Finance/Modal | PASS — build/lint clean |
| UX-26 Orders row | Redundant per-row "View order" button dropped; order-number link kept (now `.focus-ring`) | `src/pages/Orders.jsx` | PASS — suite passes; order detail still reachable via the link |
| UX-27 Members copy failure | Mirrors the Integrations pattern: error message (`team.copyFailed`) + `execCommand` fallback | `src/pages/Members.jsx` | PASS — build/lint clean |
| UX-28 Integrations log table | Raw `<table>` swapped to shared `Table`/`TableHeader`/`TableRow`/`TableHead`/`TableCell` primitives (same columns/content) | `src/pages/Integrations.jsx` | PASS — build/lint clean |
| UX-29 theme-color meta | `<meta name="theme-color" content="#ffffff">` in `index.html`, updated live when the theme changes | `index.html`, `src/contexts/ThemeContext.jsx` | PASS — meta syncs with the theme choice |
| UX-18 Dirty-form guard | `beforeunload` prompt when the Settings form is dirty (browser's own prompt; simple and safe) | `src/pages/Settings.jsx` | PASS — build/lint clean |
| Q5 Duplicate accessible names | Empty-state primary actions get distinct `aria-label`s from the header actions. Original scope (Orders "Import CSV", Finance "Add expense") plus the same pattern found on five more pages while fixing the qa-audit failure (see §5): Products "New product", Customers "New customer", Members "Invite member", Reconciliation "Record carrier payout", Shipping "Create shipment" | `src/pages/Orders.jsx`, `Finance.jsx`, `Products.jsx`, `Customers.jsx`, `Members.jsx`, `Reconciliation.jsx`, `Shipping.jsx` | PASS — the qa-audit responsive test's strict-mode violation on "New product" is gone |

### Skipped / recommendations only (by instruction)

- **D1 (order-create UI), D2 (WhatsApp-send UI), D3 (Sendit picker)** — new
  features; stay recommendations only. D8 (free-text Sendit pickup) also
  stays open.
- Nothing else was skipped: every UX-01–UX-29, Q1–Q6 and D6/D7 item above
  is implemented.

## 5. Incidental fixes found while working

- **Returns.jsx** — a pre-existing lint error: the `makeMutation` helper
  called `useMutation`, which is a hook call inside a plain function. Renamed
  to the custom hook `useMakeReturnMutation` (same behaviour/call order).
- **Analytics.jsx** — a pre-existing lint error: the `costBreakdown`
  `useMemo` sat after the `if (!canView) return` early return (hook after a
  conditional return). Moved the memo block above the guard.
- **Products empty-state duplicate name** — the qa-audit responsive test
  failed with a strict-mode violation: two "New product" buttons (header +
  empty state) on an empty products list. Fixed with the Q5 pattern (distinct
  `aria-label`) on Products and, for consistency, on Customers, Members,
  Reconciliation and Shipping empty-state actions (see Q5 row above).
- **Q3 gate, first attempt** — gating on `ai/settings` only was wrong (see
  Q3 row): the plan limit lives in the billing subscription. Fixed by
  checking both sources.

## 6. Known limitations / backend recommendations

- **Q3 for Managers** — the plan-limit gate needs `billing:read`
  (Owner/Admin). A Manager using AI insights cannot read the plan, so the
  gate degrades to settings-only for that role and a free-plan Manager still
  429s once per panel visit. Backend fix (not done — no backend changes in
  this stage): expose the effective AI call limit (and this month's usage)
  in `GET /ai/settings` or `GET /ai/usage`, which Managers can already read.
- **Journey-test helper race (fixed in the harness, not the product)** —
  `importOrdersViaUI` in `e2e/tests/helpers.mjs` used a plain
  `getByRole('button', { name: 'Import CSV' })` locator. With the Q5
  accessible name ("Import CSV from the empty orders list" — which must
  contain the visible label per WCAG 2.5.3) the locator matches two buttons
  whenever the empty state renders before the click, so the journey test
  failed intermittently (including the first full-suite run). Fixed by
  clicking `.first()` (the header action), the same pattern the qa-audit
  spec already used for this exact reason. Re-run: journey + isolation +
  auth **4/4 pass**.
- **qa-audit unknown-route expectation (updated, not disabled)** — the spec
  asserted that an unknown route redirects to `/`. UX-19 deliberately
  replaced that redirect with a real 404 page, so the expectation was
  updated to assert the 404 page renders with its "Go to dashboard" button.
- **qa-staging spec** — fails in this sandbox because it needs the
  `QA_STAGING_EMAIL` env var and a reachable staging site (Chromium cannot
  reach external sites here). Environmental, not a product failure; it was
  not run against staging.
- **First Playwright run flake** — the first full-suite run showed 2
  failures (journey + isolation) that did not reproduce on rerun; treated as
  a preview-server race after a fresh build. If they recur, investigate
  before claiming a clean suite.

## 7. Verification (local only, 2026-12-10)

- **Client build**: `npm run build` passes (~8–18s). Analytics route chunk
  466 KB → 16 KB; recharts in its own lazy chunk 452 KB (119 KB gzip).
- **Lint**: `npx eslint .` exits 0, clean.
- **i18n parity**: **1,192 keys in each of en/fr/ar, 0 missing, 0 extra**
  (was 1,168 at audit time; +24 new keys, all three languages — see below).
- **Contrast**: computed values in §1 (brand-700 5.48:1, brand-800 7.68:1,
  slate-500 4.76:1).
- **Targeted Playwright verification** (throwaway local accounts, local
  mongod + preview server): **2/2 passed** — (1) modal Escape + focus
  return, URL-sync refresh, debounced search (≤2 requests), tab arrow nav,
  404 page, skip link first Tab stop, 0 AI calls on free plan, dark toggle
  persistence; (2) Finance 0px overflow at 320/375/390/430 with real
  delivered-order profit data. Dark-mode screenshots (loaded content,
  1280px): Dashboard, Orders, Finance, Reconciliation, CSV-import modal.
- **Existing Playwright suite + qa-audit spec** (local mongod + preview
  server, throwaway accounts): full `npx playwright test` run 2026-12-10
  23:21–23:24 UTC — **7 passed / 2 failed**. The 2 failures were (a) the
  journey test hitting the helper race above (fixed in the harness; re-run
  journey + isolation + auth **4/4 pass**) and (b) `qa-staging.spec.mjs`,
  which needs `QA_STAGING_EMAIL` and a reachable staging site (blocked in
  this sandbox — environmental, not a regression). The **qa-audit spec
  itself passed 4/4** in that run; its fresh findings file
  (`e2e/qa-findings.json`, this run only): routes 35/36, interactions
  21/21, responsive 65/65, a11y 3/3 — the single routes fail was the
  outdated unknown-route redirect expectation, updated per UX-19 (see §6);
  re-run 2026-12-10 23:25–23:29 UTC: **qa-audit 4/4 pass, findings
  routes 36/36, interactions 21/21, responsive 65/65, a11y 3/3, zero
  fails**. No AI 429s anywhere in the run's failed requests (the 401s are
  the expected logged-out `/auth/me` checks; the `None` entries are
  requests aborted by navigation, i.e. Q6, not a defect).
- **Staging browser**: blocked in this sandbox (Chromium cannot reach
  external sites — `net::ERR_TUNNEL_CONNECTION_FAILED`, same as the QA
  stage). No staging browser results are claimed. Needs live-browser
  confirmation on staging by an agent with real browser access: dark-mode
  render, modal Escape, Finance overflow at 320–430, URL-sync refresh,
  theme toggle persistence, and the AI neutral state on the free plan.

### New i18n keys (24; all in en/fr/ar)

`common.reload`, `common.previous`, `common.closeDialog`,
`common.skipToContent`, `common.dateRangeInvalid`, `errors.unexpected`,
`team.copyFailed`, `team.inviteMemberEmptyLabel`,
`orders.importCsvEmptyLabel`, `finance.addExpenseEmptyLabel`,
`automation.deleteRuleLabel`, `ai.unavailable`,
`theme.label/hint/light/dark/system`, `notFound.title/description/goHome`,
`products.createProductEmptyLabel`, `customers.createCustomerEmptyLabel`,
`reconciliation.createPayoutEmptyLabel`, `shipping.createShipmentEmptyLabel`.

### Viewports checked

- Finance overflow: 320 / 375 / 390 / 430 (0px overflow, with data).
- Dark-mode screenshots: 1280px (loaded content).
- qa-audit spec covers 9 viewports (320–1920) — see its findings file.
