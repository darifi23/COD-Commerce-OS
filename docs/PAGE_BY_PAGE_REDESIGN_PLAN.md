# Page-by-Page Redesign Plan — COD Commerce OS

- **Date:** 2026-12-11. **Status:** plan only — no code changed by this plan. Builds on `docs/UX_AUDIT.md` (UX-01–UX-29, all fixed in `961b52c`), `docs/DESIGN_IMPROVEMENTS.md`, `docs/PAGE_INVENTORY.md`, `docs/INTERACTION_INVENTORY.md`, and the comprehensive diagnosis `docs/COMPLETE_UI_UX_AUDIT.md` (findings DIAG-01–DIAG-46).
- **What this plan is:** the visual/structural unification pass *after* the premium redesign. The redesign fixed behaviour (dark mode, Escape, URL sync, debounce, contrast, skeletons, 404, skip link). This plan fixes **consistency**: every page using the same primitives, the same header/footer/modal anatomy, the same filter/table/empty patterns — so the app stops looking like 20 pages that happen to share a sidebar.
- **Non-negotiables:** preserve all approved content and business logic; no content rewrites; no feature removals; no new features. Every string stays behind its existing i18n key unless a key is added in all three locales. Role gating (`lib/permissions.js`, nav `minRole`) is unchanged on every page.
- **Out of scope for this redesign (known product gaps, not design fixes):** D1 no manual order-create UI (`orderService.create` has no call site — a new feature, needs its own decision); D2 no WhatsApp-send UI; D3 no Sendit district picker / test-parcel UI; D8 free-text Sendit pickup fields; the Billing "manual" provider note and the static invoices empty state (`billing.getInvoices` is never called — a data/backend gap, not a visual one); the Settings danger zone (heading + hint, no delete action — a product decision, not a visual one); the Dashboard "Coming soon" card copy (placeholder with no linked feature — needs a product decision on what it promises). These are recorded here so they are not mistaken for redesign work.

## 0. Shared entry — app shell, header, sidebar (applies to all 20 pages)

- **Stays unchanged:** `AppShell.jsx` structure (sidebar + sticky `h-14` header + `max-w-7xl` main, `pt-6 pb-16`), skip link (first Tab stop, `focus:bg-brand-700`), scroll-to-top + per-route `document.title` from `ROUTE_TITLES`, `page-enter` animation, sidebar collapse (`w-64` ↔ `w-16`, icon-only with `title` tooltips), 14 `NAV_ITEMS` with role filtering, header `WorkspaceSwitcher` + `LanguageSwitcher` + `UserMenu` (with the compact theme control).
- **Necessary corrections:** (a) **the Modal root cause (DIAG-01): remove the `.page-enter` containing block** — drop the `both` fill / clear the transform after the animation, or portal the Modal to `document.body`. This is a shell-level fix and its regression gate covers every page's modals. (b) sidebar collapse toggle: its `aria-label` is a hardcoded English string ('Expand/Collapse navigation') while every other label is translated — move it to i18n keys (small, necessary for FR/AR parity). (c) `.focus-ring` on the Sidebar collapse toggle and Header hamburger (DIAG-21).
- **Redesigned (optional):** collapsed sidebar — add a 4px brand-700 active indicator bar on the active icon (currently only the `bg-brand-50` wash shows, which disappears when collapsed to `justify-center px-0`); header — give the sticky header the same `border-b` + blur treatment in both themes (already present) and reserve a slot for a future global search (no search is built in this round).
- **Resized / repositioned:** nothing. **Removed visually:** nothing.
- **Shared components reused:** `Sidebar`, `Header`, `ErrorBoundary`, `Skeleton` fallbacks.

## 1. Dashboard (`/dashboard`, `Dashboard.jsx`, 339 lines)

- **Stays:** welcome `h1` + subtitle; 4 info cards (`sm:grid-cols-2 lg:grid-cols-4`); Finance KPI row (Manager+, only when `kpis` returned); `AnalyticsAiPanel`; two-col `lg:grid-cols-2` next-steps / "Coming soon" layout; store-create modal fields.
- **Necessary corrections:** DIAG-29 — negative money format ("-MAD 210.00" → "MAD -210.00") in the Finance KPI row; DIAG-14 — `text-brand-600` icons (8×) → `brand-700` or documented icon use; DIAG-17 — raw `text-lg font-semibold dark:text-white` h2 → `.section-title`; the 8 `CardTitle className="text-sm"` overrides → `CardTitle size="sm"`.
- **Redesigned (optional):** (a) the four info cards currently use four different icon treatments — standardise on one: `h-10 w-10 rounded-lg bg-brand-50 text-brand-600` icon chip (the Integrations pattern) for Workspace/User/Members/Stores, replacing the bare `h-4 w-4 text-brand-600` icons; (b) the Finance KPI row: give each KPI the shared `KpiCard` anatomy (DIAG-27) and put the "View finance" link in the card header, not floating below; (c) "Next steps" rows: give every row the shared `.focus-ring` (already done for step rows) and a consistent trailing chevron.
- **Repositioned:** "Create first store" moves from inside the "Coming soon" `EmptyState` to a primary button in the next-steps card header as well (kept in both places is the current duplication — the plan keeps the empty-state action and removes the *second* identical action only if Waha agrees it reads as duplication; default: keep both, they serve different moments).
- **Removed visually:** nothing (the "Coming soon" card stays until its product decision — see scope note).
- **Interactions improved:** none behavioural; store modal inherits the fixed Modal header/footer.

