# Interaction Inventory — COD Commerce OS (Stage A Discovery)

- **Date:** 2026-12-10
- **Scope:** `apps/client` only. Local code read only — no server run, no browser test, no push, no account touched.
- **Method:** structural extraction from every page/component file (buttons, links, selects, inputs, modals, tabs, tables, pagination) plus full reads of shared components. Behaviour is **code-expected, untested in browser** throughout; the QA worker tests behaviour live.
- **Measured raw counts (grep over `apps/client/src/pages` + `components`):** 177 `<Button` usages, 18 native `<button` elements, 167 `onClick=` handlers, 26 `<Link`/`NavLink` usages, 52 `<Select`+`<select`, 117 `<Input`, 14 `<Textarea`, 28 `<Modal`, 26 `<Table>`. (Counts are usage occurrences, including shared-component internals; a `<Button` inside a shared component is counted once per file, not per render.)

## 1. Shared-component interactions

| Element | Location | Expected behaviour | Test status |
|---|---|---|---|
| `Button` (default/secondary/outline/ghost/destructive; sm `h-8` / md `h-9` / lg `h-11` / icon `h-9 w-9`) | `components/ui/Button.jsx` | Renders a `<button>`; disabled → 50% opacity + no pointer events; `active:scale-[0.98]` press feedback; focus-visible ring | Code-expected, untested |
| `Modal` (dialog) | `components/ui/Modal.jsx` | Opens when `open`; closes on backdrop click, Escape (via `useClickOutside`? — no: Modal has no Escape handler of its own; Escape close is **not** wired in `Modal.jsx` — only backdrop click and the × button close it), and the × button (`min-h-11 min-w-11`, aria-label "Close dialog"). Backdrop `bg-slate-950/30` + 2px blur + fade-in. On phones the panel docks to the bottom as a sheet (`max-h-[calc(100dvh-2rem)]`, own scroll, safe-area inset); centred from `sm:`. `role="dialog" aria-modal="true"`. No focus trap. | Code-expected, untested — **QA: verify Escape does/doesn't close; verify focus trap absence; verify tall-form submit reachability on 390px** |
| `Pagination` | `components/ui/Pagination.jsx` | Hidden when ≤ 1 page. "Showing X–Y of Z" + prev/next icon buttons (`aria-label` Previous/Next page, disabled at ends). Calls `onPageChange(page ± 1)` | Code-expected, untested |
| `FilterBar` | `components/ui/FilterBar.jsx` | Search input (icon inset, `aria-label` = placeholder) + one `<select>` per filter config + optional children. Controlled: parent owns values | Code-expected, untested |
| `Input` / `Select` / `Textarea` | `components/ui/Input.jsx` | `forwardRef` for RHF; `h-9`, `text-base` on phones / `sm:text-sm`; brand focus ring; disabled opacity | Code-expected, untested |
| `FormField` | `components/ui/FormField.jsx` | Label + required `*` + hint or error (`role="alert"`, red, `text-xs`) | Code-expected, untested |
| `Table` | `components/ui/Table.jsx` | Horizontal-scroll wrapper; sortable headers are **not** implemented — no column is clickable to sort (sorting is via separate select controls where offered) | Code-expected, untested |
| `Spinner` | `components/ui/Spinner.jsx` | `role="status"`, spinning icon + optional label | Code-expected, untested |
| `Skeleton` | `components/ui/Skeleton.jsx` | `animate-pulse` block, `aria-hidden` | Only used by `App.jsx` route fallbacks |
| Header dropdowns (WorkspaceSwitcher, LanguageSwitcher, UserMenu) | `components/layout/*.jsx` | Toggle button (`aria-haspopup`, `aria-expanded`, chevron rotates 180° when open); menu closes on outside pointerdown and on Escape (`hooks/useClickOutside.js`); options are `<button role="option">` with check mark on current | Code-expected, untested |
| Sidebar collapse | `components/layout/Sidebar.jsx:108–117` | Desktop toggle button collapses `w-64` → `w-16` (icons only, `title` tooltips); chevron rotates; `aria-label` Expand/Collapse navigation | Code-expected, untested |
| Mobile nav drawer | `components/layout/Sidebar.jsx:55–75` | Hamburger (Header, `lg:hidden`) opens drawer (`role="dialog"`, backdrop, X close); tapping a nav link closes it | Code-expected, untested |
| Tabs pattern | `pages/Finance.jsx:503–521`, `pages/Orders.jsx:242–248` | Buttons with `role="tab"` / `aria-selected` inside `role="tablist"`; click switches local state (no URL change — tab choice is lost on refresh / not deep-linkable) | Code-expected, untested |

