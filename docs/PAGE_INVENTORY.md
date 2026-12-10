# Page Inventory — COD Commerce OS (Stage A Discovery)

- **Date:** 2026-12-10
- **Scope:** `apps/client` only (React SPA). Local code read only — no server run, no browser test, no push, no account touched.
- **Tree state:** the local `~/workspace/cod-commerce-os` tree is **not a git repository** (`git status` → `fatal: not a git repository`), so no commit hash could be recorded here. Prior audit reference: `docs/STAGING_401_AUDIT.md` (401 fix + backdrop fix are in the tree; open items D1/D2/D3/D6–D8 are referenced, not re-audited as new findings).
- **Method:** every page file read in full or via targeted structural extraction (headings, queries, modals, forms, buttons); shared components, contexts, services and `i18n` read in full. Behaviour described here is **code-expected, untested in browser** unless stated otherwise.
- **Counts:** 20 routes (19 page routes + `/` redirect + `*` catch-all), 20 page files, 24 component files, 17 service modules, 1,168 i18n keys × 3 locales.

## 1. Stack & architecture

| Area | Evidence |
|---|---|
| Framework | React 18.3 + Vite 5 + react-router-dom 6, Tailwind 3.4 (`apps/client/package.json`). Node ≥ 20. |
| Data | TanStack Query v5 (`lib/queryClient.js`): queries `staleTime` 60 s, retry twice except 401, `refetchOnWindowFocus: false`; mutations never retry. Pages mostly override with `retry: false`. |
| Forms | react-hook-form + zod (`@hookform/resolvers`), `noValidate` on forms; `Input`/`Select`/`Textarea` are `forwardRef` (required for RHF registration — `components/ui/Input.jsx`). |
| State | `AuthContext` (user + workspaces from `GET /auth/me`, HTTP-only cookies `cco_token`/`cco_refresh`, no token in localStorage), `WorkspaceContext` (active workspace id in localStorage `cco.workspaceId`; sets `x-workspace-id` header; no silent default workspace), `LanguageContext` (locale in localStorage `cco.locale`). |
| API client | `services/api.js`: base `VITE_API_URL` or `/api/v1`; same-origin `/api` proxy via `apps/client/vercel.json` rewrites to Railway; refresh-once on 401 then dispatches `cco:unauthorized` (AuthContext clears session → guard redirects to `/login`; never dispatched for `/auth/*` paths). `api.upload`/`api.download` have the same refresh rule. Envelope `{ success, data, meta }`; `ApiError` carries `status`/`code`/`details`. |
| Styling | Tailwind, `darkMode: 'class'` (`tailwind.config.js`); custom palette `ink` (950–600, dark slate-blue) + `brand` (emerald 50–700, primary `#059669`); font Inter; `shadow-card`. **No dark-mode toggle exists anywhere in the client** (grep for `classList`/toggle found nothing) — the `dark:` variants are dead code unless the class is set externally. QA should confirm whether dark mode is reachable at all. |
| i18n | `i18n/LanguageContext.jsx`: dictionaries `en`/`fr`/`ar`, `{name}` interpolation, fallback to `en`, missing key returns the key (DEV warns). `document.documentElement.lang`/`dir` set per locale; `ar` → RTL. Verified counts: **1,168 keys in each of en/fr/ar** (node count over the three files). |
| Money/dates | Integer centimes everywhere (`lib/utils.js` `formatMoney`/`madToMinor`/`minorToMad`); dates formatted in workspace timezone default `Africa/Casablanca` (`formatDate`/`formatDateTime`). Date-range **defaults** use UTC (`toISOString`, D6 in prior audit). |
| Entry | `main.jsx`: `QueryClientProvider > BrowserRouter > LanguageProvider > AuthProvider > WorkspaceProvider > App`. `index.html`: `viewport-fit=cover`, title "COD Commerce OS". |
| Build | Client `npm run build` → `vite build` (manual chunks: vendor-react/query/forms/ui, `chunkSizeWarningLimit` 600). Dev port 5173 with `/api` proxy to `http://localhost:5000`. Server: `nodemon src/index.js` / `node src/index.js`; `npm test` → vitest. Root `package.json` scripts for client (`dev:client`, `build:client`) are stale stubs that exit 1 ("not yet implemented") — use `apps/client` scripts directly. |
| Shared package | `packages/shared/src/`: `money.js`, `orderStatus.js` (11-state lifecycle + `ALLOWED_TRANSITIONS`), `permissions.js` (role matrix), `pagination.js`, `phone.js`, `errors.js`, `response.js`. Client re-exports lifecycle constants via `lib/orderStatus.js`. |

## 2. Routing (`apps/client/src/App.jsx`, 140 lines)

Login/Register are eager; all other pages lazy-loaded (`React.lazy` + `Suspense`, fallback `PageFallback` skeletons).