## 2. Orders (`/orders`, `Orders.jsx`, 863 lines)

- **Stays:** Import CSV / Export CSV header actions (Manager+); List / Duplicates tabs (full tab pattern with `aria-controls`/`tabpanel`/arrow keys, URL-synced via `useListParams`); filter card contents (search, status, payment, sort, city, store, source, shipping, date range, Clear filters); bulk bar; table columns; pagination; import modal job polling (2s, counts, Reprocess).
- **Necessary corrections:** DIAG-25 — subtitle jargon ("COD amounts are stored in centimes…") rewritten in merchant language, and the empty state stops promising manual creation ("Orders imported from CSV will appear here"); DIAG-45 — filters collapse behind a "Filters" disclosure on phones; DIAG-46 — Import CSV modal drops the duplicated "No file chosen" hint line; DIAG-03 — tabs move onto the shared `Tabs` primitive (Orders' own implementation is the good one — Finance is the one that changes).
- **Redesigned (optional):** (a) the filter card is the app's widest hand-rolled filter row (8 controls) — restyle it as the canonical `FilterCard`: `Card` + `FilterBar` for search + labelled selects in a `grid gap-3 sm:grid-cols-2 lg:grid-cols-4`, with the date pair + Clear filters in a footer row, so it matches Products/Customers instead of looking bespoke; (b) bulk bar: restyle from a floating row into a `sticky` bar under the header with the selected-count as a `Badge` (same treatment as the Duplicates count badge); (c) status/payment/shipping badges: already `StatusBadge` — audit that every value in the 11-state lifecycle maps to exactly one variant (no two statuses sharing a colour that merchants must distinguish at a glance, e.g. `confirmed` vs `ready_to_ship`).
- **Resized:** filter selects keep `h-9`; bulk-bar buttons keep 44px on phones.
- **Removed visually:** the per-row "View order" button is already removed (UX-26) — the order-number link is the single row action; do not re-add it.
- **Shared components reused:** `FilterBar`, `Table`, `Pagination`, `Modal` (+ `ModalFooter`), `Skeleton` rows (already), `EmptyState` with distinct import `aria-label`.
- **Interactions improved:** none behavioural — deep-linking a filtered view (`?status=delivered`) already survives refresh.

## 3. Order detail (`/orders/:id`, `OrderDetail.jsx`, 627 lines)

- **Stays:** back-to-orders link; header (order number LTR + status/payment/shipping/settlement/tag badges + Edit when editable); transition buttons from `ALLOWED_TRANSITIONS` (cancelled destructive, delivered Manager+ with required note); two-col customer/totals grid; items table; history table + pagination; add-note form; `OrderAiPanel`.
- **Necessary corrections:** DIAG-28 — the three header pills get labels ("Status: Delivered", "Payment: Collected", "Shipping: Delivered"); DIAG-29 — negative-zero discount ("–MAD 0.00" → "MAD 0.00"); DIAG-31 — page root `space-y-4` → `space-y-6`; DIAG-14 — `text-brand-600` icon → `brand-700`.
- **Redesigned (optional):** (a) transition buttons: group them in a single `Card` with a section `h2` ("Change status") and lay them out as a wrapping row of `outline` buttons with the destructive Cancel visually separated to the end (today they read as an undifferentiated row); (b) the totals card: right-align money values and use the new `font-mono` token for the order number/SKU column in the items table; (c) history: collapse the events table's `created` column into a relative-time caption under the event on phones (table still scrolls horizontally — no stacked layout in this round).
- **Repositioned:** the add-note form moves directly under the history card (it is the action merchants take *after* reading history) — currently it sits between items and history; content and fields unchanged.
- **Removed visually:** nothing.
- **Shared components reused:** `Modal` (+ footer) for transition/edit, `Badge`/`StatusBadge`, `ProfitBreakdown` style expanders where used.
- **Interactions improved:** `OrderAiPanel` inherits the AI-unavailable neutral state (no 429 noise on free plan).

## 4. Customers (`/customers`, `Customers.jsx`, 604 lines)

- **Stays:** `FilterBar` (search + tag + return-rate band); table (name, phone, city, tags, total orders, delivered revenue, return rate, View); create modal; detail modal (`max-w-2xl`) with edit form, tag chips, add-tag, notes, recent orders.
- **Necessary corrections:** DIAG-01 — the "New customer" modal is broken the same way as "New product" (panel top −82 @1280, first visible field "Phone") and is fixed by the same shared change; DIAG-42 — name cell `whitespace-nowrap` at 390 (name + "Last order" meta stop stacking into 4 lines); DIAG-32 — row-action icons `h-3.5` → `h-4`.
- **Redesigned (optional):** (a) detail modal: split its long single scroll into the Modal body with a sticky sub-header for the customer name/phone (so the merchant never loses *whose* record they are editing while scrolling notes); (b) tag chips: standardise on `Badge` `default` + an `X` icon-button with `aria-label` (today they are hand-rolled chips — same look, shared primitive); (c) return-rate band: render the % as a `Badge` (success <10%, warning 10–25%, danger >25% — thresholds to be confirmed with Waha, not invented here; if unconfirmed, keep plain text).
- **Repositioned:** the "recent orders" list moves above the notes form in the detail modal (orders are read first, notes second).
- **Removed visually:** nothing. **Note:** `customerService.merge` has no UI — out of scope (new feature).
- **Shared components reused:** `FilterBar`, `Table`, `Pagination`, `Modal`, `Badge`, `Skeleton`.

## 5. Products (`/products`, `Products.jsx`, 1,008 lines — largest page)

- **Stays:** header + "Create product" (Manager+); low-stock banner card; `FilterBar`; table (name, variants, stock, price, status, Edit/Performance/Delete); pagination; all five modals' fields and gating (create/edit Manager+, delete Owner/Admin).
- **Necessary corrections (the headline of this plan):** (a) **"New product" modal — fix the root cause (DIAG-01) and rebuild on the new Modal anatomy (Design System §7).** Fixed header (title + X) + scrollable body + fixed `ModalFooter` (Cancel/Create). On open, body `scrollTop = 0`, focus on the dialog container. Regression gate at 1920px and 390px, with one and with three variant rows added. This is the only *necessary* visual correction on this page and the top priority of the whole plan. (b) Low-stock banner: keep, but give its list the same row treatment as the main table (today it is a plain `<ul>` — same content, shared row spacing) and its header the shared `CardHeader` padding (DIAG-16). (c) DIAG-22 — the `text-slate-400` orphan at `:932` gets a `dark:` variant; DIAG-14 — the `text-emerald-600` stock-delta one-off → `text-brand-700`/`text-red-600`; DIAG-32 — row icons `h-3.5` → `h-4`.
- **Redesigned (optional):** (a) variant rows in the create form: give each variant card a numbered `h3`-style header ("Variant 1", already present as `text-xs uppercase`) and a 2px `border-slate-200` card that matches `Card` radius (`rounded-lg` — already) — the change is only to align its padding (`p-3` → `p-4`) with `CardContent`; (b) Performance modal: replace its hand-rolled date inputs with the shared date-range pair pattern (same `min`/`max` + invalid hint as Orders); (c) stock-adjust modal: its history table is the one table still inside a modal without the shared `Table` wrapper — swap it in.
- **Resized:** create/edit modal stays `max-w-2xl`; variant grid stays `sm:grid-cols-3`.
- **Removed visually:** nothing (the in-page `VariantManager` stays in-page — it is not a route, and making it one is out of scope).
- **Shared components reused:** `FilterBar`, `Table`, `Pagination`, `Modal` (+ `ModalFooter`), `Skeleton`, `EmptyState`.
- **Interactions improved:** the modal fix itself; variant add/remove keeps `crypto.randomUUID()` ids (D7 fixed).

## 6. Finance (`/finance`, `Finance.jsx`, 949 lines)

- **Stays:** shared date-range inputs; four tabs (Profit / Expenses / Ledger / Settings, full tab pattern); Profit tab KPI cards + `ProfitBreakdown` (9 uses) + per-order/by-product/by-carrier tables; Expenses table + add/edit modal; Ledger table + CSV export; Settings form (ads allocation, packaging/outbound/return defaults, fee flat/%).
- **Necessary corrections:** DIAG-03 — tabs move onto the shared `Tabs` primitive (fixes the `aria-controls` bug and the 36px height; active tab stops wrapping at 390); DIAG-40 — meta line gets separators (· or |) or a definition-list layout; DIAG-29 — negative money format; DIAG-19 — the `green-50` success one-off → shared `Notice` success pair; DIAG-13 — same.
- **Redesigned (optional):** (a) the Profit tab is the densest page in the app — introduce a consistent section rhythm: every breakdown group gets a `Card` with `CardHeader` + `.section-title` (today some groups are bare headings above tables); (b) per-order expandable rows: standardise the Show/Hide toggle on the shared expander pattern used by `ProfitBreakdown` (same chevron, same `aria-expanded`); (c) Expenses tab: the delete action has no confirm step (QA note) — **visual** fix only: restyle it as a `ghost` destructive button with the same confirm modal every other delete in the app uses (the confirm modal itself is existing behaviour elsewhere; adding the step is a one-line consistency change, not a new feature — flag for Waha's approval since it adds a click).
- **Repositioned:** the date-range inputs move into a `FilterCard` at the top shared by all tabs (they already are shared state — only their container is restyled).
- **Resized:** KPI cards keep `sm:grid-cols-2 lg:grid-cols-4`; by-product/by-carrier tables stay in the `lg:grid-cols-2` grid with `min-w-0` (the Q2 defence-in-depth stays).
- **Removed visually:** nothing.
- **Shared components reused:** `Table`, `Pagination`, `Modal`, `ProfitBreakdown`, `Skeleton` (expenses), `EmptyState`.

## 7. Reconciliation (`/reconciliation`, `Reconciliation.jsx`, 778 lines)

- **Stays:** filter card (date range + carrier); per-carrier summary table; unsettled-orders table; exceptions table; payouts table with expandable allocation rows + "Mark disputed"; record-payout modal with the **sums-match gate** (submit disabled until selected-order sums equal the total).
- **Necessary corrections:** DIAG-26 — "Record carrier payout" comes back from `lg` (44px) to the standard `md` primary; DIAG-41 — carrier-less orders read "No carrier" instead of "—"; DIAG-27 — the three tables get a shared section header pattern (`.section-title` + count `Badge`).
- **Redesigned (optional):** (a) record-payout modal is the tallest modal in the app (scrollable `max-h-64` order-checkbox list) — first adopter of the fixed `ModalFooter` after Products, with a sticky summary line in the footer showing "Selected: X MAD / Total: Y MAD" next to the Create button, so the sums-match gate is visible without scrolling; (b) settlement badges: audit the badge map so `settled` vs `collected` vs `outstanding` are never the same variant on this page (the distinction "Delivered never means collected — only a matched CarrierPayout sets settled" is the product's core promise and must be visible at a glance).
- **Repositioned:** "Record carrier payout" stays in the header *and* the empty state (Q5 distinct labels already applied).
- **Removed visually:** nothing. **Note:** payout import (`finance.importPayouts`) has no UI — out of scope.
- **Shared components reused:** `Table`, `Pagination`, `Modal` (+ footer), `Badge`/`StatusBadge`.

## 8. Analytics (`/analytics`, `Analytics.jsx`, 676 lines)

- **Stays:** date range + group-by (day/week/month); three lazy-loaded charts (`AnalyticsCharts.jsx`, recharts in its own 452 KB chunk); delivery-performance and by-carrier tables; Advanced analytics (NL ask form + answer card with `AiModeBadge`, cohorts, by-city/by-product/by-carrier tables); `AnalyticsAiPanel`.
- **Necessary corrections:** DIAG-06 — 39px horizontal overflow at 390px: apply the Finance `contain-paint` / `min-w-0` treatment to the advanced/cohorts tables; DIAG-17 — raw `text-lg font-semibold dark:text-white` h2 → `.section-title`, `CardTitle className="text-sm"` → `size="sm"`; DIAG-14 — `text-brand-600` icon → `brand-700`.
- **Redesigned (optional):** (a) chart cards: standardise the card header (`.section-title` + date-range caption + a single "Retry" placement — today the combined Retry sits outside the cards); (b) empty states: when a chart has no data, render the shared `EmptyState` *inside* the fixed `h-72` chart container (today the chart is simply not rendered, so the card collapses — same height, stable layout); (c) NL ask: restyle the answer card as a `Card` with `AiModeBadge` in its header (already) and the question input as a full-width `Input` with the Ask button attached (same fields, tighter grouping); (d) KPI captions: move to the shared `KpiCard` pattern (DIAG-27) instead of the ÷ formulas no other page uses.
- **Resized:** chart wrappers stay `h-72`; do not resize charts in this round (fixed heights were a QA suspect, but no overflow was measured — resizing is a follow-up, not a redesign item).
- **Removed visually:** nothing.
- **Shared components reused:** `Table`, `Card`, `EmptyState`, `Skeleton` (chart Suspense fallback), `AiModeBadge`.

## 9. Automation (`/automation`, `Automation.jsx`, 904 lines)

- **Stays:** "Seed starter templates" + "Create rule"; rules table (name link → detail, trigger, enabled toggle, last run, run count, Edit/Delete); trigger + enabled filters; tasks section (inline create-task form, status filter, tasks table, Mark done); rule form modal (conditions/actions builders); rule-detail modal (summary + runs table).
- **Necessary corrections:** DIAG-05 — rule/task filters + pagination get `useListParams` URL sync (today a refresh wipes them); DIAG-20 — the enabled control is decided once (toggle or checkbox) and gets the shared `Checkbox` treatment; DIAG-39 — condition/action remove buttons get row-specific `aria-label`s; DIAG-38 — the `grid-cols-[1fr_1fr_1fr_auto]` builder rows become a shared `BuilderRow`.
- **Redesigned (optional):** (a) rule form modal is the most complex form in the app — restructure its *visual* grouping only: conditions and actions each become a bordered sub-card with a `.section-title`-scale heading and an "Add condition/action" `outline` button in the sub-card header (fields, order and builders unchanged); (b) rules table: the enabled toggle keeps its switch control but gets a visible "Enabled/Disabled" text label next to it (today the state is colour-only); (c) tasks section: promote it from a loose section below the rules into its own `Card` with a header, matching the rules table's card.
- **Repositioned:** "Seed starter templates" moves to the header's secondary-action slot next to "Create rule" (it already is there — the change is only to keep it `outline` while Create stays `default`, which is already the case; no move needed — recorded so it isn't "redesigned" by accident).
- **Removed visually:** nothing. **Note:** rule delete's confirm step was unverified in QA — if it has none, apply the Finance §6(c) shared confirm modal (same approval flag).
- **Shared components reused:** `Table`, `Pagination`, `Modal`, `Badge`.

## 10. Returns (`/returns`, `Returns.jsx`, 566 lines)

- **Stays:** "Request return" button; status + reason filters; table (order link, customer, reason, status, restock, created); in-page detail panel (not a route); request modal (`max-w-2xl`: order lookup with Search button, per-item quantities, reason, restock checkbox, note); detail actions gated by status (Approve / Reject / Receive / Refund / Exchange, all disabled while any action is pending).
- **Necessary corrections:** DIAG-05 — filters get URL sync + debounce where applicable; DIAG-20 — the restock checkbox gets the shared `Checkbox` (44px label, `accent-brand-700`).
- **Redesigned (optional):** (a) detail panel: give it a `Card` with a header row (return status `Badge` + order link + Close) so it reads as a panel, not as content that appeared below the list (today it has no card chrome); (b) request modal: the order-search results list gets the same row treatment as the Customers recent-orders list (name + phone + city, single click to pick); (c) restock yes/no renders as a `Badge` (success/outline) instead of plain text, matching the Members role-badge pattern.
- **Repositioned:** nothing (detail stays in-page; making `/returns/:id` a route is out of scope — it would change refresh/deep-link behaviour, which is a routing decision, not a visual one).
- **Removed visually:** nothing.
- **Shared components reused:** `Table`, `Pagination`, `Modal`, `Badge`, `EmptyState`.

## 11. Shipping (`/shipping`, `Shipping.jsx`, 658 lines)

- **Stays:** "Create shipment" button; carrier + status filters; table (order, carrier, tracking number mono, status, COD amount, created, updated, Details); create modal (ready-to-ship orders only, submit disabled without an order); detail modal (definition list, Sendit block, tracking timeline, Sync + Cancel with inline reason form).
- **Necessary corrections:** DIAG-25 — subtitle jargon ("never invented", "Search runs on the server…") rewritten in merchant language; DIAG-38 — the `-start-[21px]` timeline dot becomes a shared `Timeline` dot; the empty state adopts the shared `EmptyState` (icon + title + description + action) instead of a plain card.
- **Redesigned (optional):** (a) tracking number column: first adopter of the new `font-mono` token (Design System §2); (b) detail modal: restructure the definition list into a two-column `dl` with the same label/value rhythm as the OrderDetail customer card (today it is a looser list); the Sendit block becomes a bordered sub-card with its test-parcel badge; (c) tracking timeline: give each step the same dot-and-line treatment as the OrderDetail history (same content, shared visual language).
- **Repositioned:** Sync/Cancel move into the `ModalFooter` (Cancel shipment's inline reason form stays in the body, above the footer).
- **Removed visually:** nothing. **Note:** D3 (district picker, rates, test parcel) stays out of scope.
- **Shared components reused:** `Table`, `Pagination`, `Modal` (+ footer), `Badge`.

## 12. Integrations (`/integrations`, `Integrations.jsx`, 974 lines)

- **Stays:** provider cards for the six-entry `PROVIDER_CATALOG` (WhatsApp, Mock carrier, Sendit, YouCan, Shopify, Meta CAPI) with status badge + Connect/Disconnect/Health/Sync/Logs; Sendit webhook-URL copy field + test-mode checkbox; per-provider logs panel (shared `Table` now); jobs section (status filter + Refresh + table + pagination); connect/disconnect modals.
- **Necessary corrections:** DIAG-30 — equal-height cards with a pinned footer (`mt-auto`), `whitespace-nowrap` on status badges, one consistent place for per-provider notes; DIAG-26 — card actions come back from `sm` (32px) to `md` (36px); DIAG-05 — jobs filter + pagination get URL sync; DIAG-13 — the five `emerald-50` notices become the shared `Notice` success pair; DIAG-37 — forbidden state uses `common.forbiddenTitle/Hint`.
- **Redesigned (optional):** (a) provider cards: standardise the card anatomy — every card gets the same header (provider icon chip `h-10 w-10 rounded-lg bg-brand-50 text-brand-600` — the one deliberate brand-600 decorative use — + name + status `Badge`) and the same action row order (Connect/Disconnect, Health, Sync, Logs), so a connected and an unconnected card are the same shape; (b) the Sendit webhook row: restyle the read-only input + Copy button as the shared copy-field pattern used by the Members invite link (same button, same "Copied" state); (c) jobs table: error text truncates with a `title` tooltip (already truncated — add the tooltip so the full error is reachable without a new column).
- **Resized:** provider grid keeps its current columns; logs panel keeps `page 20`.
- **Removed visually:** nothing. **Note:** D2 (WhatsApp send UI, templates/messages browser) stays out of scope.
- **Shared components reused:** `Card`, `Table`, `Pagination`, `Modal`, `Badge`, `EmptyState`.

## 13. Team / Members (`/team`, `Members.jsx`, 315 lines)

- **Stays:** "Invite member" button; `FilterBar` search; table (name/email, role, joined, actions); invite modal (email + role, success state with invite link + Copy); remove-member confirm modal; inline role `Select` in the row (fires immediately on change).
- **Necessary corrections:** none open (UX-21 "invited by" slate-400 → slate-500 fixed; UX-27 copy-failure message + `execCommand` fallback added). DIAG-37 does not apply here (Members uses its own forbidden keys already).
- **Redesigned (optional):** (a) role column: render the `RoleBadge` next to the inline `Select` (the badge is the *current* role at a glance; the select is the *change* control — today only the select shows, so the role reads as a control, not as information); (b) invite success state: use the shared copy-field pattern (§12(b)) so Members and Integrations copy identically.
- **Repositioned:** nothing.
- **Removed visually:** nothing. **Caution:** the immediate-fire role select is existing behaviour — the redesign does not add a confirm/save step (that would change behaviour; flag separately if Waha wants it).
- **Shared components reused:** `FilterBar`, `Table`, `Pagination`, `Modal`, `Badge`/`RoleBadge`, `EmptyState`.

## 14. Settings (`/settings`, `Settings.jsx`, 164 lines)

- **Stays:** workspace form card (`max-w-2xl`: name, currency disabled + "locked" hint, timezone, language); read-only plan + role rows; Save (owner only, disabled unless dirty); `beforeunload` dirty guard; danger-zone heading + hint.
- **Necessary corrections:** DIAG-43 — the "Plan" row reads the plan from the billing subscription (as Billing does) or is dropped; it can never show a value today.
- **Redesigned (optional):** (a) add the theme card here (already added by the redesign — Light/Dark/System radios) and give it the same `Card` + `.section-title` anatomy as the workspace form card (today the two cards are siblings with slightly different header treatments — align them); (b) read-only plan/role rows: render them as a definition list matching the Shipping detail modal's `dl` rhythm (§11(b)), so read-only rows look the same everywhere.
- **Repositioned:** theme card moves directly under the workspace form card (it already is nearby — the plan only fixes the order: Workspace → Theme → Danger zone).
- **Removed visually:** nothing (danger zone stays a stub until its product decision).
- **Shared components reused:** `Card`, `FormField`, `Input`/`Select`.
- **Interactions improved:** none behavioural.

## 15. Billing (`/billing`, `Billing.jsx`, 306 lines)

- **Stays:** current-plan card with `UsageBar`s (orders/seats/stores used vs limit) + "manual" provider note; plans grid with Switch buttons (owner-only, "Updating…" while pending); invoices empty state; pilot-feedback form (category, rating, message required, page) + success state + previous-feedback list (owner/admin, first 5).
- **Necessary corrections:** DIAG-07 — usage bars distinguish "limit is 0 (feature off)" (grey/empty bar + neutral text) from "at/over limit" (red only when `used >= limit > 0`); DIAG-24 — "Prices are not set yet — they are Waha's decision." becomes "Prices are not set yet."; DIAG-12 — root `p-6` deleted; DIAG-34 — plan cards use `Card` with a `current` variant; DIAG-19 — price uses `formatMoney` instead of the hardcoded `` `${(priceMinor / 100).toFixed(2)} MAD` ``.
- **Redesigned (optional):** (a) plans grid: give every plan card the same anatomy — plan name (`.section-title` scale), price line ("not set yet" stays as copy), limits list, Switch button in a footer row — so the current plan reads as "this card, highlighted" (`border-brand-700` + a `Badge` "Current plan") rather than by position alone; (b) usage bars: standardise the bar track (`h-2 rounded-full bg-slate-100`, fill `bg-brand-700`, `bg-amber-500` above 80%, `bg-red-500` at/above 100% — thresholds are new visual rules, not new data); (c) feedback list: render each entry as a compact `Card` row with category `Badge` + rating, matching the Returns detail-row rhythm.
- **Repositioned:** invoices section moves below the plans grid (it already is below — no move; recorded to prevent a reorder).
- **Removed visually:** nothing.
- **Shared components reused:** `Card`, `Badge`, `EmptyState`, `FormField`.

## 16. Login (`/login`, `Login.jsx`, 74 lines) & Register (`/register`, `Register.jsx`, 137 lines)

- **Stays:** `AuthLayout` card (`max-w-md`, `animate-rise`, `shadow-card`, language switcher in header, tagline footer); Login: email + password, "Forgot password?" link, full-width `lg` submit with spinner, "No account? Create one"; Register: name, email, workspace name + hint, password + confirm (2-col), currency/timezone/language (3-col → 1-col on phones), zod rules (password ≥8 + letter + digit, match), server error banner.
- **Necessary corrections:** DIAG-24 — Register placeholders become neutral ("e.g. Yasmine El Fassi", "e.g. My Shop" instead of the founder's name and BaloBali).
- **Redesigned (optional):** (a) both pages: align the "switch" link row (Login's "Create one" / Register's "Log in here") into the same footer position under the card (today they sit in slightly different spots relative to the submit button); (b) Register: give the 3-col grid the same `gap-4` as every other form grid (it already uses `gap-4` — verify, don't change, in implementation); (c) password fields: **no** visibility toggle is added in this round (it would be a new interaction — recorded as a possible follow-up, not part of unification).
- **Resized / repositioned:** nothing.
- **Shared components reused:** `AuthLayout`, `Input`, `FormField`, `Button`.

## 17. Onboarding (`/onboarding`, `Onboarding.jsx`, 168 lines)

- **Stays:** step pills (1 Workspace, 2 Store); step 1 (workspace name, currency/timezone/language); step 2 (store name, source select mapped via `toStoreType`, Skip → dashboard, Create store); shared server-error banner.
- **Necessary corrections:** DIAG-17 — the raw `text-base` h2 → `.section-title`; DIAG-24 — the store placeholder "e.g. BaloBali website" becomes neutral.
- **Redesigned (optional):** (a) step pills: give them the shared `.focus-ring` and a completed-step check (the step-1 pill shows a check once step 2 is reached — same check icon as the auth success states, `CheckCircle2`); (b) wrap each step in the same `AuthLayout` card width as Login/Register (today Onboarding uses its own centred container — align the max-width so the three auth-adjacent pages feel like one flow).
- **Repositioned:** Skip moves into the `ModalFooter`-style footer row next to "Create store" (secondary left, primary right — today Skip sits beside submit already; the change is only the shared footer spacing `gap-2`).
- **Removed visually:** nothing.
- **Shared components reused:** `AuthLayout`, `FormField`, `Input`/`Select`, `Button`.

## 18. Auth-adjacent pages — Forgot password, Reset password, Accept invite (`ForgotPassword.jsx`, `ResetPassword.jsx`, `AcceptInvite.jsx`)

- **Stays:** all three use `AuthLayout`; Forgot: email form → success state (CheckCircle2 + "reset link sent" + back-to-login, never revealing whether the email exists); Reset: missing-token error state, form (new + confirm, same strength rules), done state; AcceptInvite: auto-accept on mount, pending/accepted/error states (410 expired, 404 invalid, 403 wrong email, 409 already used) + "Go to dashboard".
- **Necessary corrections:** none.
- **Redesigned (optional):** align the three success/error states on one pattern — centred `h-10 w-10` status icon (`CheckCircle2 text-brand-600` for success, matching Forgot/Reset) + title + description + single primary action — so the three pages are visually indistinguishable in structure.
- **Removed visually:** nothing.

## 19. 404 (`/404`, `NotFound.jsx`)

- **Stays:** real 404 page (replaces the silent `*` → `/` redirect, UX-19): centred `404` in `text-6xl font-bold text-brand-700`, `h1` title, description, "Go to dashboard" primary button; full-height `min-h-dvh` centred layout in both themes.
- **Necessary corrections:** DIAG-17 — the inline `text-2xl font-bold tracking-tight` duplication of `.page-title` becomes the shared class.
- **Redesigned (optional):** add the `AuthLayout`-style app-name header above the 404 numeral so a lost user sees the brand before the error (one line, same `text-base font-bold` as the sidebar header) — optional, needs no new copy.
- **Shared components reused:** `Button`.

## 3. Recommended implementation order

Foundations first; pages in the order that unblocks the most other pages. Effort: S = under half a day, M = half–1 day, L = 1–2 days (local work, no backend).

| # | Step | Effort | Depends on | Notes |
|---|---|---|---|---|
| 1 | Design-system tokens: `font-mono`, `shadow-modal`/`shadow-dropdown` names, invalid-input border, sidebar collapse `aria-label` i18n keys, `formatMoney` negative/`-0` fix, `formatPercent`, `dateLocale` helper | S | — | No visual change except the invalid border and money format; purely additive |
| 2 | **Modal root cause (DIAG-01)** — remove the `.page-enter` containing block (drop `both` fill / clear transform, or portal the Modal to `document.body`) | S | — | The headline fix; one shared change, every modal + backdrop fixed |
| 3 | **Modal restructure** (fixed header / scrollable body / `ModalFooter`) + `initialFocus` + `size` prop | M | 2 | Touches one component + every modal's footer markup |
| 4 | "New product" modal regression gate (1920px + 390px, 1 and 3 variant rows) + apply `ModalFooter` to Reconciliation payout modal (sticky sums line) | S | 3 | Proves steps 2–3 on the two tallest modals |
| 5 | Apply `ModalFooter` to the remaining modals (Orders import/bulk, Customers detail/create, OrderDetail transition/edit, Finance expense, Shipping create/detail, Automation rule/detail, Returns request, Members invite/remove, Integrations connect/disconnect, Dashboard store) | M | 3 | Mechanical; one page at a time, no field changes |
| 6 | Shell polish: collapsed-sidebar active indicator; header slot reserved (no search built); `.focus-ring` on the two shell buttons; UserMenu theme labels | S | — | Independent of 2–5 |
| 7 | Filter unification: Orders `FilterCard` + move Finance/Reconciliation/Shipping/Automation/Returns filter rows onto `FilterBar`/shared date-range pair; URL sync + debounce on Automation/Integrations (DIAG-05) | M | 1 | Orders first (widest), then the rest |
| 8 | Shared primitives: `Tabs` (fixes DIAG-03 incl. the `aria-controls` bug), `Notice`, `Checkbox`, `KpiCard`, `TableSkeleton`/`LoadingState`, `Menu` | M | 1 | Each is small; Tabs first (live a11y bug) |
| 9 | Table/badge audit: lifecycle badge-variant map check (Orders/Reconciliation), `Table` wrapper in the Products stock-history modal, `font-mono` on order numbers/SKUs/tracking, `min-w-0` everywhere, Analytics containment (DIAG-06) | S | 1 | No colour changes without Waha confirming thresholds |
| 10 | Copy pass: merchant-language subtitles + fixed Orders empty state (DIAG-25), neutral placeholders (DIAG-24), one verb per action type (DIAG-36), `common.forbiddenTitle/Hint` (DIAG-37), "No carrier" (DIAG-41) — all three locales | S | — | Copy only; needs Waha's eye on the new wording |
| 11 | Page-by-page card/header alignment, highest-traffic first: Orders → Products → Finance → Dashboard → OrderDetail | M | 3, 7, 8, 9 | The §1–§9 "optional" items, in that order |
| 12 | Remaining pages: Customers, Reconciliation, Analytics, Automation, Returns, Shipping, Integrations, Members, Settings, Billing | M | 11 | Same pattern; each page is small once the primitives exist |
| 13 | Auth pages + Onboarding + 404 alignment (shared footer position, step-pill check, 404 brand header) | S | 1 | Lowest traffic; last |
| 14 | Skeleton rows on the remaining list pages (Customers, Returns, Shipping, Members, Reconciliation, Automation) | S | 8 | Extends the UX-24 pattern; independent, can run parallel to 11–12 |
| 15 | Verification pass: Playwright qa-audit spec re-run (routes 36/36, interactions 21/21, responsive 65/65, a11y 3/3), i18n parity 1,192 keys, build + lint, dark-mode screenshots at 1280px + 390px, live-browser staging check by an agent with browser access | M | All above | No push until Waha approves (standing rule) |

## 4. Expected impact (top 10 changes, in plain language)

1. **The "New product" modal works.** Today Waha cannot see the modal's title, its close button, or the Product name field — on desktop and on his phone. After the fix the title and close button are always visible, the form scrolls underneath them, and Cancel/Create are always reachable. A merchant can create a product without guessing what the first field is.
2. **Every modal behaves the same way.** The same fix reaches the payout modal (whose order list is the tallest in the app), the import modal, the rule builder and the return form: header always visible, footer always reachable, Escape closes, focus comes back to the button that opened it. No more learning a different dialog on each page.
3. **Filters look and act like one system.** Orders' eight filters stop looking bespoke next to Products' tidy filter bar; a merchant who learns filtering on one page already knows it on the other eight list pages, and a filtered view can still be shared as a link — including on Automation and Integrations, where a refresh currently wipes it.
4. **Money status is readable at a glance.** Settled vs collected vs outstanding get distinct, consistent badges on Reconciliation and Orders — the merchant can see, without opening a row, which delivered COD is actually in the bank and which is still owed. That distinction is the product's core promise. And the Billing page stops telling a merchant with zero usage that they are over their limit.
5. **Tables stop jumping while they load.** Skeleton rows replace the centred spinner on the remaining list pages, so the table's shape is there before the data arrives — the page no longer flashes from spinner to full table on every visit.
6. **The app feels finished on a phone.** 44px touch targets are already in place for buttons; this round extends the same care to the remaining row actions and makes the bottom-sheet modals behave identically, so the phone experience matches the desktop one Waha already approved. Analytics stops overflowing at 390px.
7. **Dark mode stops being a second-class citizen.** The theme is real now (light/dark/system, persisted); this round aligns the last mismatched headers and cards so dark mode looks designed, not like light mode with inverted colours — and the merchant who works at night gets the same legibility.
8. **Headings and cards read in the same order everywhere.** One page title, one section size, one card title — a merchant scanning Finance after Orders doesn't have to re-learn the page's hierarchy, and screen-reader users get a proper outline instead of skipped levels.
9. **Copy-paste and invite links behave identically, and the copy stops sounding like a demo.** Members and Integrations use one copy-field pattern with the same success and failure feedback; subtitles speak merchant language instead of "centimes" and "backend"; the signup stops greeting new merchants with the founder's name and his own store brand.
10. **Fewer surprises for the next feature.** With one modal, one filter bar, one table, one badge map and one notice pattern, the next feature (when Waha approves one — e.g. the manual order-create UI) is built from existing pieces instead of inventing a sixth modal style. The codebase gets smaller even as the app gets more consistent.

## 5. Verification checklist for implementation (for the QA worker)

- Modal gate (Design System §7) on every modal at 1920px and 390px; "New product" with 1 and 3 variant rows; payout modal with the order list scrolled. The DIAG-01 reproduction must be re-run on a short page, scrolled down before opening, at both widths.
- Finance 0px overflow at 320/375/390/430 with real delivered-order data (regression of Q2) + Analytics 0px at 390 (regression of DIAG-06).
- Orders `?status=delivered` survives refresh; back-navigation keeps list state (regression of UX-03); Automation/Integrations filters survive refresh (regression of DIAG-05).
- Dark-mode screenshots at 1280px and 390px for Dashboard, Orders, Finance, Reconciliation + one modal.
- i18n parity: 1,192 keys (plus any new keys) in en/fr/ar, 0 missing.
- Build + lint clean; Playwright suite + qa-audit spec green; no new console errors; Waha's account untouched; no push until Waha approves.