## 2. Per-page interaction catalogue

Legend: **B** = Button, **b** = native button, **L** = link, **S** = select, **I** = input, **T** = textarea, **M** = modal, **Tb** = table. Counts per file from grep (see header). Every row: code-expected, untested in browser.

### 2.1 Auth & onboarding

| Page | Elements | Expected behaviour |
|---|---|---|
| Login (`Login.jsx`) B1 I2 | Submit (lg, full-width) | Validates (zod), calls login, navigates to `state.from` or `/`; spinner + disabled while submitting; server error banner |
| | "Forgot password?" link | → `/forgot-password` |
| | "Create account" link | → `/register` |
| Register (`Register.jsx`) B1 I5 S3 | Submit (lg, full-width) | Validates (incl. password match), registers + creates workspace, → `/`; spinner while submitting |
| | "Log in here" link | → `/login` |
| ForgotPassword (`ForgotPassword.jsx`) B1 I1 | Submit | Sends reset link; swaps form → success state (icon + text + back-to-login link) |
| ResetPassword (`ResetPassword.jsx`) B1 I2 | Submit | Resets with `?token=`; missing token → error state + link to forgot-password; success → done state + log-in link |
| AcceptInvite (`AcceptInvite.jsx`) B1 | "Go to dashboard" button | Appears only on accepted state → `/dashboard` (auto-accept runs on mount, no click) |
| Onboarding (`Onboarding.jsx`) B3 I2 S4 | Step 1 submit | Creates workspace → step 2 |
| | Step 2 submit / Skip button | Creates store → `/dashboard`; Skip → `/dashboard` without a store |

### 2.2 Dashboard (`Dashboard.jsx`) — B3 b1 S1 I1 M1

| Element | Expected behaviour |
|---|---|
| Members card link → `/team` | Navigates to team page |
| Finance "View finance" link → `/finance` | Navigates (Manager+ only; section hidden otherwise) |
| Next-steps: "Invite team" link → `/team`; "Create store" button (owner/admin) → opens store modal; "Check settings" link → `/settings` | As labelled |
| "Create first store" button (in no-stores EmptyState) | Opens store modal |
| Store modal: name input + source select + Cancel / Create | Creates store (`POST /stores`), closes + invalidates `stores` query; error banner on failure; submit spinner |

### 2.3 Products (`Products.jsx`) — B25 S2 I26 T1 M5 Tb1

| Element | Expected behaviour |
|---|---|
| "Create product" button (Manager+) | Opens create/edit modal |
| `FilterBar`: search input + status select | Filters list; resets to page 1 on change (verify) |
| Low-stock banner | Read-only list; no action buttons observed |
| Row: Edit / Performance / Delete (ghost sm) | Edit → modal prefilled; Performance → modal with date-range figures; Delete → confirm modal → `DELETE` |
| Product modal: name/description/category/status + dynamic variant rows (Add variant, per-row Remove) | Variant rows: SKU/colour/size/price/cost/stock inputs; submit creates or updates; busy state disables submit |
| Delete product / delete variant confirm modals | Cancel / Delete (destructive); spinner while pending |
| Variant manager (in-page): Add variant button; per-variant Edit / Stock / Delete | Edit → inline form (Save/Cancel); Stock → adjust-stock modal (quantity + reason + history table); Delete → confirm modal |
| Pagination | Prev/next, page x/y |

