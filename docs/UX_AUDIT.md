# UX Audit — COD Commerce OS client (Stage B, static code inspection)

- **Date:** 2026-12-10
- **Scope:** `apps/client` only (React + Vite + Tailwind SPA). Local only; no code
  modified, no servers/browsers run, no push, no account or live data touched.
- **Method:** static inspection of all 20 pages in `apps/client/src/pages/`,
  all shared UI in `src/components/ui/`, layout in `src/components/layout/`,
  `src/App.jsx`, `src/main.jsx`, `src/index.css`, `tailwind.config.js`,
  `vercel.json`, `vite.config.js`, services in `src/services/`, and the
  built output in `apps/client/dist/` (last build 2026-12-10 21:19).
- **Builds on:** `docs/STAGING_401_AUDIT.md`. The 401 root cause, the
  same-origin proxy, the global 401 handler and the lightened modal/drawer
  backdrop are taken as given and are **not** re-reported. Prior findings
  D1 (no manual order-create UI), D2 (no WhatsApp-send UI), D3 (no Sendit
  picker/test-parcel UI), D6 (UTC vs Africa/Casablanca date defaults),
  D7 (`Date.now()` action ids), D8 (free-text Sendit pickup) are already
  documented there and are referenced, not repeated, below. D4/D5 (401
  handling, cookie policy) are fixed in the tree. The `retry: false` on
  every query (48 sites) was already noted in the prior audit §4 and is
  referenced, not re-filed.
- **Severity guide:** Critical = blocks core use / data loss; High = major
  broken interaction or severe layout; Medium = noticeable usability/visual
  problem; Low = polish/consistency.

## 0. Summary counts

| Severity | New findings |
|---|---|
| Critical | 0 |
| High | 7 (UX-01 – UX-07) |
| Medium | 9 (UX-08 – UX-16) |
| Low | 13 (UX-17 – UX-29) |
| **Total new** | **29** |

Headline: the app is well-built at the component level (shared Button/Input/
Modal/Table/Card/Badge, consistent error/notice patterns, good RTL and
form-label discipline, zero dead buttons, zero direct `fetch()` bypasses of
the API client). The systemic problems are: **dark mode is entirely dead
code** (UX-01), **no error boundary** (UX-02), **filter/page/tab state is
never URL-synced so refresh and back-navigation wipe it** (UX-03),
**search fires a request per keystroke** (UX-04), **the Modal has no Escape /
focus trap / labelledby** despite its own comment claiming Escape works
(UX-05), and **the primary brand colour fails WCAG AA contrast for normal
text** (UX-06/UX-07 area). Everything else is contained.

## 1. Area / status / evidence

| Area | Status | Evidence |
|---|---|---|
| Navigation | **Fail** (Medium) | Sidebar active states, roles and collapse work; mobile drawer has no Escape/focus handling and no scroll container (UX-08); header dropdowns have no keyboard nav (UX-10); no scroll restoration (UX-09); no per-page title, catch-all silently redirects (UX-19). |
| Buttons | **Pass** with notes | Variants/sizes consistent; disabled + `isPending` guards everywhere checked; loading spinners in-button; no dead or nested buttons. One icon-only button with no accessible name (UX-07); focus-ring colour defaults to blue on 3 of 5 variants (UX-20); `sm` size is 32px, under the 44px touch target (UX-14). |
| Dropdowns | **Fail** (Medium) | Outside-click + Escape via `useClickOutside` work, but no focus move on open, no arrow-key nav, no focus return, no `aria-activedescendant` (UX-10). |
| Modals | **Fail** (High) | Backdrop lightened + bottom-sheet mobile behaviour are good, but: no Escape handler (comment claims one), no focus trap, no `aria-labelledby`, no focus return (UX-05). |
| Responsive | **Pass** with notes | Grids collapse (`sm:2 lg:4`, etc.), tables wrapped in `overflow-x-auto`, inputs are 16px on mobile (no iOS zoom). Suspects for live check: drawer clipping on short screens (UX-08), 32px touch targets (UX-14), fixed-height charts (UX-16). |
| Refresh | **Fail** (High) | SPA fallback in `vercel.json` is correct (UX-03 evidence); but **no** list page syncs filters/page/tab/range to the URL, and `AppShell` remounts pages per pathname, so refresh **and** back-navigation lose all list state (UX-03). |
| Forms | **Pass** with notes | Labels associated, errors `role="alert"` next to fields, `aria-invalid` on auth forms, reset-on-success everywhere, native date/select/file inputs. Gaps: no `aria-invalid`/`aria-required` outside auth (UX-12), no start ≤ end validation on date ranges (UX-17), no dirty-form navigation guard (UX-18). |
| Console | **Fail** (High) | No `ErrorBoundary` anywhere — a render error or a failed lazy chunk whitescreens the app (UX-02). No `console.*` in src except one dev-only i18n warn. No invalid DOM nesting found. Keys are stable except two harmless index keys. |
| Accessibility | **Fail** (High) | Semantic buttons/links throughout; heading order mostly skips `h2` (UX-13); brand-600 contrast fails AA for normal text (UX-06); slate-400 text fails AA (UX-21); Modal/dropdown/tab keyboard support incomplete (UX-05/UX-10/UX-11); reduced-motion is handled correctly. |
| Visual consistency | **Fail** (High) | Tokens are consistent where used (cards, radius, shadows, spacing), but dark mode is unreachable so ~600 `dark:` rules are dead (UX-01); chart palette is hardcoded hex outside the tokens (UX-23); heading scale is inconsistent across pages (UX-13/UX-22). |