| Route | Guard | Page file | Notes |
|---|---|---|---|
| `/login` | PublicRoute (logged-in → `/`) | `pages/Login.jsx` | |
| `/register` | PublicRoute | `pages/Register.jsx` | Creates user + first workspace in one call |
| `/forgot-password` | PublicRoute | `pages/ForgotPassword.jsx` | |
| `/reset-password?token=` | PublicRoute | `pages/ResetPassword.jsx` | Token from query string |
| `/invite/:token` | ProtectedRoute only (outside `RequireWorkspace`) | `pages/AcceptInvite.jsx` | Invitee may have no workspace yet |
| `/onboarding` | ProtectedRoute | `pages/Onboarding.jsx` | 2-step: workspace → store |
| `/` | Protected + RequireWorkspace + AppShell | — | Redirects to `/dashboard` |
| `/dashboard` | Protected + RequireWorkspace + AppShell | `pages/Dashboard.jsx` | |
| `/products` | same | `pages/Products.jsx` | |
| `/customers` | same | `pages/Customers.jsx` | |
| `/orders` | same | `pages/Orders.jsx` | |
| `/orders/:id` | same | `pages/OrderDetail.jsx` | |
| `/finance` | same | `pages/Finance.jsx` | Manager+ in nav; page also gates |
| `/reconciliation` | same | `pages/Reconciliation.jsx` | Manager+ |
| `/analytics` | same | `pages/Analytics.jsx` | Manager+ |
| `/integrations` | same | `pages/Integrations.jsx` | Manager+ |
| `/shipping` | same | `pages/Shipping.jsx` | All roles in nav |
| `/automation` | same | `pages/Automation.jsx` | Manager+ |
| `/returns` | same | `pages/Returns.jsx` | Manager+ |
| `/team` | same | `pages/Members.jsx` | |
| `/billing` | same | `pages/Billing.jsx` | Admin+ in nav |
| `/settings` | same | `pages/Settings.jsx` | Edit owner-only |
| `*` (catch-all) | — | — | `Navigate to="/" replace` — **there is no 404 page**; unknown URLs silently land on dashboard/login |

Guards (`App.jsx:52–80`): `ProtectedRoute` (loading → `FullPageLoading` skeletons; no user → `/login` with `state.from`), `PublicRoute` (user → `/`), `RequireWorkspace` (user with 0 workspaces → `/onboarding`). `AppShell` re-mounts page content per pathname (`key={location.pathname}`, `page-enter` animation).

**Role gating (nav, `components/layout/Sidebar.jsx:15–28`):** Finance/Reconciliation/Analytics/Integrations/Automation/Returns hidden below Manager; Billing hidden below Admin. Pages re-check with `lib/permissions.js` (`canViewFinance`, `canManage*`, `isAtLeast`) and render a "forbidden" `EmptyState` instead of the content. The backend re-enforces every call (403).

## 3. Page inventory

Conventions: "Data" lists the service calls the page makes (endpoint in `services/`); "States" = loading/empty/error/forbidden handling found in code. All behaviour code-expected, untested in browser.

### 3.1 `/login` — `pages/Login.jsx` (74 lines)

- **Purpose:** sign-in entry point.
- **Sections:** `AuthLayout` card (title/subtitle, language switcher in header, tagline footer). One form: email + password, "Forgot password?" link (right-aligned), submit, "No account? Create one" link.
- **Data:** `AuthContext.login` → `POST /auth/login` (`services/auth.js:6`). On success navigates to `location.state.from` or `/`.
- **States:** inline field errors (zod: required + email format); server error as `role="alert"` banner; submit button shows `Spinner` while `isSubmitting` and is disabled.
- **Forms:** 1 (2 fields, zod). No "remember me", no password visibility toggle, no social login.

### 3.2 `/register` — `pages/Register.jsx` (137 lines)

- **Purpose:** create account + first workspace in one call.
- **Sections:** `AuthLayout` card. Fields: name, email, workspace name (with hint), password + confirm password (2-col grid), currency (MAD/EUR/USD) / timezone (Africa/Casablanca, Europe/Paris, UTC) / language (en/fr/ar) in a 3-col grid (`sm:grid-cols-3`, collapses to 1 col on phones).
- **Data:** `AuthContext.register` → `POST /auth/register`; sends `locale` (mapped from the `language` field — backend strips unknown keys; see file comment). On success → `/`.
- **States:** zod validation (name ≥ 2, password ≥ 8 with letter+digit, passwords match, workspace name ≥ 2); server error banner; submitting spinner.
- **Forms:** 1 (8 fields).

### 3.3 `/forgot-password` — `pages/ForgotPassword.jsx` (74 lines)

- **Purpose:** request a reset link.
- **Sections:** email form; on success swaps to a success state (CheckCircle2 icon + "reset link sent" text + back-to-login link) — the API never reveals whether the email exists (file comment).
- **Data:** `POST /auth/forgot-password` (`services/auth.js:10`).
- **States:** field error, server error banner, sent state.
- **Forms:** 1 (1 field).

### 3.4 `/reset-password` — `pages/ResetPassword.jsx` (95 lines)

- **Purpose:** set a new password from an emailed link.
- **Sections:** three states — missing token (`?token=` absent → error banner + link to forgot-password), form (new password + confirm, same strength rules as register), done state (success icon + text + log-in link).
- **Data:** `POST /auth/reset-password` with `{ token, newPassword }` (`services/auth.js:12`).
- **States:** as above; server error banner.
- **Forms:** 1 (2 fields).

### 3.5 `/invite/:token` — `pages/AcceptInvite.jsx` (79 lines)

- **Purpose:** accept an emailed workspace invite.
- **Sections:** auto-accepts on mount (no user action). States: pending (spinner + "accepting"), accepted (success banner + "Go to dashboard" button → `/dashboard`), error (per-status message: 410 expired, 404 invalid, 403 wrong email, 409 already used, else server message) + back-to-login link.
- **Data:** `POST /invites/:token/accept` (`services/workspaces.js`), then `AuthContext.refreshMe()`.
- **Forms/modals:** none.