### 2.4 Customers (`Customers.jsx`) — B12 b1 S1 I10 T3 M2 Tb1

| Element | Expected behaviour |
|---|---|
| "Create customer" button (Operator+) | Opens create modal |
| `FilterBar`: search + tag + return-rate-band selects | Filters list |
| Row: View (ghost sm) | Opens detail modal |
| Create modal: name/phone/city/tags/address/notes + Cancel/Create | Creates customer; error banner; spinner |
| Detail modal: Edit (outline sm) → inline edit form (Save/Cancel); tag chips with × remove; add-tag input + Add button (disabled when empty); note textarea + "Add note"; recent-orders links → `/orders/:id` (closes modal); Close | All mutations invalidate customer + orders queries; notices shown inline |

### 2.5 Orders (`Orders.jsx`) — B27 S8 I6 M4 Tb2

| Element | Expected behaviour |
|---|---|
| Import CSV / Export CSV (outline, Manager+) | Import → modal; Export → downloads CSV of current filters (disabled while exporting) |
| Tabs: List / Duplicates (`role="tab"`) | Switch views; duplicates view has own table + resolve actions |
| Filters: search, status, payment status, sort, city text, store, source, shipping status, from/to dates, Clear filters | Each change resets page to 1; sort allow-list enforced client-side (`ORDER_SORTS`) |
| Select-all + per-row checkboxes | Header checkbox toggles page selection; selection enables bulk bar |
| Bulk bar: Confirm selected / Cancel selected / Add tag selected / Clear | Each opens its confirm/tag modal; bulk runs `POST /orders/bulk`, shows per-order results banner with Close |
| Bulk confirm/cancel modals: Cancel / Confirm | Confirm runs mutation; spinner; results banner afterwards |
| Bulk add-tag modal: tag input + Cancel/Confirm | As above with tag param |
| Row: View (ghost sm) | → `/orders/:id` |
| Import modal: file input, store select, default-source select, Download template, Upload; job progress (counts) + Reprocess | Upload starts import job; polls every 2 s until terminal; Reprocess re-runs failed job |
| Duplicates table: per-row resolve buttons (keep/merge actions — verify labels in QA) | Resolves duplicate pair; invalidates orders query |
| Pagination | Prev/next |

**Missing interaction (D1):** there is no "Create order" button anywhere on this page or elsewhere.

### 2.6 OrderDetail (`OrderDetail.jsx`) — B9 I6 T3 M2 Tb1

| Element | Expected behaviour |
|---|---|
| Back link → `/orders` | Navigates back |
| Edit button (only for new/pending_confirmation/confirmed) | Opens edit modal |
| Transition buttons (one per allowed next state; Cancel = destructive) | Opens transition confirm modal; `delivered` requires Manager+ and a note |
| Transition modal: note textarea + Cancel/Confirm | Confirms transition; note required for delivered (server 400 otherwise); error banner |
| Edit modal: name/phone/city/address/notes/tags + per-item quantity inputs + Cancel/Save changes | PATCH order; error banner; spinner |
| Add-note form: textarea + submit (sm) | Posts note; success notice; spinner |
| Events pagination | Prev/next through history pages |
| `OrderAiPanel`: risk check button; message-suggestion intent select + generate + copy/apply buttons | Calls AI endpoints; results labelled with `AiModeBadge`; read-only until applied (verify apply behaviour in QA) |

### 2.7 Finance (`Finance.jsx`) — B13 b1 S5 I11 M2 Tb5