## 2. Findings

### High

#### UX-01 — Dark mode is unreachable: `darkMode: 'class'` but nothing ever adds the `dark` class
- **File:** `apps/client/tailwind.config.js:4` (`darkMode: 'class'`); `apps/client/index.html`
  (no class, no `theme-color`, no inline script); `src/i18n/LanguageContext.jsx:57-58`
  (only `lang`/`dir` are set on `<html>`); `src/pages/Settings.jsx` (no theme setting).
- **Evidence:** repo-wide grep for `classList`, `prefers-color-scheme`, `theme`
  and `'dark'` (outside `dark:` utilities) returns **zero** hits. There is no
  toggle, no system-preference listener, no persisted preference. Every
  `dark:` variant in the codebase is therefore dead: ~600 occurrences across
  pages/components (e.g. `Orders.jsx` 46, `Shipping.jsx` 43, `Integrations.jsx` 61).
  The app is light-only in practice, and all dark-mode styling is unverified
  and unverifiable from the UI. The prior audit's "backdrop fix" and every
  `dark:` rule were written against a mode users cannot reach.
- **Fix:** decide one: (a) ship a real toggle (persist in `localStorage`,
  apply `dark` class on `<html>` before first paint, add a `prefers-color-scheme`
  default), or (b) switch `tailwind.config.js` to `darkMode: 'media'` and
  delete the dead toggle surface — do not leave `dark:` rules that can never fire.
- **Live confirmation:** yes — QA should confirm on staging that no theme
  control exists anywhere (Settings, header, profile menu).

#### UX-02 — No error boundary: any render error or failed lazy chunk whitescreens the app
- **File:** `apps/client/src/main.jsx` (root render, no boundary);
  `apps/client/src/App.jsx:87-135` (`<Suspense>` with no boundary around 18 lazy routes).
- **Evidence:** grep for `ErrorBoundary`, `componentDidCatch`,
  `getDerivedStateFromError` returns zero hits. A single throwing component,
  or a stale chunk after a deploy (user on an old tab clicks a lazy route),
  unmounts the whole tree with a blank page and no recovery UI. This is the
  more likely real-world failure than a 401 now that auth is fixed.
- **Fix:** add a small `ErrorBoundary` (class component) around `<App />` in
  `main.jsx` and around the `<Suspense>`/`<Outlet />` in `App.jsx`, rendering
  a translated "Something went wrong — reload" card with a reload button.
- **Live confirmation:** no (code-established); QA can force it by blocking a
  chunk request, optional.

#### UX-03 — Filters, page, tab and date range are never synced to the URL — refresh and back-navigation wipe all list state
- **File:** `apps/client/src/pages/Orders.jsx:81-90,212` (only `customerId` is
  read from the URL on mount, and only `clearFilters` ever writes — it writes
  `{}`); `Products.jsx:100-101`, `Customers.jsx:49-50`, `Returns.jsx:405`,
  `Shipping.jsx:464-469`, `Members.jsx:41-42`, `Reconciliation.jsx:394`,
  `Finance.jsx:330-331`, `Analytics.jsx:68` (all `useState`, no URL sync);
  `apps/client/src/components/layout/AppShell.jsx:22-24`
  (`<div key={location.pathname}>` remounts the page on every route change).
- **Evidence:** `useSearchParams` appears in exactly two files: `Orders.jsx`
  (read-only seed) and `ResetPassword.jsx` (token). Every other list page
  keeps search/filters/page/tab/range in local state. Consequences: (1) refresh
  on a filtered Orders/Products/Customers/Returns/Shipping list resets to
  unfiltered page 1; (2) opening an order and pressing back loses the list
  position entirely, because `AppShell` remounts the page (the remount also
  replays the `page-enter` animation on every navigation); (3) a filtered view
  cannot be shared or deep-linked. The one partial exception proves the rule:
  `Orders.jsx:86` seeds `customerId` from the URL but never writes any filter
  back, so even that seed is one-way.
- **Fix:** sync the serialisable list state (search, status filters, sort,
  page, tab, date range) to URL search params on the list pages (Orders first),
  and read them as the initial state; or keep the `key={location.pathname}`
  remount only for the animation and persist list state in a small store.
- **Live confirmation:** yes — QA: filter Orders, refresh, confirm reset;
  open an order, go back, confirm filters lost.

#### UX-04 — Live search fires a request on every keystroke; no debounce anywhere
- **File:** `apps/client/src/pages/Orders.jsx:275-276` (search input →
  `setFilter('search', …)` → query key changes → refetch);
  `Customers.jsx:161`, `Products.jsx:309`, `Shipping.jsx:541-543` (same pattern
  via `FilterBar` / direct input). Grep for `debounce` returns zero hits
  (only `setTimeout` in the app is the 2s "copied" reset, `Integrations.jsx:338,347`).
- **Evidence:** each keystroke changes the React Query key, so a fast typist
  issues one request per character (query cache does not help — the key is new
  each time). `Returns.jsx:149-156` already does this correctly: the order
  lookup only fires on the Search button (`submittedSearch`), which is the
  pattern to copy.