### 3.6 `/onboarding` — `pages/Onboarding.jsx` (168 lines)

- **Purpose:** first workspace + first store for users with no workspace.
- **Sections:** step pills (1 Workspace, 2 Store). Step 1 form: workspace name, currency/timezone/language selects. Step 2 form: store name, source select (web, youcan, shopify, whatsapp, phone, instagram, manual — mapped to API `type` via `toStoreType`), "Skip" button (→ dashboard) + "Create store".
- **Data:** `POST /workspaces`, then `POST /stores` (`services/workspaces.js`, `services/stores.js`). Users who already have a workspace are redirected to `/dashboard` on entry.
- **States:** server error banner shared by both steps; submitting spinners.
- **Forms:** 2.

### 3.7 `/dashboard` — `pages/Dashboard.jsx` (339 lines)

- **Purpose:** workspace overview + next steps.
- **Sections:** welcome heading (first name) + subtitle; 4 cards in `sm:grid-cols-2 lg:grid-cols-4` — Workspace (name/currency/timezone/role), User (name/email), Members (count or "not available" on 403, link to `/team`), Stores (count; card omitted entirely if `GET /stores` errors). Finance KPI row (Manager+ only, rendered only if `kpis` returned): realised profit, expected profit, outstanding COD, overdue COD (MAD, `formatMoney`). `AnalyticsAiPanel` (Manager+). Two-col `lg:grid-cols-2`: "Next steps" card (Invite team → `/team`; Create store button owner/admin only → modal; Check settings → `/settings`) and a "Coming soon" card containing a `noStores` `EmptyState` with a "Create first store" button when there are no stores.
- **Data:** `GET /dashboard/overview`, `GET /workspaces/:id/members` (page 1, limit 1 — count from `meta.total`), `GET /stores` (page 1, limit 20). Store create: `POST /stores`.
- **States:** per-card spinner while pending; members 403 → "not available" text; finance section absent when no `kpis` (no error shown); store modal error banner.
- **Modals/forms:** 1 modal — create store (name + source select), `Modal` + `FormField`s.
- **Note:** the "Coming soon" card is placeholder copy with no linked feature — QA should check what it promises.

### 3.8 `/products` — `pages/Products.jsx` (1,008 lines; largest page)

- **Purpose:** product + variant + stock management.
- **Sections:** header + "Create product" button (Manager+); action error/notice banners; low-stock banner card (only if `GET /products/low-stock` succeeds — lists low-stock variants, otherwise silently omitted); `FilterBar` (search + status filter); table (name, variants count, total stock, price, status, actions: Edit / Performance / Delete); pagination.
- **Data:** `GET /products` (page, search, status), `GET /products/low-stock`, `GET /products/:id`, `POST/PATCH/DELETE /products`, `POST/PATCH/DELETE /products/:id/variants`, `GET /products/:id/variants/:id/stock`, `POST /products/:id/variants/:id/stock/adjust`, `GET /products/:id/performance`.
- **States:** loading skeleton/spinner, error + Retry, empty state with create action (Manager+ only).
- **Modals/forms (5 modals):** create/edit product (name, description textarea, category, status select, dynamic variants array — add/remove rows: SKU, colour, size, price, cost, stock); delete product confirm; delete variant confirm; variant manager (inline in product detail view: add variant form, per-variant edit/stock/delete buttons); adjust-stock modal (quantity + reason + stock-movement history table, paginated); performance modal (delivered orders/revenue/profit for a date range).
- **Gating:** create/edit/variants/stock Manager+ (`canManageProducts`); delete Owner/Admin (`canDelete`).

### 3.9 `/customers` — `pages/Customers.jsx` (604 lines)

- **Purpose:** customer list + detail.
- **Sections:** header + "Create customer" button (Operator+); action banners; `FilterBar` (search, tag filter, return-rate band filter); table (name, phone, city, tags, total orders, delivered revenue, return rate %, actions: View); pagination.
- **Data:** `GET /customers` (page, search, tag, returnRateBand), `POST /customers`, `GET /customers/:id`, `GET /customers/:id/orders`, `PATCH /customers/:id`, `POST /customers/:id/notes`, `POST/DELETE /customers/:id/tags`.
- **States:** loading, error + Retry, empty state with create action.
- **Modals/forms (2):** create customer modal (name, phone, city, tags comma input, address, notes textarea); customer detail modal (`max-w-2xl`, in-file component): view/edit form, tag chips with per-tag remove ×, add-tag input, notes form (textarea + Add note), recent orders list (links to `/orders/:id`), Close button.
- **Note:** `customerService.merge` (`POST /customers/merge`) exists in `services/customers.js:34` but has **no call site in any page** — dead service function (or unimplemented UI).

### 3.10 `/orders` — `pages/Orders.jsx` (863 lines)