| Element | Expected behaviour |
|---|---|
| Date range inputs (start/end) | Shared by all tabs; refetch on change |
| Tabs: Profit / Expenses / Ledger / Settings (`role="tablist"`) | Switch tab (local state only, not in URL) |
| Profit tab: Retry buttons on error states; per-order table rows expand to a `ProfitBreakdown` (Show/Hide breakdown toggle button, `aria-expanded`); `ProfitBreakdown` expand toggles | Expand/collapse breakdown rows |
| Expenses tab: "Add expense" (lg) → modal; per-row edit/delete | Edit → modal prefilled; delete → immediate `DELETE` (no confirm modal observed — QA to verify) |
| Expense modal: date/category/amount/campaign/order/note + Cancel/Save | Creates/updates expense; spinner |
| Ledger tab: "Export ledger (CSV)" (outline) | Downloads CSV for current range; disabled while exporting |
| Settings tab: ads-allocation select, cost inputs, fee inputs, Save | Saves finance settings; read-only (disabled inputs) for non-managers; Save disabled unless dirty (verify) |

### 2.8 Reconciliation (`Reconciliation.jsx`) — B7 S2 I7 M1 Tb5

| Element | Expected behaviour |
|---|---|
| Filters: start/end date, carrier select | Refetch reconciliation + payouts; resets payout page |
| Retry button on error | Refetches reconciliation query |
| "Record carrier payout" (lg, ×2: header + empty state) | Opens payout modal |
| Payout modal: carrier select (auto-fills carrier name), date, carrier-name, reference, total MAD, order checkboxes (scrollable list), Cancel / Create | Create **disabled until selected-order sums match total**; creates payout + invalidates reconciliation/payouts/unsettled/profit |
| Payout row: expand/collapse button (`aria-expanded`) | Toggles detail row (allocation lines table) |
| "Mark disputed" (outline sm, in expanded row) | Sets payout status disputed; invalidates queries |
| Payouts pagination | Prev/next |

### 2.9 Analytics (`Analytics.jsx`) — B2 S1 I3 Tb5

| Element | Expected behaviour |
|---|---|
| Date range inputs + group-by select (day/week/month) | Refetch all charts/tables |
| Retry button (combined error state) | Refetches revenue + orders + profit queries |
| Charts (Recharts, `ResponsiveContainer`): revenue ComposedChart, orders stacked BarChart, cost PieChart | Hover tooltips + legend; empty state when no data (no chart rendered) |
| Natural-language ask: question input + Ask button (disabled when empty or pending) | Posts question; answer card with mode badge |
| `AnalyticsAiPanel`: summary/explain buttons | As Dashboard AI panel (with range) |

### 2.10 Integrations (`Integrations.jsx`) — B17 S1 I2 M2 Tb1

| Element | Expected behaviour |
|---|---|
| Per-provider card: Connect (sm) | Opens connect modal with dynamic fields |
| Connect modal: provider fields (text/secret inputs) + Cancel/Connect | Connects provider; spinner; invalidates list |
| Per-provider card (connected): Disconnect (outline sm) → confirm modal (Cancel/Disconnect destructive); Health check (outline sm, spinner text "Checking…"); Sync (outline sm, "Syncing…"); Logs toggle (outline sm, `aria-expanded`) | As labelled; health/sync show result inline (verify copy in QA) |
| Sendit card: webhook-URL read-only input + Copy button (Check icon + "Copied" after copy; disabled without URL); test-mode checkbox | Copies webhook URL via clipboard (error state if clipboard fails); toggling test mode PATCHes integration |
| Logs panel: table + pagination + Retry on error; Close button | Per-provider logs, page 20 |
| Jobs section: status select + Refresh (outline sm) + jobs table + pagination | Filters/refreshes background-job list |

**Missing interactions (D2):** no WhatsApp send button/form anywhere; no templates or messages browser UI.

### 2.11 Shipping (`Shipping.jsx`) — B12 S4 I4 M2 Tb1

| Element | Expected behaviour |
|---|---|
| "Create shipment" button | Opens create modal |
| Filters: carrier select, status select | Filter list; reset page on change |
| Row: Details (outline sm) | Opens detail modal |
| Create modal: order select (ready-to-ship orders only), carrier select, Cancel/Create (disabled without order) | Creates shipment; spinner |
| Detail modal: Sync shipment (outline sm, "Syncing…" while pending); Cancel shipment (outline sm) → inline reason form (textarea + destructive confirm); Close | Sync refetches shipment; cancel posts reason |
| Tracking timeline | Read-only |