- **Fix:** debounce the search value (~300 ms) before it enters the query key,
  or adopt the Returns explicit-submit pattern on the four list pages.
- **Live confirmation:** no (code-established); QA can watch the network tab
  while typing.

#### UX-05 — Modal has no Escape handling, no focus trap, no `aria-labelledby`, no focus return (its own comment claims Escape works)
- **File:** `apps/client/src/components/ui/Modal.jsx:5,18-21,41-44` — comment
  line 5 says "Escape / backdrop click closes it"; the component has no
  `keydown` listener at all (repo-wide grep for `Escape`/`keydown` outside
  `useClickOutside` finds only this comment). No `aria-labelledby` linking the
  `<h2>` title; no focus trap; focus is never moved into the dialog on open
  and never returned to the trigger on close. The close button is the only
  keyboard exit besides Tab-cycling out of the dialog into the page behind it.
- **Evidence:** every confirm/create/edit/delete flow in the app goes through
  this one component (`Orders.jsx`, `Products.jsx`, `Customers.jsx`,
  `OrderDetail.jsx`, `Automation.jsx`, `Reconciliation.jsx`, `Finance.jsx`,
  `Dashboard.jsx`, `Returns.jsx`), so the gap affects all of them. The mobile
  bottom-sheet behaviour itself is good (max-height, own scroll, safe-area).
- **Fix:** add an Escape `keydown` listener (close on Escape), move focus to
  the dialog (or its first focusable element) on open, trap Tab within it,
  return focus to the trigger on close, and wire `aria-labelledby` to the title
  (generate an id when `title` is present). Fix the misleading comment.
- **Live confirmation:** yes — QA: open any modal, press Escape, Tab past the
  last control, confirm focus behaviour.

#### UX-06 — Primary brand colour fails WCAG 2.2 AA contrast for normal text, in both directions
- **File:** `apps/client/tailwind.config.js:14-22` (`brand.600 #059669`,
  `brand.700 #047857`); `apps/client/src/components/ui/Button.jsx:5`
  (`bg-brand-600 text-white`); links throughout, e.g. `Orders.jsx:448`
  (`text-brand-600` order-number link), `Dashboard.jsx:177,200`
  (`text-brand-600` links), `Login.jsx:60,64`.
- **Evidence:** `#059669` on white (and white on `#059669`) is ≈ **3.8:1**,
  below the 4.5:1 AA requirement for normal text. That covers the primary
  button (white `text-sm font-medium` on brand-600) and every `text-brand-600`
  link in the app. `brand-700 #047857` is ≈ 5.0:1 and passes; the sidebar
  active state (`text-brand-700` on `brand-50`, `Sidebar.jsx:51`) is fine.
  The failure is systematic, not a one-off.
- **Fix:** darken the primary action colour for text-on-light use (use
  `brand-700` for button background and `text-brand-600` links, or darken
  `brand-600` itself to ≈ `#047857`); verify with a contrast checker after the
  change. Keep `brand-600` for large/bold display use only.
- **Live confirmation:** yes — QA: measure the computed contrast of a primary
  button and a `text-brand-600` link with a checker (values above are
  computed from the hex, not measured in-browser).

#### UX-07 — Icon-only delete button with no accessible name (Automation rule delete)
- **File:** `apps/client/src/pages/Automation.jsx:697-699` — ghost `sm` Button
  containing only `<Trash2 className="h-4 w-4" aria-hidden="true" />`, no
  `aria-label`, no text. (Verified by scanning every `<Button>`/`<button>` in
  the app for icon-only content without a label — this is the only one; the
  earlier literal-`<button>` scan missed it because it is the `Button`
  component.)
- **Evidence:** a screen-reader user hears an unnamed button next to "Edit"
  in every rule row; the action is destructive (opens the delete confirm at
  `Automation.jsx:880`). Sighted users only see a bare trash icon. Contrast
  with the same table's toggle checkbox (`Automation.jsx:667-672`), which
  correctly has `aria-label`.
- **Fix:** add `aria-label={t('common.delete')}` (or a rule-specific label) to
  that Button. Audit rule: every icon-only `Button` must carry `aria-label`.
- **Live confirmation:** no (code-established).

### Medium

#### UX-08 — Mobile nav drawer: no Escape, no focus handling, and no scroll container (14 items can clip)
- **File:** `apps/client/src/components/layout/Sidebar.jsx:60-88` — drawer
  wrapper has `role="dialog" aria-modal="true"` but no Escape listener, no
  focus trap/return, and the `<aside className="absolute inset-y-0 start-0 w-64 …">`
  has **no `overflow-y-auto`** (the desktop sidebar does, line 102). 14 nav
  items + header ≈ 600px+ of content.
- **Evidence:** on a short viewport (e.g. landscape phone) the bottom items
  (Billing, Settings) can be unreachable — there is no scroll container to
  reach them. Backdrop click and the X button are the only exits.
- **Fix:** add `overflow-y-auto` to the mobile `<aside>`, add Escape handling
  and focus return (share the same hook the Modal fix in UX-05 introduces).
- **Live confirmation:** yes — QA: open the drawer on a short/landscape
  viewport and check the last items are reachable; press Escape.