- **Purpose:** order list, bulk ops, CSV import/export, duplicate review.
- **Sections:** header (Import CSV + Export CSV buttons, Manager+); two tabs (`role="tablist"`): List / Duplicates (with count badge). List view: filter card (search input, status select, payment-status select, sort select, city text, store select, source select, shipping-status select, from/to date inputs, Clear filters ghost button); bulk bar (appears when rows selected and role ≥ Manager: selected count, Confirm selected / Cancel selected / Add tag selected / Clear); results banner after bulk run with Close; table with select-all + per-row checkboxes (order number link, customer, city, status/payment badges, total, created, View button); pagination.
- **Data:** `GET /orders` (page 20, all filters + sort allow-list `ORDER_SORTS`), `GET /stores` (filter options), `POST /orders/bulk`, `GET /orders/export?format=csv` (download), `GET /orders/duplicates`, `POST /orders/:id/duplicates/resolve`, `POST /orders/import` (multipart), `GET /orders/import/template`, `GET /imports/:id`, `POST /imports/:id/reprocess`.
- **States:** loading, error + Retry, empty state (Import CTA when allowed); duplicate view has its own loading/error/empty states.
- **Modals/forms (4):** bulk confirm modal, bulk cancel modal, bulk add-tag modal (tag input), CSV import modal (`max-w-2xl`, in-file `ImportModal`): file input, store select, default-source select, Download template button, upload → job polling every 2 s (`refetchInterval` until terminal status) with row counts (total/imported/skipped/error/duplicate) and Reprocess button.
- **Known gap (prior audit D1, not new):** **no manual order-creation UI anywhere** — `orderService.create` (`POST /orders`, `services/orders.js:56`) has zero call sites. Orders enter only via CSV import or direct API.

### 3.11 `/orders/:id` — `pages/OrderDetail.jsx` (627 lines)

- **Purpose:** single order: status, transitions, edit, notes, history, AI.
- **Sections:** back-to-orders link; loading full-page spinner; error/not-found state (error message + back button). Header: order number (LTR), status/payment/shipping badges + settlement badge + tag badges, Edit button (only when `isOrderEditable`: new/pending_confirmation/confirmed). Transition buttons card (from `nextStatuses()` — `ALLOWED_TRANSITIONS` minus `returned`; `cancelled` rendered destructive; `delivered` Manager+ via `canMarkDelivered`). Two-col grid (`lg:grid-cols-2`): customer snapshot card, totals card; items table (variant, SKU, qty, unit price, line total); history card (events table + pagination); add-note form (textarea + submit); `OrderAiPanel` (risk + message suggestions).
- **Data:** `GET /orders/:id`, `GET /orders/:id/events` (page 50), `POST /orders/:id/transition` (note required for `delivered` — server 400 otherwise; form collects it), `POST /orders/:id/notes`, `PATCH /orders/:id`.
- **States:** loading, error/not-found, transition/note success notices (`role="status"`), inline errors.
- **Modals/forms (2):** transition confirm modal (note textarea, required for delivered, Cancel/Confirm); edit order modal (`max-w-2xl`: customer name/phone/city/address, notes textarea, tags input, per-item quantity inputs).

### 3.12 `/finance` — `pages/Finance.jsx` (949 lines)

- **Purpose:** profit, expenses, ledger, finance settings. Manager+ (others get forbidden `EmptyState`).
- **Sections:** date-range inputs (start/end, shared by all tabs); tabs (`role="tablist"`, 4 buttons): Profit / Expenses / Ledger / Settings.
  - **Profit tab:** KPI cards + `ProfitBreakdown` components (revenue/costs/profit breakdowns); per-order table (order, status, settlement, revenue, net profit, expandable per-row `ProfitBreakdown`); by-product table; by-carrier table; each with loading/empty/error states.
  - **Expenses tab:** "Add expense" button; expenses table (date, category, amount, campaign ref, linked order, note, actions edit/delete); pagination.
  - **Ledger tab:** entries table + "Export ledger (CSV)" button.
  - **Settings tab:** ads allocation mode select, default packaging/outbound/return shipping costs (MAD inputs), flat fee + fee % inputs; Save (Manager+ only; read-only otherwise).
- **Data:** `GET /finance/profit`, `GET /finance/profit/by-product|by-carrier`, `GET /finance/expenses`, `POST/PATCH/DELETE /finance/expenses`, `GET /finance/ledger`, `GET /finance/ledger/export` (CSV download), `GET/PATCH /finance/settings`, `GET /orders` (page 1, limit 50 — expense order-link options), `GET /stores`.
- **States:** per-tab loading/empty/error with Retry; forbidden state for < Manager.
- **Modals/forms (2):** expense add/edit modal (date, category select, amount MAD, campaign ref, order select, note); settings form is inline in the tab.
- **Note:** `financeService.getProfitByCity` and `getAnalyticsCustomers` exist but are unused by this page (by-city lives in Analytics instead).

### 3.13 `/reconciliation` — `pages/Reconciliation.jsx` (778 lines)

- **Purpose:** match delivered COD against carrier payouts; record payouts. Manager+.
- **Sections:** filter card (`sm:grid-cols-2 lg:grid-cols-3`): start/end date, carrier select. Summary: per-carrier table (carrier, expected/settled/outstanding COD). Unsettled-orders table (order, settlement badge, amount). Exceptions table (type badge, order, expected, settled, reason). Payouts section: "Record carrier payout" button (lg) + payouts table (reference, carrier, payout date, total, status, expandable detail row with allocation lines + "Mark disputed" button); pagination.
- **Data:** `GET /finance/reconciliation`, `GET /finance/reconciliation/exceptions`, `GET /finance/carrier-payouts`, `GET /finance/carrier-payouts/:id`, `POST /finance/carrier-payouts`, `PATCH /finance/carrier-payouts/:id` (status), `GET /carriers`, `GET /orders` (unsettled list, derived client-side: delivered + `paymentStatus !== 'settled'`).
- **States:** loading spinner card, error + Retry, empty states per section; forbidden state for < Manager.
- **Modals/forms (1):** record-payout modal: carrier select (auto-fills carrier name), payout date, carrier-name text, reference text, total amount MAD, scrollable order-checkbox list (`max-h-64`) with per-order amounts; submit **disabled until selected-order sums match the total** (`sumsMatch` gate); success/error banners.
- **Note:** payout import (`financeService.importPayouts`, `POST /finance/carrier-payouts/import`) has no UI call site.