**Missing interactions (D3):** no district picker, no rates lookup, no test-parcel button (commented OPEN GAP in code).

### 2.12 Automation (`Automation.jsx`) — B15 b1 S7 I12 M3 Tb2

| Element | Expected behaviour |
|---|---|
| "Seed starter templates" (outline) | Seeds idempotent starter rules; result banner (created/skipped/failed counts + per-failure errors) |
| "Create rule" | Opens rule form modal (blank) |
| Rule form modal: name input, trigger select, conditions builder (Add condition; per-row field/operator/value selects + remove ×), actions builder (Add action; per-row action-type select + type-specific fields + remove ×), Cancel/Save | Creates or updates rule; validation errors inline; saving disables submit |
| Rules table: name (text button → detail modal), enabled toggle (switch — verify control type in QA), Edit (row action), Delete (row action) | Toggle PATCHes `enabled`; Edit opens form modal prefilled; Delete removes rule (confirm flow not verified — QA to check whether a confirm step exists) |
| Filters: trigger select, enabled select | Filter rules; reset page |
| Rule detail modal: rule summary + runs table (20/page) | Read-only |
| Tasks: inline create-task form (title input + Create task, disabled when empty); status filter select; per-row Mark done button | Creates task; marks done; invalidates tasks query |
| Pagination (rules) | Prev/next |

### 2.13 Returns (`Returns.jsx`) — B10 b2 S3 I3 T1 M2 Tb1

| Element | Expected behaviour |
|---|---|
| "Request return" button | Opens request modal |
| Filters: status select, reason select | Filter list; reset page |
| Row: order number (text button) | Opens detail panel inline below the list |
| Request modal: order search input + Search button; search results (click to pick); per-item quantity inputs; reason select; restock checkbox; note textarea; Cancel / Create return | Creates return; search uses `GET /orders?search=` (limit 10); submit disabled while pending |
| Detail panel: Approve / Reject / Receive / Refund / Exchange buttons (gated by status; all disabled while any action pending); note input for reject/receive | Each posts its transition; detail + list invalidate |

### 2.14 Members / team (`Members.jsx`) — B9 S2 I2 M2 Tb1

| Element | Expected behaviour |
|---|---|
| "Invite member" button | Opens invite modal |
| `FilterBar` search | Filters members |
| Row: role `Select` (inline in table) | **Fires immediately on change** — PATCH role, no save/confirm step |
| Row: Remove (ghost sm, red) | Opens remove-confirm modal |
| Invite modal: email + role select + Cancel/Invite; success state shows invite link + Copy button | Invites member; copy copies link (copied state) |
| Remove modal: Cancel / Remove (destructive) | Removes member; spinner |
| Pagination | Prev/next |

### 2.15 Billing (`Billing.jsx`) — B2 S2 I1 T1

| Element | Expected behaviour |
|---|---|
| Plan cards: "Switch to <plan>" button per plan | Disabled unless owner or while switching; posts plan change; shows "Updating…" while pending |
| Feedback form: category select, rating select (1–5 / none), message textarea (required), page input, Submit (disabled when message empty or pending) | Submits pilot feedback; success state; form resets |
| Feedback list (owner/admin, first 5) | Read-only |

### 2.16 Settings (`Settings.jsx`) — B1 S3 I1

| Element | Expected behaviour |
|---|---|
| Save changes button (owner only) | Disabled unless form dirty or submitting; PATCH workspace; success banner |
| Currency select | **Disabled (locked)** — read-only by design |
| Timezone / language selects | Editable by owner; disabled for others |
| Danger zone | No interactive element — heading + hint text only |

### 2.17 Shell / global