#### UX-09 — No scroll restoration on route change
- **File:** `apps/client/src/App.jsx`, `src/main.jsx`,
  `src/components/layout/AppShell.jsx` — grep for `ScrollToTop`, `scrollTo`,
  `document.title` returns zero hits.
- **Evidence:** React Router does not restore scroll by itself. Navigating
  from a scrolled list (e.g. Orders page 2) to a detail page can land the user
  mid-page on the new view; the `key={location.pathname}` remount in
  `AppShell.jsx:22` does not reset scroll either.
- **Fix:** add a `ScrollToTop` component that scrolls to top on pathname change
  (except when navigating back, if desired).
- **Live confirmation:** yes — QA: scroll a list, open a row, confirm the
  detail page's scroll position.

#### UX-10 — Header dropdowns: outside-click/Escape work, but no focus management or arrow-key navigation
- **File:** `apps/client/src/hooks/useClickOutside.js` (pointerdown + global
  Escape, no focus handling); `components/layout/UserMenu.jsx:22-66`
  (`role="menu"`, single `menuitem`, no focus move on open, no focus return);
  `LanguageSwitcher.jsx:25-52` and `WorkspaceSwitcher.jsx:26-66`
  (`role="listbox"` with `role="option"` buttons, no `aria-activedescendant`,
  no arrow-key support).
- **Evidence:** opening a menu leaves focus on the trigger; Tab moves through
  the page behind the open menu; Escape closes it (via the global listener)
  but focus is only on the trigger by luck, not by design. The `listbox`
  pattern with button options is functional with Tab/Enter but does not
  behave like a listbox for keyboard users.
- **Fix:** on open, move focus to the first menu item / selected option;
  support ArrowUp/Down (and Home/End) within the menu; return focus to the
  trigger on close/Escape. Keep `useClickOutside` for pointer dismissal.
- **Live confirmation:** yes — QA: keyboard-only open/navigate/close of all
  three header menus.

#### UX-11 — Tabs are `role="tab"` without tab panels: no `aria-controls`, no `tabpanel`, no arrow-key nav
- **File:** `apps/client/src/pages/Orders.jsx:250-258` (`role="tablist"` /
  `role="tab"` + `aria-selected`, buttons switch list/duplicates views, no
  panel element); `apps/client/src/pages/Finance.jsx:503-524` (same pattern
  for profit/expenses/ledger/settings, `overflow-x-auto` row).
- **Evidence:** a screen reader announces tabs that control nothing
  (no `aria-controls`, no `role="tabpanel"`), and arrow keys do not move
  between tabs (only Tab/Enter work). The visual behaviour is correct.
- **Fix:** either implement the full tab pattern (ids, `aria-controls`,
  `role="tabpanel"`, arrow-key nav) or drop the `tablist`/`tab` roles and use
  plain toggle buttons with `aria-pressed`.
- **Live confirmation:** yes — QA: screen-reader/keyboard check of both tab rows.

#### UX-12 — `aria-invalid` is only set on auth forms; required fields are not programmatically indicated elsewhere
- **File:** `apps/client/src/pages/Login.jsx:50,53`, `Register.jsx:84-97`,
  `ForgotPassword.jsx:58`, `ResetPassword.jsx:76,79` — the only 11
  `aria-invalid` occurrences in the app. `components/ui/FormField.jsx:20-24`
  renders the `*` as `<span aria-hidden="true">` with no `aria-required` on
  the control, so a screen-reader user gets no "required" cue until the
  `role="alert"` error appears after submit.
- **Evidence:** in-app forms (Products variants, Customers, Finance expense,
  Reconciliation payout, OrderDetail transition/note, Settings) show errors
  correctly via `FormField`, but the controls themselves never carry
  `aria-invalid` or `aria-required`. `FormField` already receives `error` and
  `required`, so it could set both attributes on its child.
- **Fix:** have `FormField` pass `aria-invalid={Boolean(error)}` and
  `aria-required={required}` to its child control (or set them at each
  `register()` site); keep the visual `*`.
- **Live confirmation:** no (code-established).

#### UX-13 — Heading hierarchy: `h2` is skipped almost everywhere, and section `h2`s render smaller than `h3`s
- **File:** `apps/client/src/components/ui/Card.jsx:17-19` (`CardTitle` renders
  `<h3 className="text-base font-semibold">`); every page renders `<h1
  className="page-title">` (text-2xl) then `CardTitle` h3s directly — no `h2`
  level exists in the design system. Exceptions: `Dashboard.jsx:197`
  (`h2 text-lg font-semibold`), `Products.jsx:290` low-stock (`h2 text-sm`),
  `OrderDetail.jsx:329,384,426,479,518` (`h2 text-sm font-semibold`).
- **Evidence:** (1) outline skips a level on most pages (h1 → h3);
  (2) the `h2`s that do exist are `text-sm`, **smaller** than the `h3`
  `CardTitle` (`text-base`) — visual hierarchy contradicts document hierarchy,
  most visibly on OrderDetail where five `text-sm` h2 sections sit above
  `text-base` h3s (e.g. `OrderDetail.jsx:591` inside the edit modal).
  `Billing.jsx:122` also skips the shared class and uses a bare
  `text-2xl font-bold` h1 (no `tracking-tight`, dark colour `slate-100`
  instead of `white`).