### 3.14 `/analytics` — `pages/Analytics.jsx` (676 lines)

- **Purpose:** charts + advanced breakdowns + natural-language ask. Manager+.
- **Sections:** date-range inputs + group-by select (day/week/month); three charts in cards (each with loading/empty states): revenue `ComposedChart` (settled bar purple, expected bar amber, net-profit line green), orders stacked `BarChart` (delivered green / returned amber / cancelled red), cost-breakdown `PieChart`; delivery-performance table; by-carrier table. "Advanced analytics" section: natural-language ask form (question input + Ask button, answer card with `AiModeBadge`); cohorts table; by-city / by-product / by-carrier advanced tables. `AnalyticsAiPanel` (summary + explanation + usage).
- **Data:** `GET /analytics/revenue`, `GET /analytics/orders`, `GET /finance/profit`, `GET /finance/profit/by-carrier`, `GET /analytics/delivery-performance`, `GET /analytics/cohorts|cities|products|carriers`, `POST /analytics/natural-language`.
- **States:** combined loading flag for the three main queries; per-section empty states; a single Retry button refetches revenue+orders+profit; forbidden state for < Manager.
- **Forms:** 1 (NL ask). No modals. Charts use Recharts `ResponsiveContainer` (fixed-height wrappers).

### 3.15 `/integrations` — `pages/Integrations.jsx` (974 lines)

- **Purpose:** connect/manage third-party providers + background jobs. Manager+.
- **Sections:** provider cards for the catalog in `services/integrations.js:111` (`PROVIDER_CATALOG`): WhatsApp (`whatsapp`), Mock carrier (`carrier:mock`), Sendit (`carrier:sendit`), YouCan (`youcan`), Shopify (`shopify`), Meta CAPI (`meta_capi`). Each card: status badge, Connect / Disconnect / Health check / Sync / Logs buttons (role-gated). Sendit card additionally: webhook-URL field with copy button (queries `GET /carriers/sendit/webhook-url` only when connected), test-mode checkbox. Expanded logs panel per provider (table + pagination + Retry). Jobs section: status filter select + Refresh button + jobs table (name, status badge, attempts x/y, error truncated, created) + pagination.
- **Data:** `GET /integrations`, `POST /integrations/:provider/connect`, `POST /integrations/:provider/disconnect`, `PATCH /integrations/:id`, `GET /integrations/:provider/health`, `POST /integrations/:provider/sync` (via `integrationService.sync`), `GET /integrations/:provider/logs`, `GET /jobs`, `GET /carriers/sendit/webhook-url`.
- **States:** loading, error + Retry, `backendPending` state when `GET /integrations` 404s (pre-Phase-4 backend), forbidden state for < Manager.
- **Modals/forms (2):** connect modal (dynamic fields from catalog: secret/text inputs — WhatsApp: accessToken/phoneNumberId/businessAccountId; Sendit: publicKey/secretKey/pickupCity/pickupDistrict as **free text**, D8 in prior audit); disconnect confirm modal.
- **Known gaps (prior audit D2/D8, not new):** no WhatsApp send UI — `POST /integrations/whatsapp/send` exists server-side but the client never calls it; `listWhatsappTemplates` / `listWhatsappMessages` service functions have no UI call site. No Sendit district picker or test-parcel UI (D3 lives in Shipping).

### 3.16 `/shipping` — `pages/Shipping.jsx` (658 lines)

- **Purpose:** shipments list + create + track/sync/cancel.
- **Sections:** header + "Create shipment" button; filters (carrier select, status select); table (order, carrier, tracking number mono, status badge, COD amount, created, updated, Details button); pagination.
- **Data:** `GET /shipments` (page, carrier, status), `GET /orders?status=ready_to_ship` (create-form options), `GET /carriers`, `POST /shipments`, `GET /shipments/:id`, `POST /shipments/:id/sync`, `POST /shipments/:id/cancel`.
- **States:** loading, error + Retry, empty state with create CTA; `backendPending` on 404.
- **Modals/forms (2):** create-shipment modal (order select — ready-to-ship only; carrier select; submit disabled without an order); shipment-detail modal (definition list: order/carrier/status/COD/created/updated; Sendit block when present: test-parcel badge, delivery code, destination city, district, rate; tracking timeline; Sync shipment + Cancel shipment buttons; cancel opens an inline reason form with destructive confirm).
- **Known gap (prior audit D3, not new):** header comment "OPEN GAP" (`Shipping.jsx:41–50`): no Sendit district picker, no rates lookup, no test-parcel button — backend routes exist but the page never calls them; `POST /shipments` accepts `districtId/districtName` but the form never sends one.

### 3.17 `/automation` — `pages/Automation.jsx` (904 lines)