| Element | Expected behaviour |
|---|---|
| Sidebar nav links (14, role-filtered) | `NavLink`; active state brand highlight; mobile tap closes drawer |
| Sidebar collapse toggle | Collapses/expands desktop sidebar |
| Header hamburger (`lg:hidden`) | Opens mobile drawer |
| Workspace switcher options | Switch workspace → invalidates all queries (no data leak across tenants) |
| Language switcher options | Switches locale immediately; persists `cco.locale`; sets `dir` (RTL for ar) |
| User menu → Log out | Logs out (best-effort server call), clears state, → `/login` |
| Global 401 handling | After refresh-once, a 401 from any data call clears the session and the guard routes to `/login` (see `services/api.js`, `contexts/AuthContext.jsx`) |
| Route guards | Logged-out → `/login` (with `from`); logged-in on public route → `/`; no-workspace user → `/onboarding`; unknown path → `/` (no 404) |

## 3. Animation + responsive inventory

### 3.1 Animations (`apps/client/src/index.css`, 85 lines)

| Token | Definition | Used by |
|---|---|---|
| `@keyframes rise` + `.animate-rise` (0.35s ease-out, translateY 8px → 0) | Entrance | `AuthLayout` card, `App.jsx` `PageFallback` |
| `.page-enter` (rise 0.25s) | Page transition | `AppShell` — re-applied per pathname change (`key={location.pathname}`) |
| `@keyframes pop` + `.animate-pop` (0.15s, scale 0.96 → 1, origin top-right) | Dropdown/modal entrance | `Modal` panel, header dropdowns |
| `@keyframes fade` + `.animate-fade` (0.2s) | Backdrop fade | `Modal` backdrop, mobile nav drawer backdrop |
| `animate-pulse` (Tailwind) | Loading shimmer | `Skeleton` |
| `animate-spin` (Tailwind) | Spinner | `Spinner` (Loader2) |
| `transition-all duration-200` | Layout | `AppShell` content padding, `Sidebar` width |
| `transition-colors` | Hover states | `TableRow`, nav links |
| `active:scale-[0.98]` | Press feedback | `Button` |
| `scroll-behavior: smooth` | — | `html` |
| `prefers-reduced-motion: reduce` | Media query zeroes all animation/transition durations (0.01ms) and smooth scrolling | Global — **preserve in redesign** |

No other animation libraries. No page-level scroll animations, no skeleton shimmer beyond `Skeleton`, no chart animations configured explicitly (Recharts defaults apply — QA to observe).

### 3.2 Responsive inventory

- **Breakpoints used** (grep over pages+components): `sm:` 56, `md:` 6, `lg:` 21, `xl:` 3. Tailwind defaults (640/768/1024/1280). No custom breakpoints in `tailwind.config.js`.
- **Key responsive behaviours:** sidebar hidden < `lg` (drawer instead); grids collapse (`sm:grid-cols-2 lg:grid-cols-4` KPI cards; `lg:grid-cols-2` detail grids); register/onboarding 3-col grids → 1 col; filter rows wrap (`flex-wrap`); tabs scroll horizontally (`overflow-x-auto`); `Modal` bottom-sheet < `sm`; header controls shrink (`h-11` → `sm:h-9`); user name hidden < `md`; language label hidden < `sm`; workspace name truncated (`max-w-36 sm:max-w-56`); main content `max-w-7xl px-4 lg:px-8`.
- **Touch targets:** `Button` md `h-9` (36px), sm `h-8` (32px), lg `h-11` (44px); header buttons `h-11` on phones / `h-9` from `sm`; modal close `min-h-11 min-w-11`; inputs/selects `h-9` (36px). **Small buttons (`h-8`, 32px) and table row actions are below the 44px WCAG 2.2 AA target** — notably pagination prev/next, ghost row actions (Edit/View/Delete), and tag-remove × buttons. QA should measure real tap targets on a phone.
- **Tables' mobile strategy:** horizontal scroll only (`Table.jsx` `overflow-x-auto` wrapper). No stacked/card layout, no column hiding, no sticky first column. Wide tables (Orders 9 cols, Shipping 8, Products 6) will scroll on phones.
- **RTL:** `dir` set on `<html>`; classes use logical properties (`ms-`, `me-`, `ps-`, `pe-`, `start-`, `end-`, `rtl:rotate-180` on chevrons/arrows). `dir="ltr"` forced on emails, phone numbers, SKUs, order numbers, money values.
- **Dark mode:** full `dark:` variants exist but no toggle wires the `dark` class (see PAGE_INVENTORY §6.1) — QA to confirm dark is unreachable.