- **Fix:** introduce a real scale: page h1 (`page-title`, 2xl), section h2
  (e.g. `text-lg font-semibold`), card h3 (`CardTitle`, `text-base`);
  make OrderDetail/Dashboard/Products section titles use the h2 size; make
  Billing use `.page-title`.
- **Live confirmation:** no (code-established); QA can confirm the visual
  inversion on OrderDetail.

#### UX-14 — Touch targets below 44px on phones: `sm` buttons (32px), checkboxes (16px), inputs/selects (36px)
- **File:** `apps/client/src/components/ui/Button.jsx:15-17`
  (`sm: h-8 px-3`, `md: h-9`, `lg: h-11` — only `lg` reaches 44px);
  `components/ui/Pagination.jsx:22-42` (prev/next are `size="sm"`, 32px);
  `pages/Orders.jsx:418-428` (row checkboxes `h-4 w-4`, 16px, and row
  "View order" `size="sm"`); `pages/Orders.jsx:375-384` (bulk-bar `size="sm"`
  buttons); `pages/Automation.jsx:684-699` (edit/delete `size="sm"`);
  `components/ui/Input.jsx:19,42` (`h-9`, 36px).
- **Evidence:** the header buttons and Modal close button correctly use
  44px on mobile (`Header.jsx:14`, `Modal.jsx:38`), so the pattern exists —
  it just is not applied to tables, pagination and bulk actions, which are
  the controls most used on a phone. Sidebar nav rows are ~40px tall
  (`Sidebar.jsx:51`, `py-2.5`), just under 44px.
- **Fix:** on touch viewports use at least 44px for Pagination controls,
  table row actions and checkboxes (e.g. `min-h-11 min-w-11 sm:h-8` or a
  larger hit area via padding); keep the 36px inputs (text is 16px on mobile,
  which correctly avoids iOS zoom).
- **Live confirmation:** yes — QA: measure tap targets on a 390px viewport
  (Orders table, Pagination, Automation rows).

#### UX-15 — Dashboard silently hides the Stores card when the stores query errors
- **File:** `apps/client/src/pages/Dashboard.jsx:82,176-199` —
  `const storesAvailable = !storesQuery.isError`; the whole Stores card is
  conditional on it, with no error state. Contrast `membersQuery` (line 73):
  a 403 correctly renders `t('common.notAvailable')` inside the card.
- **Evidence:** a transient stores failure (or a permission change) makes the
  card vanish without any message — the user cannot tell "no stores" from
  "stores failed to load". The same silent-hide pattern is not used elsewhere
  on the page.
- **Fix:** render the card with an error state + Retry (same pattern as the
  members card / the list-page error states).
- **Live confirmation:** yes — QA: force the stores request to fail and
  confirm the card disappears with no message.

#### UX-16 — Analytics is the heavyweight route: 466 KB chunk (121 KB gzip), recharts bundled whole
- **File:** `apps/client/dist/assets/Analytics-DESeSc3S.js` (466,202 bytes;
  121,411 gzip); `apps/client/vite.config.js:22-33` (manual chunks split
  react/query/forms/ui, but recharts stays inside the Analytics chunk);
  `apps/client/src/pages/Analytics.jsx:329,357,386` (three fixed `h-72`
  `ResponsiveContainer` charts).
- **Evidence:** lazy-loading works (every page except Login/Register is a
  separate chunk, `App.jsx:12-30`), and the entry `index-*.js` is only
  207 KB (62 KB gzip) — but Analytics alone is ~2.2× the entry chunk, so the
  first visit to Analytics on a slow connection is the slowest navigation in
  the app. `chunkSizeWarningLimit` is 600 KB, so the build does not even warn.
- **Fix:** consider lazy-loading the chart section inside Analytics (or
  importing only the recharts modules used); lower `chunkSizeWarningLimit`
  to ~250 KB so regressions warn. Not urgent.
- **Live confirmation:** no (measured from `dist/`); QA can time the first
  Analytics navigation on a throttled connection.

### Low

#### UX-17 — Date-range pairs accept end < start with no client-side validation
- **File:** `apps/client/src/pages/Orders.jsx:340,344`,
  `Finance.jsx:470,478`, `Reconciliation.jsx:539,542`,
  `Analytics.jsx:244,247`, `Shipping.jsx:565,568`,
  `Products.jsx:978,981` (performance modal). All are plain `type="date"`
  inputs wired straight into the query; none validates `startDate <= endDate`.
- **Evidence:** an inverted range silently returns an empty report/list with
  no hint that the range itself is wrong. (Related known item D6 covers the
  UTC default; this is the separate missing-validation gap.)
- **Fix:** validate the pair (inline hint or disable submit) on the six
  range pickers; set `min`/`max` attributes between the two inputs.
- **Live confirmation:** yes — QA: pick end before start on Orders and
  confirm the empty result with no message.

#### UX-18 — No unsaved-changes protection on dirty forms (Settings, product/variant forms, rule builder)
- **File:** `apps/client/src/pages/Settings.jsx:146` (submit is correctly
  disabled with `!isDirty`, but nothing stops navigation away);
  `Products.jsx:425-426,501-510`, `Automation.jsx:179-375` (modal forms —
  closing discards the draft; reopening resets it, `Products.jsx:226,232`).