- **Purpose:** automation rules, runs, tasks. Manager+ (tasks Operator+).
- **Sections:** header + "Seed starter templates" (outline) + "Create rule" buttons; seed-result / error banners. Rules table (name link → detail, trigger, enabled toggle switch, last run, run count, actions: edit/delete); trigger + enabled filter selects; pagination. Tasks section below: inline create-task form (title input + Create task button), status filter select (open/done/all), tasks table (title, status, assignee?, due?, mark-done button).
- **Data:** `GET /automation/rules` (page, trigger, enabled), `GET /automation/runs` (recent 100, aggregated per rule client-side; per-rule 20 in detail), `GET /automation/tasks` (status filter), `POST/PATCH/DELETE /automation/rules`, `PATCH /automation/rules/:id` (enabled), `POST /automation/rules/templates/seed`, `POST /automation/tasks`, `PATCH /automation/tasks/:id` (done).
- **States:** loading, error + Retry, empty states, `backendPending` on 404, forbidden state for < Manager.
- **Modals/forms (3):** create/edit rule modal (in-file `RuleForm`: name, trigger select, conditions builder — add/remove rows with field/operator/value selects + value input, actions builder — add/remove rows with action-type select + per-type fields: WhatsApp template name/language/params, task title/note/due-hours, tag); rule-detail modal (rule summary + its runs table); delete is inline confirm? (delete button in row actions; confirm flow is the row's delete button → `deleteMutation` — no separate modal; verify in QA).
- **Known low (prior audit D7, not new):** condition/action row ids from `Date.now()` (`Automation.jsx:282,338`) can collide within the same millisecond.

### 3.18 `/returns` — `pages/Returns.jsx` (566 lines)

- **Purpose:** request + process returns (with restock). Manager+.
- **Sections:** header + "Request return" button; status + reason filter selects; table (order link → detail, customer, reason, status badge, restock yes/no, created) — row click opens detail inline (not a route); pagination.
- **Data:** `GET /returns` (page, status, reason), `GET /orders` (search, limit 10 — order lookup), `POST /returns`, `GET /returns/:id`, `POST /returns/:id/approve|reject|receive|refund|exchange`.
- **States:** loading, error + Retry, empty state, `backendPending` on 404, forbidden state for < Manager; detail loading/error/not-found.
- **Modals/forms (2):** request-return modal (`max-w-2xl`): order lookup (search input + Search button + results list, pick one), per-item quantity inputs, reason select, restock checkbox, note textarea, submit; return-detail panel (inline below the list, not a modal): status badge, order/customer/reason/restock/note, action buttons gated by current status — Approve / Reject (with note), Receive, Refund, Exchange — all disabled while any action is pending.
- **Note:** there is no `/returns/:id` route — detail is an in-page panel (`detailId` state).

### 3.19 `/team` — `pages/Members.jsx` (315 lines)

- **Purpose:** workspace members + invites. Manage = Owner/Admin.
- **Sections:** header + "Invite member" button; `FilterBar` (search); table (name/email, role, joined date, actions); pagination.
- **Data:** `GET /workspaces/:id/members` (page 20), `POST /workspaces/:id/members/invite`, `PATCH /workspaces/:id/members/:userId` (role), `DELETE /workspaces/:id/members/:userId`.
- **States:** loading, error + Retry, empty state with invite CTA.
- **Modals/forms (2):** invite modal (email + role select; on success shows the invite link with a Copy button + copied state); remove-member confirm modal (destructive).
- **Note:** role is changed via an inline `Select` in the table row (no save button — change fires immediately).

### 3.20 `/billing` — `pages/Billing.jsx` (306 lines)

- **Purpose:** subscription, usage, plans, invoices, pilot feedback. Admin+ in nav (page itself does not appear to role-gate; plan switching is owner-only).
- **Sections:** loading (both queries) / error states. Current-plan card: plan name, usage bars (`UsageBar`: orders/seats/stores used vs limit), provider note ("manual" — no payment provider connected; prices shown as "not set yet"). Plans grid: each plan card lists limits + a Switch button (disabled unless owner or while switching). Invoices section: honest empty state ("no invoices"). Pilot-feedback section: form (category select: bug/feature/usability/pricing/other; rating select 1–5 or none; message textarea required; page text input) + success state; previous feedback list for owner/admin (first 5).
- **Data:** `GET /billing/subscription`, `GET /billing/plans`, `POST /billing/subscription/change-plan`, `GET /pilot-feedback`, `POST /pilot-feedback`.
- **States:** loading, error `EmptyState`, per-mutation errors, feedback success banner.
- **Forms:** 1 (feedback). No modals.
- **Note:** `billingService.getUsage` and `getInvoices` exist (`services/billing.js:14–15`) but have no call site — usage comes embedded in the subscription payload; invoices are never fetched (empty state is static).

### 3.21 `/settings` — `pages/Settings.jsx` (164 lines)

- **Purpose:** workspace settings. Edit owner-only (`canManageSettings`).
- **Sections:** workspace form card (`max-w-2xl`): name, currency select (**disabled, with "locked" hint** — not updatable), timezone select, language select; read-only plan + role rows; Save button (owner only, disabled unless dirty). Danger-zone card: title + hint text only — **no delete action exists**.
- **Data:** workspace detail from `WorkspaceContext` (`GET /workspaces/:id`); `PATCH /workspaces/:id` (name/timezone/locale only).
- **States:** loading spinner; error banner; saved success banner.
- **Forms:** 1 (4 fields).

## 4. Component inventory

### 4.1 Shared UI (`components/ui/`, 12 files)

| Component | File | Props / variants | Used by |
|---|---|---|---|
| `Button` | `Button.jsx` (39) | `variant`: default/secondary/outline/ghost/destructive; `size`: sm `h-8`/md `h-9`/lg `h-11`/icon `h-9 w-9`; `disabled` → `opacity-50` + `pointer-events-none`; `active:scale-[0.98]`; focus ring | Every page (177 `<Button` usages in pages+components) |
| `Input`, `Label`, `Select`, `Textarea` | `Input.jsx` (69) | `forwardRef` (RHF); `h-9`, rounded-lg, `text-base` on phones / `sm:text-sm`; brand focus ring; disabled opacity | All forms (127 Input, 114 Select refs incl. native `<select>` in FilterBar) |
| `Card`, `CardHeader`, `CardTitle`, `CardDescription`, `CardContent` | `Card.jsx` (34) | `shadow-card`, rounded-xl, border; dark `ink-900` | Every page |
| `Badge`, `RoleBadge`, `StatusBadge` | `Badge.jsx` (45) | `variant`: default/success/warning/danger/info/outline; `RoleBadge` maps owner→success, admin→info, manager→warning, operator→default, viewer→outline; `StatusBadge` takes a caller-supplied value→variant map | Status/payment/shipping/settlement badges everywhere; `RoleBadge` used once (Members) |
| `EmptyState` | `EmptyState.jsx` (18) | `icon` (default Inbox), `title`, `description`, `action` | All list pages (69 refs) |
| `FormField` | `FormField.jsx` (28) | `label`, `htmlFor`, `error` (red, `role="alert"`), `hint`, `required` (red *) | All forms |
| `Modal` | `Modal.jsx` (52) | `open`, `onClose`, `title`, `description`, `className`; `role="dialog" aria-modal`; backdrop `bg-slate-950/30` + 2px blur + `animate-fade`; panel bottom-sheet on phones (`items-end`, `max-h-[calc(100dvh-2rem)]`, own scroll, safe-area inset), centred from `sm:`; close × button `min-h-11 min-w-11`, aria-label "Close dialog"; Escape/backdrop close | 28 `<Modal` usages across 9 pages |
| `Table`, `TableHeader`, `TableBody`, `TableRow`, `TableHead`, `TableCell` | `Table.jsx` (49) | Horizontal scroll wrapper (`overflow-x-auto`); uppercase `text-xs` header; row hover; `px-4 py-3` cells | 26 `<Table>` usages; **mobile strategy is horizontal scroll only** — no card transformation |
| `Pagination` | `Pagination.jsx` (49) | `meta` (`page/limit/total/totalPages`), `onPageChange`, `t`; renders nothing when ≤ 1 page; "Showing X–Y of Z" + prev/next icon buttons (`aria-label`, disabled at ends) | 25 refs across list pages |
| `FilterBar` | `FilterBar.jsx` (46) | `search` (`{value,onChange,placeholder}`), `filters[]` (`{key,label,value,onChange,options[]}`), `children`; search icon inset, `h-9` selects | Products, Customers, Members (3 usages). Orders/Finance/etc. hand-roll their filter rows instead |
| `Skeleton` | `Skeleton.jsx` (13) | `className`; `animate-pulse`, `aria-hidden` | **Only `App.jsx`** (page + full-page loading fallbacks). No page uses it for in-content loading skeletons |
| `Spinner` | `Spinner.jsx` (13) | `label`; `role="status"`, spinning Loader2 icon | 108 refs — buttons, cards, full-page states |

### 4.2 Layout (`components/layout/`, 7 files)

| Component | File | Behaviour |
|---|---|---|
| `AppShell` | `AppShell.jsx` (32) | Sidebar + header + `<main max-w-7xl px-4 lg:px-8 pb-16 pt-6>`; content padding shifts `lg:ps-64` / `lg:ps-16` when collapsed; `page-enter` animation keyed by pathname |
| `Sidebar` | `Sidebar.jsx` (119) | 14 `NAV_ITEMS` with role filtering; desktop fixed `w-64`/`w-16` collapsed (`hidden lg:flex`), collapse toggle (ChevronsLeft, rotates, `aria-label` expand/collapse); mobile drawer (`lg:hidden`, `role="dialog"`, backdrop, X close, `w-64`, nav click closes). Active link: brand-50 bg |
| `Header` | `Header.jsx` (28) | Sticky `h-14`, blur bg; hamburger (`h-11 w-11` on phones, `sm:h-9`, `lg:hidden`) → opens mobile drawer; `WorkspaceSwitcher`; right side: `LanguageSwitcher` + `UserMenu` |
| `WorkspaceSwitcher` | `WorkspaceSwitcher.jsx` (66) | Button (workspace name truncated, `max-w-36 sm:max-w-56`, `h-11`/`sm:h-9`); dropdown `role="listbox" w-64`, options with role + check on current; outside-click + Escape close (`useClickOutside`); returns null when no workspace |
| `LanguageSwitcher` | `LanguageSwitcher.jsx` (54) | Globe button (label hidden on phones); dropdown `w-44` with en/fr/ar + check; outside-click + Escape close |
| `UserMenu` | `UserMenu.jsx` (75) | Avatar button (initial letter, name hidden < `md:`); dropdown `role="menu" w-64`: name/email/role header + Log out (`menuitem`, red) → `logout()` + navigate `/login`; outside-click + Escape close |
| `AuthLayout` | `AuthLayout.jsx` (28) | Centred card (`max-w-md`, `animate-rise`, `shadow-card`), app name + `LanguageSwitcher` header, tagline footer; used by Login/Register/Forgot/Reset/AcceptInvite/Onboarding |

### 4.3 AI (`components/ai/`, 4 files) and Finance (`components/finance/`, 1 file)

| Component | File | Behaviour |
|---|---|---|
| `AiModeBadge` / `aiModeLabel` | `AiBadge.jsx` (27) | Labels AI output: `deterministic` → "Deterministic" (info), `llm`+mock → "Mock LLM" (warning), `llm`+real → "LLM · provider"; always shows provider |
| `AiUsage` | `AiUsage.jsx` (143) | `GET /ai/usage` + `GET /ai/settings`: calls/cost table (centimes→MAD), monthly limit, capped state (429 treated as capped, not error); Owner/Admin only, others see a note |
| `AnalyticsAiPanel` | `AnalyticsAiPanel.jsx` (129) | Manager+: operational summary (`POST /ai/summary`) + performance explanation (`POST /ai/explain-performance`) + `AiUsage`; used on Dashboard (no range) and Analytics (with range) |
| `OrderAiPanel` | `OrderAiPanel.jsx` (187) | On OrderDetail: risk (`POST /ai/order-risk`: score/level/reasons) + message suggestions (`POST /ai/suggest-message`, intent select, Operator+); read-only until applied |
| `ProfitBreakdown` | `ProfitBreakdown.jsx` (160) | Expandable breakdown rows (label, amount, sub-rows) with a toggle button; used 9× in the Finance profit tab (7 breakdown cards + per-order expandable rows) |

### 4.4 Hooks & lib

- `hooks/useClickOutside.js` (26): pointerdown-outside + Escape → handler; used by the three header dropdowns.
- `lib/utils.js` (117): `cn` (clsx + tailwind-merge), money (`formatMoney`, `madToMinor`, `minorToMad`, `formatMoneyMinor`), dates (`formatDate`, `formatDateTime` — Africa/Casablanca default), `customerDisplayName`, `orderItemLabel`, `apiErrorMessage`, `getCookie`.
- `lib/permissions.js` (106): role rank + `canManage*`/`canView*` helpers wrapping `packages/shared` matrix (see §2).
- `lib/orderStatus.js` (83): lifecycle re-exports + badge-variant maps + `nextStatuses()` + `ORDER_EDITABLE_STATUSES` + `ORDER_SORTS` allow-list.

## 5. Services map (client → API)

17 modules in `services/`; every call goes through `api` (`services/api.js`, 253 lines). Endpoints exercised by the UI are listed per page in §3. Service functions with **no UI call site** (dead or unimplemented UI): `auth.changePassword`, `auth.sessions`, `billing.getUsage`, `billing.getInvoices`, `finance.getExpense`, `finance.getProfitByCity`, `finance.getAnalyticsCustomers`, `finance.importPayouts`, `integrations.listWhatsappTemplates`, `integrations.listWhatsappMessages`, `customers.merge`, `automation.getRule`, `automation.getRun`, `jobs.get`, `imports.list`, `imports.remove`, `orders.create` (D1 — no manual order creation UI). `integrationService.sendWhatsapp` does not exist client-side at all (D2).

## 6. Surprising / notable findings (for QA + redesign)

1. **No dark-mode toggle** — `darkMode: 'class'` + full `dark:` styling exists, but nothing in the client ever adds the `dark` class. Dark theme is currently unreachable from the UI (verify in browser; either wire a toggle or drop the dead styles).
2. **No 404 page** — catch-all redirects to `/`; mistyped URLs silently become the dashboard.
3. **No manual order creation** (D1, prior audit) — the core object of a COD tool cannot be created from the UI.
4. **No WhatsApp send UI** (D2) and no templates/messages UI despite service functions existing; **no Sendit district picker / test parcel** (D3).
5. **Skeleton is used only by `App.jsx`** route fallbacks; list pages use spinners/empty states instead — no in-content skeleton loading anywhere.
6. **Tables scroll horizontally on mobile** (`Table.jsx` wrapper) — no stacked/card mobile layout for any table.
7. **Dashboard "Coming soon" card** is placeholder copy with no linked feature.
8. **Settings danger zone is a stub** — heading + hint, no action.
9. **Billing invoices section is a static empty state** — `getInvoices` never called.
10. **Returns detail is an in-page panel, not a route** — no deep link / refresh loses it (same for Customers detail modal, Products variant manager).
11. **Role select in Members table fires on change** with no confirmation or save step.
12. **Payout modal submit is disabled until order sums match the total** — a strong gate QA should exercise.
13. **Stale root scripts**: root `package.json` `dev:client`/`build:client` exit 1; real commands live in `apps/client/package.json`.
14. **i18n is complete** (1,168 keys × 3 locales, counted) — redesign copy must keep parity or the `t()` fallback will leak raw keys.
15. **Reduced-motion support exists** (`index.css` media query zeroes animations/transitions) — preserve in redesign.

## 7. What was NOT inspected (limits of this pass)

- No browser run: all behaviour is code-expected. Visual layout, actual breakpoints, chart rendering, modal bottom-sheet behaviour, RTL layout and dark mode were not observed.
- Largest pages (Products 1,008, Integrations 974, Finance 949, Automation 904, Orders 863) were inventoried via full reads of render sections plus targeted extraction; every line was not re-read verbatim.
- Server code, database, staging deployment state and live data were out of scope.
- `e2e/` Playwright and server tests are inventoried in `INTERACTION_INVENTORY.md` §5.