## 4. Form inventory (all forms, for the redesign)

Every form uses react-hook-form + zod, `noValidate`, inline field errors + `role="alert"` server banner, submit spinner + disabled while submitting. Full list:

| Form | Page | Fields | Validation notes |
|---|---|---|---|
| Login | Login | email, password | required, email format |
| Register | Register | name, email, workspace name, password, confirm, currency, timezone, language | password ≥ 8 + letter + digit; match |
| Forgot password | ForgotPassword | email | required, email format |
| Reset password | ResetPassword | new password, confirm | same strength + match |
| Onboarding step 1 / 2 | Onboarding | workspace name/currency/timezone/language; store name/source | name ≥ 2 |
| Create store | Dashboard | name, source | name ≥ 2 |
| Create/edit product | Products | name, description, category, status, variants[] (sku, colour, size, price, cost, stock) | sku + price required per variant |
| Add/edit variant | Products (inline) | sku, colour, size, price, cost, stock | — |
| Adjust stock | Products (modal) | quantity, reason | + history table |
| Create customer | Customers | name, phone, city, tags, address, notes | name + phone required |
| Edit customer | Customers (modal) | name, phone, city, address, tags, notes | — |
| Order edit | OrderDetail (modal) | customer name/phone/city/address, notes, tags, items[].quantity | — |
| Transition confirm | OrderDetail (modal) | note | required for `delivered` |
| Add note (order) | OrderDetail (inline) | text | — |
| Add note (customer) | Customers (modal) | text | — |
| Expense add/edit | Finance (modal) | date, category, amount MAD, campaign ref, order, note | amount must parse to centimes |
| Finance settings | Finance (tab) | ads allocation, packaging/outbound/return defaults, fee flat, fee % | MAD inputs validated via `madToMinor` |
| Record payout | Reconciliation (modal) | carrier, payout date, carrier name, reference, total MAD, order checkboxes | submit gated on sums-match |
| Connect provider | Integrations (modal) | dynamic per provider (text/secret) | required per catalog |
| Create shipment | Shipping (modal) | order, carrier | order required |
| Cancel shipment | Shipping (modal) | reason | — |
| Create/edit rule | Automation (modal) | name, trigger, conditions[], actions[] | dynamic builders |
| Create task | Automation (inline) | title | non-empty to enable submit |
| Request return | Returns (modal) | order search, items[].qty, reason, restock, note | order must be picked |
| Invite member | Members (modal) | email, role | email format |
| Pilot feedback | Billing (inline) | category, rating, message, page | message required |
| Workspace settings | Settings | name, currency (locked), timezone, language | name ≥ 2 |

**No form in the app uses:** password visibility toggle, remember-me, file drag-and-drop (CSV import is a plain file input), rich text, date pickers (native `type="date"` only), multi-select, autocomplete/combobox, or stepper/wizard beyond Onboarding's 2 steps.

## 5. Frontend test inventory

### 5.1 Client unit/component tests — **none exist**

- No `*.test.*` / `*.spec.*` under `apps/client` (excluding `node_modules`). No test runner in `apps/client/package.json` (scripts: `build`, `dev`, `lint`, `preview` only). No testing library installed.
- What covers the client instead: `npm run build` (Vite) + `npm run lint` (ESLint) — both passed in the prior audit (build 29.21 s, lint clean).

### 5.2 Playwright E2E (`e2e/`, @playwright/test 1.49)