- **Evidence:** drafts survive a modal close (the form component stays
  mounted) but are wiped on the next open; navigating away from a dirty
  Settings form loses the changes with no prompt. This is standard modal
  behaviour, but Settings is a full page with no guard.
- **Fix:** low priority — add a `beforeunload` / router-blocker prompt for
  dirty Settings (and optionally product) forms; document that modal close
  keeps the draft until reopen.
- **Live confirmation:** no.

#### UX-19 — No per-page document title; unknown routes silently redirect to `/`
- **File:** `apps/client/index.html:11` (static `<title>COD Commerce OS</title>`);
  `apps/client/src/App.jsx:133` (`<Route path="*" element={<Navigate to="/" replace />} />`).
  No `document.title` update anywhere (grep returns zero hits).
- **Evidence:** every page shares one tab title (bad for multi-tab use and
  screen-reader orientation), and a mistyped or stale deep link (e.g.
  `/orders/old-id`) silently lands on the dashboard instead of a 404, which
  also masks broken links.
- **Fix:** set `document.title` per route (page title + app name) in
  `AppShell` or a small hook; add a real `NotFound` route for `*`.
- **Live confirmation:** no.

#### UX-20 — Focus-ring colour defaults to Tailwind blue on secondary/outline/ghost buttons — a competing accent
- **File:** `apps/client/src/components/ui/Button.jsx:5-9` — only `default`
  and `destructive` set a ring colour (`ring-brand-500` / `ring-red-500`);
  `secondary`, `outline` and `ghost` get `focus-visible:ring-2` with
  Tailwind's default blue ring. `Input.jsx`/`Select` correctly use
  `ring-brand-500`.
- **Evidence:** keyboard focus on most secondary buttons shows a blue ring
  in an otherwise emerald/slate app — a second accent colour that appears
  only on focus.
- **Fix:** add `focus-visible:ring-brand-500` to the three variants (or set a
  shared ring colour on the base class).
- **Live confirmation:** yes — QA: Tab to a secondary/outline button and
  confirm the ring colour.

#### UX-21 — `text-slate-400` used for real text fails AA (≈3.0:1 on white)
- **File:** `apps/client/src/pages/Members.jsx:217`
  (`text-xs text-slate-400`, "invited by" line);
  `apps/client/src/components/layout/AuthLayout.jsx:24`
  (`text-xs text-slate-400`, app tagline under every auth card).
  `Input.jsx` placeholder `text-slate-400` is the same colour (placeholders
  are exempt from the strict AA text rule but are hard to read at 3.0:1).
- **Evidence:** `text-slate-500` (≈4.8:1, passes) is used for the same kind of
  secondary text everywhere else, so these two spots are outliers. Icon uses
  of `text-slate-400` (search icon, arrows, EmptyState icon) are decorative
  and fine.
- **Fix:** change the two text usages (and the placeholder colour) to
  `text-slate-500`.
- **Live confirmation:** yes — QA: measure the two spots.

#### UX-22 — Billing page title does not use the shared `.page-title` class
- **File:** `apps/client/src/pages/Billing.jsx:122`
  (`<h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">`)
  vs `.page-title` in `src/index.css:60-62`
  (`text-2xl font-bold tracking-tight … dark:text-white`). 14 of 15 titled
  pages use `.page-title`; Billing is the outlier (also `Billing.jsx:134`
  `text-xl` for the plan name, where Dashboard/Analytics use `text-2xl` for
  KPI values).
- **Fix:** use `page-title` / `page-subtitle` on Billing.
- **Live confirmation:** no.

#### UX-23 — Analytics chart palette is hardcoded hex outside the design tokens, with no dark variant
- **File:** `apps/client/src/pages/Analytics.jsx:54`
  (`PIE_COLORS = ['#7c3aed', '#0ea5e9', '#f59e0b', '#ef4444', '#22c55e',
  '#64748b', '#ec4899']`) and fills at lines 336-338, 364-366 — purple,
  sky, amber, red, green, slate, pink, none of which is a `brand`/`ink`
  token. Recharts `<Tooltip>`/`<Legend>` use default (white) styling.
- **Evidence:** the only hardcoded hex in the whole client; the chart is the
  one place a second accent family (purple/pink) appears. In dark mode (if
  UX-01 is ever fixed) the white tooltip/legend would clash.
- **Fix:** move the palette into the Tailwind theme (or derive from tokens)
  and style Tooltip/Legend for both themes.
- **Live confirmation:** yes — QA: confirm chart colours/legend on staging.

#### UX-24 — List pages use a centred Spinner, not Skeletons — loading causes layout shift
- **File:** `apps/client/src/components/ui/Skeleton.jsx` is only used in
  `App.jsx:37-49` (route fallbacks). Every list page renders a centred
  `<Spinner>` while loading, e.g. `Orders.jsx:404-406`,
  `Products.jsx`, `Customers.jsx:188`, `Returns.jsx:473`.
- **Evidence:** table/card layout appears only after data arrives (shift from
  spinner to full table); the Skeleton primitive exists but is unused for
  content loading. Not a defect, a polish gap.
- **Fix:** use `Skeleton` rows for the table/card area on the busiest list
  pages (Orders, Products, Finance) — low priority.