- `e2e/playwright.config.mjs`: baseURL `http://localhost:5173` (vite preview of the production build), serial, 1 worker, 0 retries, trace/screenshot/video retain-on-failure, 120 s test timeout.
- `e2e/global-setup.mjs` / `global-teardown.mjs`: starts a throwaway local mongod (mongodb-memory-server, own dbpath under `e2e/.staging`, never live Atlas) + the real API server on :5000 + vite preview on :5173; state shared via `e2e/.staging/state.json`.
- `e2e/package.json`: scripts `test` / `test:report` only.
- Specs (4 tests total):
  - `tests/auth.spec.mjs` (34 lines): login/logout round-trip; wrong password rejected; logged-out user redirected to `/login`.
  - `tests/journey.spec.mjs` (95 lines): critical journey — signup → CSV import → deliver → reconcile → profit report.
  - `tests/isolation.spec.mjs` (56 lines): second workspace cannot see first workspace's data (UI + API).
  - `tests/helpers.mjs` (141 lines): shared setup/helpers.
- **Coverage gaps (E2E):** no test for any page other than the journey path (no Products/Customers/Finance-tabs/Integrations/Shipping/Automation/Returns/Billing/Members/Settings coverage); no test for modals, filters, pagination, bulk actions, duplicates, payouts, AI panels, i18n/RTL, dark mode, responsive widths, or the 401/session-expiry flow. Per the prior audit, Phase 6 gate ran 4/4 E2E passing.

### 5.3 Server tests relevant to the frontend (context only)

- `apps/server/tests/` — 31 test files, 345 tests (per prior audit clean re-run 2026-12-10: 345/345 pass), incl. `cookie-policy.test.js` (7/7, the auth-cookie fix), `orders-lifecycle`, `csv-import`, `reconciliation`, `phase5-ai/analytics/automation/returns`, `security-review`, `pdpa`. These test the API the UI calls, not the UI itself. `apps/server/tests/helpers.js` / `finance-helpers.js` / `phase2-helpers.js` are shared helpers, not tests.

## 6. QA handoff — what live testing must settle

1. **Modal:** does Escape close it? Is there a focus trap? Does focus return on close? Tall forms on 390px (record-payout modal with order list) — is submit reachable?
2. **Dark mode:** is it reachable at all? If not, decide: wire a toggle or remove dead `dark:` styles.
3. **Touch targets:** measure real tap sizes on phone for `h-8` row actions, pagination buttons, tag ×, toggle switches.
4. **Tables on 390px:** horizontal scroll usability per table; any clipped content or unreachable actions.
5. **Tabs:** Finance tabs + Orders list/duplicates are local-state only — confirm no deep-linking and whether refresh resets them (expected: yes).
6. **Members role select:** confirm immediate PATCH on change with no confirm step (and what happens on failure — does it revert?).
7. **Finance expense delete:** confirm whether a confirm step exists (none found in code).
8. **Automation rule delete:** confirm whether a confirm step exists.
9. **Settings Save:** confirm disabled-until-dirty behaviour and the success banner.
10. **Payout sums-match gate:** confirm submit stays disabled until selected orders sum to the total, and the behaviour when the total is edited after selection.
11. **Import modal:** confirm 2 s polling progress UI, error-row display, and Reprocess behaviour with a real file.
12. **AI panels:** confirm risk/summary/explain/suggest rendering, mode badges (Deterministic vs Mock LLM), and the "apply suggestion" path on OrderDetail.
13. **Charts:** confirm Recharts render, tooltips, empty states, and responsiveness (fixed-height containers on small screens).
14. **RTL (ar):** confirm layout mirroring, `dir="ltr"` islands (phone/SKU/money), and the `rtl:rotate-180` chevrons.
15. **i18n:** spot-check fr/ar for untranslated keys (fallback returns the raw key — visible as `section.key` text).
16. **Reduced motion:** confirm animations honour `prefers-reduced-motion`.
17. **404:** confirm unknown URL redirects to `/` with no error page.
18. **Role gating in browser:** confirm nav items hide per role and forbidden `EmptyState`s render for Viewer/Operator on Manager+ pages.
19. **Duplicate resolution:** confirm the resolve actions/labels (not fully extracted here).
20. **Billing plan switch:** confirm owner-only enablement and the "Updating…" state.