- **Live confirmation:** no.

#### UX-25 — No designed focus-visible style on raw links/buttons — keyboard focus falls back to the browser default outline
- **File:** `apps/client/src/components/layout/Sidebar.jsx:44-61` (NavLink),
  `pages/Dashboard.jsx:261-281` (step rows), `pages/Finance.jsx:506-521`
  (tab buttons), `pages/Orders.jsx:447-451` (order-number link),
  `pages/Automation.jsx:657-659` (rule-name button), `components/ui/Modal.jsx:38-44`
  (close button). Grep for `focus-visible` outside `Button.jsx`/`Input.jsx`
  returns zero hits.
- **Evidence:** `Button`/`Input`/`Select` have a designed 2px brand ring;
  every other interactive element relies on the browser's default outline,
  which is thin and inconsistent with the designed ring.
- **Fix:** add a shared `focus-visible:ring-2 focus-visible:ring-brand-500
  focus-visible:ring-offset-2 rounded-lg` treatment (utility class in
  `index.css`) and apply it to NavLinks, step rows, tab buttons, table links
  and the Modal close button.
- **Live confirmation:** yes — QA: Tab through the sidebar and a table and
  confirm the focus indicator is visible in both themes.

#### UX-26 — Orders table has two controls to the same destination per row (redundant tab stops)
- **File:** `apps/client/src/pages/Orders.jsx:447-451` (order-number `<Link
  to={/orders/${o.id}}>`) and `Orders.jsx:476-480` (ghost "View order"
  `<Button>` navigating to the same URL).
- **Evidence:** every row has two tab stops leading to the same page. Minor,
  but it doubles keyboard navigation cost on a 20-row page.
- **Fix:** keep the link, drop the button (or keep the button and make the
  number plain text).
- **Live confirmation:** no.

#### UX-27 — Members invite-link copy failure is silent; Integrations handles the same case with an error message
- **File:** `apps/client/src/pages/Members.jsx:101-110` — `copyInviteLink`
  catches clipboard failure and does nothing (the link stays visible in the
  read-only field, per the comment); `Integrations.jsx:333-358` shows
  `t('integrations.sendit.copyFailed')` on the same failure, with an
  `execCommand` fallback.
- **Evidence:** inconsistent handling of the same failure; on Members the user
  gets no feedback that the copy did not happen.
- **Fix:** mirror the Integrations pattern (error message + fallback) on Members.
- **Live confirmation:** no (code-established); QA can test in a
  non-secure context.

#### UX-28 — Integrations message-log table uses a raw `<table>` instead of the shared `Table` component
- **File:** `apps/client/src/pages/Integrations.jsx:698-699`
  (`<table className="w-full text-sm">` inside a manual `overflow-x-auto`
  wrapper) vs `components/ui/Table.jsx` (uppercase header, hover rows,
  `px-4 py-3` cells).
- **Evidence:** the log table's header is not uppercased and rows have no
  hover state, unlike every other table in the app. Not an overflow risk —
  the wrapper is present — purely a consistency gap.
- **Fix:** swap to the shared `Table`/`TableHeader`/`TableRow`/`TableCell`
  primitives.
- **Live confirmation:** no.

#### UX-29 — `index.html` has no `theme-color` meta (mobile browser chrome colour)
- **File:** `apps/client/index.html:6-10` — viewport has
  `viewport-fit=cover` (good) but no `theme-color`.
- **Evidence:** on phones the browser chrome defaults instead of matching
  the app's slate/white header. One-line fix.
- **Fix:** add `<meta name="theme-color" content="#ffffff">` (and a dark
  value once UX-01 is resolved).
- **Live confirmation:** no.

## 3. Checked and NOT defects (so the QA worker does not re-file them)

- **API client / 401:** zero direct `fetch()`/`axios` calls outside
  `services/api.js` (the only `fetch` in the file is the `/auth/refresh`
  call inside `doRefresh`, `api.js:125-135`); every service goes through the
  shared client, which retries once on 401 and dispatches
  `cco:unauthorized`; `AuthContext.jsx:76-85` listens and clears the session;
  `upload()`/`download()` have the same refresh-once rule. Verified by grep.
- **No dead buttons / empty handlers / nested buttons:** grep for
  `onClick={() => {}}`, no-op handlers and button-in-button returns nothing.
  The only `div onClick` usages are the Modal/drawer backdrops
  (`Modal.jsx:22`, `Sidebar.jsx:66`), both `aria-hidden` and intentional.
- **Duplicate-submission guards:** submit buttons are disabled while their
  mutation is pending on every form checked (Login, Register, Customers,
  Orders bulk, OrderDetail transitions, Products, Automation rules/tasks,
  Billing plan/feedback, Analytics NL ask, Returns create).
- **Form resets:** `reset()` is called on success for every modal form
  checked (Customers, Dashboard store, Members invite, OrderDetail
  transition/note/edit, Orders tag, Products create/edit/stock, Returns).
- **Labels/placeholders:** `FormField` (label + hint/error + `role="alert"`)
  is used consistently; filter labels wrap their controls; search inputs
  have `aria-label`; `htmlFor`/`id` pairing is present on all sampled forms.
- **RTL:** logical properties (`start-`/`end-`, `ms-`/`me-`/`ps-`/`pe-`,
  `text-start`) throughout; no physical `left-`/`right-` positioning found;
  `rtl:rotate-180` on chevrons/arrows; `dir="ltr"` on phone numbers, money
  and chart containers; `document.documentElement.dir` set from locale
  (`LanguageContext.jsx:57-58`).
- **Icons:** Lucide only; sizes consistent (68× `h-4 w-4`, 14× `h-3.5`,
  8× `h-5`); decorative icons carry `aria-hidden="true"` almost everywhere.
- **Keys:** stable ids everywhere; the only index keys are two static
  lists (`components/ai/OrderAiPanel.jsx:114`, `pages/Orders.jsx:839`) —
  harmless.
- **Invalid DOM nesting:** no `div`-in-`p`, `button`-in-`button` or similar
  found (checked with multiline grep); `dl > div > dt/dd` is valid HTML.
- **Reduced motion:** `index.css:74-85` collapses all animations/transitions
  to 0.01ms under `prefers-reduced-motion` and disables smooth scrolling —
  covers `.animate-rise`, `.animate-pop`, `.animate-fade`, `animate-pulse`
  (Skeleton) and the `active:scale` button press.
- **iOS zoom:** inputs are `text-base` (16px) below the `sm` breakpoint,
  so the keyboard does not zoom the page (`Input.jsx:20`).
- **Clipboard:** both copy flows have `try/catch` with a visible fallback
  (Members keeps the link visible; Integrations falls back to
  `execCommand('copy')` + error message).
- **OrderDetail transition note:** the UI requires a note exactly when the
  server does (delivered/cancelled, `OrderDetail.jsx:548-552`).
- **Settings currency:** the permanently disabled currency select has an
  explanatory hint (`settings.currencyLocked`, `Settings.jsx:115`).
- **Reconciliation payout gating:** creation/dispute buttons are hidden for
  non Owner/Admin, matching the server's 403 (`Reconciliation.jsx:400-407`).
- **`vercel.json` SPA fallback is correct:** rewrites in order —
  `/api/:path*` → Railway backend, then `/(.*)` → `/index.html` — so the
  catch-all covers all routes including `/orders/:id`, and the `/api` rule
  listed first means API calls are not swallowed by the fallback.
- **Lazy loading:** works — Login/Register eager, all 18 other routes lazy
  (`App.jsx:12-30`); entry chunk 207 KB (62 KB gzip); total `dist/` 1.4 MB.
- **Query defaults:** `lib/queryClient.js` — queries retry twice except 401,
  mutations never retry, `refetchOnWindowFocus: false`, `staleTime` 60s.
- **No images:** the app renders no `<img>` at all, so there is no alt-text
  debt (and no missing-asset risk).
- **`console.*`:** exactly one, dev-only i18n missing-key warn
  (`LanguageContext.jsx:65`).

## 4. Prior-audit items referenced, not re-reported

| Prior ID | Item | Status here |
|---|---|---|
| D1 | No manual order-create UI | Still absent; out of scope for this audit's new-findings count |
| D2 | No WhatsApp-send UI | Still absent |
| D3 | No Sendit picker / test-parcel UI | Still absent |
| D6 | UTC vs Africa/Casablanca date defaults | Still present in `services/finance.js` `defaultFinanceRange`; UX-17 is the separate missing-validation gap |
| D7 | `Date.now()` action ids (`Automation.jsx:338`) | Still present |
| D8 | Free-text Sendit pickup city/district | Still present |
| D4/D5 | 401 handling / cookie policy | Fixed in tree (see STAGING_401_AUDIT §2); verified present in `services/api.js` + `contexts/AuthContext.jsx` |
| — | `retry: false` on every query | Noted in prior audit §4; 48 sites, unchanged |
| — | Modal/drawer backdrop lightened | Present (`Modal.jsx:22`, `Sidebar.jsx:66`, `slate-950/30` + blur + fade) |

## 5. What needs live-browser confirmation (for the QA worker)

- **UX-01** — confirm no theme control exists anywhere on staging.
- **UX-03** — filter Orders → refresh (expect reset); open order → back (expect filters lost).
- **UX-05** — Escape / Tab-trap / focus return in any modal.
- **UX-06 / UX-21** — measure computed contrast of primary button, `text-brand-600` link, Members "invited by", auth tagline.
- **UX-08** — drawer on a short/landscape viewport: last items reachable? Escape?
- **UX-09** — scroll position after list → detail navigation.
- **UX-10** — keyboard-only use of the three header menus.
- **UX-11** — screen-reader/keyboard check of Orders + Finance tab rows.
- **UX-14** — measure tap targets at 390px (Orders table, Pagination, Automation rows).
- **UX-15** — force the stores request to fail; confirm the card vanishes silently.
- **UX-17** — inverted date range on Orders; confirm empty result with no message.
- **UX-20 / UX-25** — Tab to a secondary button / sidebar link; confirm ring visibility and colour.
- **UX-23** — chart colours/legend/tooltip on staging.
- **UX-16** — time the first Analytics navigation on a throttled connection (optional).

No live confirmation needed (code-established): UX-02, UX-04, UX-07, UX-12,
UX-13, UX-18, UX-19, UX-22, UX-24, UX-26, UX-27, UX-28, UX-29.
