# Unified Design System — COD Commerce OS

- **Date:** 2026-12-11. **Status:** proposal, built on the premium redesign pushed as `961b52c` (29 audit findings fixed) and on the comprehensive diagnosis of the same day (`docs/COMPLETE_UI_UX_AUDIT.md`, findings DIAG-01–DIAG-46). This document does **not** rebrand anything: it codifies what the redesign already established and names the few remaining duplicates/gaps so future work stops drifting. No code has been changed by this proposal; Waha approves before any redesign begins.
- **Scope:** `apps/client` only (React + Vite + Tailwind 3.4 SPA). Single source of truth for tokens: `apps/client/tailwind.config.js` (colours, font, `shadow-card`) + `apps/client/src/index.css` (`.page-title`, `.page-subtitle`, `.section-title`, `.focus-ring`, keyframes) + `apps/client/src/lib/chartPalette.js` (chart hex mirror — Recharts needs hex strings, Tailwind classes cannot be fills).
- **Principles:** (1) Unify, don't rebrand — emerald primary, dark-navy dark mode, Inter, MAD money, EN/FR/AR with RTL stay. (2) One primitive per job — if a pattern exists in `components/ui/`, pages must use it, not hand-roll it. (3) No hardcoded colour/size outside a token. (4) Every new string needs en/fr/ar parity (1,192 keys, 0 missing — a redesign that adds copy without all three locales leaks raw `section.key` text). (5) Accessibility is a token property, not a polish step — contrast ratios are stated per token.

## 1. Colour

### 1.1 Brand (exists — keep, with the display-only rule)

| Token | Hex | Use | Contrast | Status |
|---|---|---|---|---|
| `brand-50` | `#ecfdf5` | Active-nav background, success-banner background, icon-chip background | brand-700 on brand-50 = **5.21:1** | Exists |
| `brand-100` | `#d1fae5` | Success badge background (light) | — | Exists |
| `brand-300` | `#6ee7b7` | Dark-mode success badge text | — | Exists |
| `brand-500` | `#10b981` | Focus ring (`ring-brand-500`), `::selection` tint (`brand-500/30`), dark-mode success tint (`brand-500/15`, `/10`) | Ring only, never text | Exists |
| `brand-600` | `#059669` | **Display / large-text / decorative icons only** | White on brand-600 = **3.77:1 — fails AA normal text** | Exists, **restricted**. Current uses are all legal: `text-brand-600` on Lucide icons (`Dashboard.jsx`, `OrderAiPanel.jsx`, `WorkspaceSwitcher.jsx`, `LanguageSwitcher.jsx` check marks, `ForgotPassword`/`ResetPassword` success icons) and the one decorative icon chip in `Integrations.jsx:552`. Never use for body text, links, or button backgrounds. DIAG-14: audit the remaining icon uses — `brand-600` → `brand-700` for icons, or document icon use. |
| `brand-700` | `#047857` | **Primary action colour**: primary button background, all text links, active nav text, sidebar collapsed logo chip, skip-link background, `404` numerals, `accent-brand-700` | White on brand-700 = **5.48:1**; brand-700 on white = 5.48:1; brand-700 on brand-50 = 5.21:1 — all pass AA (≥4.5:1) | Exists (redesign changed it from brand-600) |
| `brand-800` | `#065f46` | Primary button hover, link hover | White on brand-800 = **7.68:1** | Exists (added in redesign) |

### 1.2 Neutrals — light mode (exists)

Page background `bg-slate-50`; surface `bg-white`; borders `border-slate-200` (cards), `border-slate-300` (inputs), `border-slate-100` (inner dividers, table rows); primary text `text-slate-900`; secondary text `text-slate-500` (**4.76:1** on white — the redesign's replacement for `text-slate-400`, which was 2.56:1); tertiary/decorative-only `text-slate-400` (search icon in `FilterBar.jsx`, `EmptyState` icon, Modal close `X` — never for readable text); muted text on dark surfaces `text-slate-300`; table cell text `text-slate-700`.

### 1.3 Neutrals — dark mode (exists, now reachable)

Theme choice persisted in `localStorage` key `cco.theme`: `light` / `dark` / `system` (default `system` = `prefers-color-scheme`, live-tracked); `dark` class on `<html>` applied **before first paint** by the inline script in `index.html`; control in Settings (Light/Dark/System radios) + compact control in the header `UserMenu`; `theme-color` meta syncs (`#ffffff` light / `#0a0f1c` dark) via `src/lib/theme.js` + `src/contexts/ThemeContext.jsx`. Dark tokens (`tailwind.config.js` `ink` scale): page `ink-950 #0a0f1c`; card surface `ink-900 #0f172a`; raised/modal surface `ink-850 #131c31` (Modal panel); borders `ink-700 #243145`, hover `ink-800 #1a2438`, `ink-800/60` table-row hover; secondary `ink-600 #334155` (input borders/backgrounds). Dark secondary text is `dark:text-slate-400` — this is **intentional and kept**: slate-400 on ink-900 passes where it failed on white; do not "fix" it to slate-500. The ~600 pre-existing `dark:` rules are live now, not dead code. DIAG-22: audit the remaining light-only classes and document ink-850 vs ink-900.

### 1.4 Semantic colours (exists — standardise the pairs, don't invent new ones)

| Meaning | Light | Dark | Use |
|---|---|---|---|
| Success | `bg-brand-50 text-brand-700` / badge `bg-brand-100 text-brand-700` | `bg-brand-500/10 text-brand-300` / badge `bg-brand-500/15 text-brand-300` | Delivered/settled/success banners, success badges |
| Danger | `bg-red-50 text-red-700`, badge `bg-red-100 text-red-700`, button `bg-red-600` hover `red-700`, ring `red-500` | `bg-red-500/10 text-red-300` / badge `bg-red-500/15 text-red-300` | Errors (`role="alert"`), destructive buttons, cancelled |
| Warning | `bg-amber-50 text-amber-700`, badge `bg-amber-100 text-amber-700` | `bg-amber-500/10 text-amber-300` / badge `bg-amber-500/15 text-amber-300` | Low-stock banner, returned/pending, warnings |
| Info | Badge `bg-sky-100 text-sky-700` | Badge `bg-sky-500/15 text-sky-300` | Deterministic-AI badge, info badges |

**Replaces a duplicate:** the old `bg-black/50` modal/drawer backdrop is gone — the single backdrop token is `bg-slate-950/30` + `backdrop-blur-[2px]` + `animate-fade` (see §7). DIAG-13: the three success greens (`brand-50/700`, `emerald-50/700`, `green-50/700`) collapse to the single success pair above via the shared `Notice` (§10). **New token needed:** none for colour; the gap is an *error border* (see §5).

### 1.5 Chart palette (exists — keep as the only hardcoded hex)

`chart.*` in `tailwind.config.js`, mirrored in `src/lib/chartPalette.js` (`CHART_COLORS`): violet `#7c3aed` (settled revenue), sky `#0ea5e9`, amber `#f59e0b` (expected revenue / returned), red `#ef4444` (cancelled), green `#22c55e` (net profit / delivered), slate `#64748b`, pink `#ec4899`. Tooltip: light `#ffffff` bg / `#e2e8f0` border / `#0f172a` text; dark `#131c31` / `#243145` / `#f1f5f9`; 12px; `borderRadius 0.5rem`. Legend 12px, light `#475569`, dark `#cbd5e1`. Rule: no chart colour may be introduced outside `chart.*` + `chartPalette.js`.

### 1.6 Status / badge mapping (exists — codify, don't recolour)

`Badge` variants in `components/ui/Badge.jsx`: `default` (slate), `success`, `warning`, `danger`, `info`, `outline`. `RoleBadge` mapping is fixed: owner→success, admin→info, manager→warning, operator→default, viewer→outline (used once, `Members.jsx`). `StatusBadge` takes a caller-supplied value→variant map; the order-lifecycle maps live in `src/lib/orderStatus.js` and are **not** changed by this system — the redesign only requires that every status/payment/shipping/settlement badge on every page go through `StatusBadge`/`Badge` (no hand-rolled coloured spans). Badge shape (all variants): `inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium`. DIAG-28: OrderDetail's three header pills get labels ("Status: …", "Payment: …", "Shipping: …") so identical words never repeat unlabeled.

## 2. Typography (exists, with two gaps)

- **Font stack (exists):** `Inter, ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif` (`tailwind.config.js` `fontFamily.sans`, `index.css` base). No second font family is introduced. Arabic renders in the same stack (system Arabic fallback); no Arabic-specific font is specified — keep it that way unless Waha asks.
- **Scale (exists since redesign — use exactly this, no ad-hoc sizes):**

| Level | Class / element | Size / weight / line-height | Where |
|---|---|---|---|
| Page title | `.page-title` (`h1`) | `text-2xl` (24px), `font-bold`, `tracking-tight` | One per page, every titled page |
| Page subtitle | `.page-subtitle` | `text-sm`, `text-slate-500` / `dark:text-slate-400` | Directly under the `h1` |
| Section title | `.section-title` (`h2`) | `text-lg` (18px), `font-semibold` | Page sections |
| Card title | `CardTitle` (`h3`) | `text-base` (16px), `font-semibold` | Every `CardHeader` |
| Card description | `CardDescription` | `text-sm`, slate-500 | Under a card title |
| Body | default | `text-sm` (14px) in tables/cards; `text-base` (16px) in form inputs on phones (see §5) | — |
| Label | `Label` (`components/ui/Input.jsx`) | `text-sm font-medium`, slate-700 / dark slate-300, `mb-1.5` | Every form field |
| Caption / hint / helper | `FormField` hint, `Pagination` text | `text-xs`, slate-500 | Hints, "Showing X–Y of Z", counts |
| KPI value | (page-level, Dashboard/Finance) | `text-2xl font-bold` | KPI cards |

- **Numbers / money (exists):** integer centimes everywhere, rendered by `lib/utils.js` `formatMoney`/`formatMoneyMinor`; MAD values, order numbers (`CMD-000001`), SKUs, phone numbers and tracking numbers are wrapped in `dir="ltr"` islands. DIAG-29: `formatMoney` formats negatives as "MAD -210.00" (locale-correct) and normalises `-0` to `0`. DIAG-19: add a shared `formatPercent` (replaces 10 inlined `(x * 100).toFixed(1) + '%'` sites) and use `formatMoney` in Billing (replaces the hardcoded `` `${(plan.priceMinor / 100).toFixed(2)} MAD` ``). **New token needed:** a mono font for identifiers — today they render in Inter with no `font-mono` token anywhere in the config. Add `fontFamily.mono: ['ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace']` and use it for order numbers, SKUs and tracking numbers only (Shipping tracking column is the first adopter). This is a new token, not a rebrand.
- **Rules:** never skip a heading level (`h1` → `h2` → `h3`); never use `text-slate-400` for readable text in light mode; links are always `text-brand-700 hover:text-brand-800` (never `text-brand-600`); truncations use `truncate` + `title`/`aria-label` (workspace name in `WorkspaceSwitcher` is the pattern: `max-w-36 sm:max-w-56`). DIAG-17: use `.section-title` for all h2s; the 14+ raw `text-sm` h3s are promoted to `CardTitle` or a shared small-heading style.

## 3. Spacing, radius, shadow, layout (exists — codify the grid)

- **Spacing scale:** Tailwind default 4px scale; page sections `space-y-6` (DIAG-31: OrderDetail's `space-y-4` root becomes `space-y-6`); grids `gap-4`; form stacks `space-y-4`; field internals `space-y-1` (`FormField`); header/footer rows `gap-2` / `gap-3`. Page shell: `main` is `mx-auto w-full max-w-7xl px-4 pb-16 pt-6 lg:px-8` (`AppShell.jsx`); content padding shifts `lg:ps-64` / `lg:ps-16` with the sidebar state. Card: `CardHeader px-5 py-4` (with `border-b`), `CardContent px-5 py-4`; table cards use `p-0` (table bleeds to the card edge). Filter rows: `flex flex-wrap items-center gap-3` (`FilterBar.jsx`). DIAG-12: Billing's extra root `p-6` is deleted.
- **Radii (exists):** controls `rounded-lg`; cards `rounded-xl`; badges/pills `rounded-full`; modal `rounded-xl` on desktop, `rounded-t-xl rounded-b-none` as a bottom sheet on phones; icon chips `rounded-lg` (`h-10 w-10` provider chips, `h-12 w-12` empty-state circle is `rounded-full`).
- **Shadows (exists, one gap):** `shadow-card: 0 1px 2px rgb(0 0 0 / 0.06), 0 1px 3px rgb(0 0 0 / 0.08)` is the only custom shadow and the only shadow cards use. Modal/drawer use ad-hoc `shadow-xl`. **New tokens needed (small):** name the existing usages — `shadow-modal: shadow-xl` and `shadow-dropdown: shadow-lg` — so no new shadow value is ever invented inline; values unchanged.
- **Layout rule (exists, from the Finance Q2 fix):** any grid containing a table/card gets `min-w-0` on its children, and every table sits inside the shared `Table` wrapper (`w-full min-w-0 max-w-full overflow-x-auto contain-paint`) — `contain-paint` is what stopped a 636px table leaking into page-level horizontal scroll at 320px. DIAG-06: apply the same containment to Analytics (39px overflow at 390px). DIAG-35: make `min-w-0` part of `Card` or the grid pattern. Never put `overflow-x: clip` on a page root (it masks every page's overflow).

## 4. Buttons (exists — complete the matrix)

`components/ui/Button.jsx`. Base: `inline-flex items-center justify-center gap-2 rounded-lg font-medium transition-all`, `active:scale-[0.98]`, focus `focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2` (ring colour per variant, all brand except destructive).

| Variant | Rest | Hover | Focus ring | Disabled | Loading |
|---|---|---|---|---|---|
| `default` (primary) | `bg-brand-700 text-white` | `bg-brand-800` | `ring-brand-500` | `opacity-50 pointer-events-none` (base) | In-button `Spinner`, button disabled while pending — pattern already on every submit |
| `secondary` | `bg-slate-100 text-slate-900` / dark `bg-ink-700 text-slate-100` | `bg-slate-200` / dark `ink-600` | `ring-brand-500` | same | same |
| `outline` | `border border-slate-300 bg-transparent` / dark `border-ink-600` | `bg-slate-100` / dark `ink-800` | `ring-brand-500` | same | same |
| `ghost` | transparent | `bg-slate-100` / dark `ink-800` | `ring-brand-500` | same | same |
| `destructive` | `bg-red-600 text-white` | `bg-red-700` | `ring-red-500` | same | same |

Sizes: `sm` = `min-h-11 min-w-11 px-3 text-xs` on phones, `sm:h-8` compact on desktop; `md` = `h-11 px-4 text-sm` on phones, `sm:h-9` desktop; `lg` = `h-11 px-5 text-base`; `icon` = `h-11 w-11` phones, `sm:h-9 sm:w-9` desktop. **Rule (UX-14): 44px minimum touch target on phones for every button, pagination control, row action and checkbox hit-area** (checkboxes get a 44px `<label>` wrapper); text inputs stay 36px (`h-9`) so iOS doesn't zoom (16px text on phones). DIAG-26: standardise on `md` (36px) for page-level primaries — Integrations' all-`sm` card actions and Reconciliation's `lg` payout button come back to `md`; keep `sm` only for in-table row actions. **New variant needed:** `tertiary` is **not** added — no use for a third text-only style beyond `ghost`; adding one would create a duplicate. A `danger-ghost` variant replaces the `text-red-600` class overrides on delete buttons. Icon-only buttons **must** carry an `aria-label` (UX-07). Duplicate accessible names are forbidden: an empty-state action and its header action for the same command get distinct `aria-label`s (Q5 pattern).

## 5. Inputs & forms (exists — one new state)

`components/ui/Input.jsx` (`Input`/`Select`/`Textarea`, all `forwardRef` for react-hook-form), `FormField.jsx`, `Label`.

- **Rest:** `h-9 w-full rounded-lg border border-slate-300 bg-white px-3 text-base text-slate-900 sm:text-sm` (16px on phones = no iOS zoom; 14px from `sm:` up); dark `border-ink-600 bg-ink-800 text-slate-100`. `Textarea`: same, `py-2`, `rows={3}` default in product/customer forms. `Select`: same height, native arrow.
- **Focus:** `focus:outline-none focus:ring-2 focus:ring-brand-500 focus:border-brand-500` (all three controls).
- **Placeholder:** `placeholder:text-slate-500` (redesign, was slate-400).
- **Disabled:** `disabled:cursor-not-allowed disabled:opacity-50` (currency select in Settings is the canonical permanently-disabled field, with a "locked" hint).
- **Validation (exists + one new token):** `FormField` renders label + red `*` (`aria-hidden`, with `aria-required` on the control) + error as `text-xs text-red-600 dark:text-red-400` with `role="alert"` + `aria-invalid={Boolean(error)}` on the child (UX-12). **New state needed:** an invalid-input border — today an errored field shows only the red message, the input border stays slate. Add `aria-invalid` styling to the three controls: `aria-[invalid=true]:border-red-500 aria-[invalid=true]:ring-red-500` (light) / dark `red-400` border. No new colour, no new component.
- **Date ranges (exists):** `min`/`max` attributes between the two `type="date"` inputs + inline `role="alert"` hint when end < start (UX-17, six pickers); defaults computed in `Africa/Casablanca` via `src/lib/dates.js` (`dateStringInTimezone`/`addDaysToDateString`), never UTC `toISOString()` (D6). DIAG-18: one `dateLocale(locale)` helper in `lib/utils.js` replaces the 12 copy-pasted ternaries and settles `fr-FR` vs `fr-MA` once.
- **Checkbox (new shared primitive, DIAG-20):** one `Checkbox` — 44px `<label>` hit-area, `accent-brand-700` — replacing the three current patterns (Orders' labelled accent box, Automation's browser-default blue toggle, Returns/Integrations' bare `h-4 w-4`). Automation's enabled control is decided once: toggle or checkbox, not both.
- **Form chrome:** every form is react-hook-form + zod, `noValidate`, submit disabled + spinner while pending, `reset()` on success, server error as a `role="alert"` banner above the form. Dirty-form guard: `beforeunload` prompt on Settings (UX-18); modal close keeps the draft until reopen (documented behaviour, not a bug).

## 6. Cards, tables, pagination, filters (exists)

- **Card (`Card.jsx`):** `rounded-xl border border-slate-200 bg-white shadow-card`, dark `border-ink-700 bg-ink-900`; `CardHeader` (`border-b border-slate-100 px-5 py-4`, dark `ink-800`) + `CardTitle` (`h3 text-base font-semibold`) + `CardDescription` + `CardContent` (`px-5 py-4`). **Replaces a duplicate:** pages must not hand-roll a bordered white `div` as a card — use `Card` (DIAG-34: Billing plan cards). Add a `CardTitle size="sm"` prop instead of the `className="text-sm"` overrides on Dashboard/Analytics. Nested form sections (Products variant rows, Returns, Shipping) become a shared `FormSection` card instead of three copies of `space-y-3 rounded-lg border p-3`.
- **Table (`Table.jsx`):** wrapper `overflow-x-auto contain-paint` (see §3); header `text-xs uppercase tracking-wide text-slate-500`, `px-4 py-3`, `text-start`; rows `border-b border-slate-100 hover:bg-slate-50`, dark `border-ink-800 hover:bg-ink-800/60`; cells `px-4 py-3 text-slate-700`. No sortable column headers exist anywhere (sorting is a separate select, e.g. Orders `ORDER_SORTS`) — do not add clickable headers as a side effect of the redesign. Mobile strategy stays horizontal scroll (no stacked-card tables in this round). Add `TableCell align="end"` + `MoneyCell`/`DateCell` for the ad-hoc `text-end` / `dir="ltr"` call sites.
- **Pagination (`Pagination.jsx`):** renders nothing when ≤1 page; "Showing X–Y of Z" (`text-sm text-slate-500`) + prev/next outline `sm` buttons with translated `aria-label`s (`common.previous`/`common.next`), `page / totalPages` with `aria-current="page"`.
- **FilterBar (`FilterBar.jsx`):** search input with inset `Search` icon (`ps-9`, `aria-label` = placeholder) + one labelled native `<select>` per filter + optional `children`. Used by Products, Customers, Members. DIAG-04: Orders, Finance, Reconciliation, Shipping, Automation, Returns move onto `FilterBar` (or a documented `FilterCard` extension for the 8-filter Orders case) rather than inventing a second filter component. DIAG-11: its internal `<select>` becomes the shared `Select`. Search is debounced 300ms before entering the React Query key (`useDebouncedValue.js`, UX-04); Returns' explicit-submit order lookup is the accepted alternative pattern. DIAG-05: `useListParams` URL sync + debounce are applied on Automation and Integrations too. DIAG-45: on phones the filter set collapses behind a "Filters" disclosure (Orders first).
- **KPI cards (new shared primitive, DIAG-27):** one `KpiCard` — label + value + one consistent optional affordance — replacing the three current patterns (plain, "Show breakdown" link, formula caption).

## 7. Modal — the binding rule (exists, **must be restructured**)

This is the one primitive the redesign must change structurally, because of the live defect DIAG-01: on the Products page, "New product" opens with its title and Close (X) **above the viewport, unreachable by scrolling** (first visible field is "Description"; Cancel/Create at the bottom *are* reachable), reproduced at 1920px desktop and on Waha's phone, and reproduced locally at 390/1280/1920 with the root cause proven in the live DOM.

**Step 0 — fix the root cause (proven):** `.page-enter`'s retained `transform: translateY(0)` (fill-mode `both`) makes it a containing block for `position: fixed` descendants, so the Modal's `fixed inset-0` overlay is positioned to the page box instead of the viewport. Remove the containing-block effect — drop `both` fill / clear the transform after the animation ends (or animate opacity only), or render the Modal via `createPortal` to `document.body`. This is the fix; the restructure below makes the defect structurally impossible even if a second mechanism contributes. The mobile drawer is unaffected (it renders outside `.page-enter`).

**Modal rule (new structure, same look):**

1. Panel becomes `flex flex-col` with `max-h-[calc(100dvh-2rem)]`; the scroll region is the **body only** (`flex-1 overflow-y-auto overscroll-contain`).
2. **Header is fixed:** `flex-none` header row (title `h2 text-lg font-semibold` + description + 44px close `X`) with `border-b` when the body scrolls, always visible, never scrollable. `aria-labelledby` stays wired to the generated title id (`useId`). (DIAG-02: the current header scrolls away with the panel.)
3. **Footer is fixed:** add a `ModalFooter` slot (or a `footer` prop) — `flex-none border-t px-6 py-4 flex justify-end gap-2` — always visible. Every modal's Cancel/Create/Save row moves into it (today each page hand-rolls `<div className="flex justify-end gap-2">` inside the scrollable body, e.g. `Products.jsx:523`); confirm modals keep the same footer. (DIAG-33: this also ends the `mt-6`-vs-none footer split.)
4. On open: `scrollTop = 0` on the body, and focus goes to the **dialog container itself** (`tabIndex={-1}`), not the first field — the user then Tabs into the form in order, starting from a fully visible header. DIAG-08: add an `initialFocus` option to `Modal` (default first form field) instead of focusing the X first.
5. Keep everything else: Escape closes, Tab is trapped, focus returns to the trigger, backdrop `bg-slate-950/30 + blur 2px + animate-fade`, mobile bottom-sheet (`items-end`, `max-h-[calc(100dvh-2rem)]`, `mb-[env(safe-area-inset-bottom)]`, `rounded-t-xl`), centred from `sm:`, `role="dialog" aria-modal="true"`, translated close label (`common.closeDialog`).
6. Sizes: add a `size="lg|xl"` prop with a documented rule (DIAG-15) — default `max-w-lg` for simple confirms; `max-w-2xl` for wide multi-column forms (create/edit product, customer detail, import CSV, request return, order edit). `max-w-2xl` is the widest modal in the app — no wider size is introduced.
7. **Regression gate (new, mandatory):** for every modal, at 1920px and 390px, assert title + X + first field + footer buttons are all inside the viewport bounding box on open, and after adding a second variant row (Products) / expanding the order list (Reconciliation payout). The "New product" modal is the first test case.

## 8. Dropdowns / menus (exists — one new primitive)

Header menus (`WorkspaceSwitcher`, `LanguageSwitcher`, `UserMenu`) share `useClickOutside.js` (outside pointerdown + Escape) and `useMenuKeyboard.js` (focus first/selected item on open, ArrowUp/Down/Home/End, Escape + focus return). Menu panel: `animate-pop`, `origin top right`, `rounded-xl border shadow` (new `shadow-dropdown` token, §3), `w-64` (workspace/user) / `w-44` (language); options are buttons with `role="option"`/`menuitem`, check mark on the current value, `aria-haspopup`/`aria-expanded` on the trigger. The mobile nav drawer (`Sidebar.jsx`) shares the Modal focus trap and backdrop, has `overflow-y-auto` on its `<aside>`, and its header row (`h-14`, app name + 44px X) is fixed in the same sense as §7. **New (DIAG-09):** one shared `Menu`/`Dropdown` primitive built from the two hooks — the three header menus keep their behaviour but stop reimplementing trigger + panel + roles (today `menu`/`menuitem` vs `listbox`/`option`, `w-64` vs `w-44`). DIAG-21: `.focus-ring` on the Sidebar collapse toggle and Header hamburger. DIAG-44: the UserMenu theme control gets text labels (Light/Dark/System) or a stronger active treatment.

## 9. Icons (exists)

Lucide only, no other icon set, no `<img>` anywhere in the app (so no alt-text debt). Sizes: `h-4 w-4` is the default (68 uses), `h-3.5 w-3.5` for in-button/small-row icons, `h-5 w-5` for header/modal-close/section icons, `h-6 w-6` for the `EmptyState` icon, `h-10 w-10` for success-state icons (Forgot/Reset password). DIAG-32: row-action icons standardise to `h-4 w-4` (Products/Customers currently use `h-3.5`). Decorative icons carry `aria-hidden="true"`; `strokeWidth` is never overridden. Chevrons/arrows that point "forward" get `rtl:rotate-180` (Pagination, sidebar collapse). Icon colour follows its context (`text-brand-600` decorative, `text-slate-400` decorative, `text-amber-500` warnings) — never a new accent colour. DIAG-39: repeated remove buttons get row-specific `aria-label`s (as Customers tag-remove already does).

## 10. Notices, empty, loading, skeleton (exists — name the pattern, don't add a toast)

- **There is no Toast component and none is added in this round.** The app's notification pattern is the **inline notice banner**, and it is now the standard — as one shared `Notice({tone, children})` component (DIAG-10): `rounded-lg px-3 py-2 text-sm` with `role="status"` (success: `bg-brand-50 text-brand-700`) or `role="alert"` (error: `bg-red-50 text-red-700`; warning: `bg-amber-50 text-amber-700`), dark variants with `/10` backgrounds. This replaces the ~75 copy-pasted banner class strings and collapses the three success greens (DIAG-13). A floating toast is an **optional** future enhancement, not part of unification — inventing one now would create a second notification language.
- **EmptyState (`EmptyState.jsx`):** centred, `py-12 px-6`, `h-12 w-12 rounded-full bg-slate-100` icon circle (`h-6 w-6` icon), title `text-sm font-semibold`, description `max-w-sm text-sm text-slate-500`, action `mt-5`. One action per empty state; its `aria-label` must differ from the header action (Q5). DIAG-25: the Orders empty state stops promising manual creation ("Orders imported from CSV will appear here" until D1 lands). Shipping's icon-less empty state adopts the shared pattern.
- **Loading:** `Spinner` (Loader2, `role="status"`, `animate-spin`) in buttons and inline; full-page `FullPageLoading` skeletons in `App.jsx`. **Skeleton rows** (`Skeleton.jsx`, `animate-pulse`, `aria-hidden`) are the standard for list content — already used on Orders, Products and Finance expenses; DIAG-23: extract the identical 5-row `h-10` blocks into a shared `TableSkeleton` + one `LoadingState` (fixed padding) and extend to the remaining list pages.
- **Error boundary (`ErrorBoundary.jsx`):** translated "Something went wrong — reload" card + reload button, wrapping `<App/>` and `<Suspense>`/`<Routes>`. Forbidden states render an `EmptyState`, never a blank page. DIAG-37: forbidden copy moves to `common.forbiddenTitle/Hint` (today four pages reuse `finance.*` keys).

## 11. Motion (exists)

Durations: micro 120–200ms (`.animate-pop` 150ms, `.animate-fade` 200ms, `active:scale-[0.98]` press), standard 180–300ms (`.page-enter` 250ms, `.animate-rise` 350ms, sidebar/content `transition-all duration-200`), large 250–450ms (reserved — no current use above 350ms; do not exceed 450ms). Easing is `ease-out` throughout. `prefers-reduced-motion: reduce` collapses all animation/transition durations to 0.01ms and disables smooth scrolling (`index.css`) — preserved, never weakened. Page-enter replays per pathname (`AppShell` `key={location.pathname}`); scroll restores to top on pathname change (UX-09). **Note for DIAG-01:** whatever replaces the `.page-enter` fill must keep the entrance feel — animate opacity only, or remove the class on `animationend`. No scroll-triggered or parallax animation is introduced.

## 12. Responsive breakpoints (exists — Tailwind defaults, codified usage)

`sm: 640`, `md: 768`, `lg: 1024`, `xl: 1280` — no custom breakpoints. Usage rules: sidebar hidden below `lg` (drawer instead); grids collapse `sm:grid-cols-2 lg:grid-cols-4` (KPIs) and `lg:grid-cols-2` (detail grids); 3-col auth/onboarding grids collapse to 1 col on phones; filter rows wrap; tabs scroll horizontally (`overflow-x-auto`); modal becomes a bottom sheet below `sm:`; header controls shrink (`h-11` phones → `sm:h-9`); user name hidden below `md:`, language label hidden below `sm:`, workspace name truncates (`max-w-36 sm:max-w-56`). Touch: 44px minimum on phones (§4). `theme-color` meta: `#ffffff` / `#0a0f1c`. **New (small):** a `390px` check is added to the QA checklist for every page (the redesign verified Finance at 320/375/390/430; other pages were verified at 390 only via the qa-audit spec). DIAG-06: Analytics gets the Finance containment so its 39px overflow at 390px disappears.

## 13. RTL & i18n (exists)

Logical properties only (`start-`/`end-`, `ms-`/`me-`/`ps-`/`pe-`, `text-start`); no physical `left-`/`right-` positioning; `dir` set on `<html>` from locale (`LanguageContext.jsx`); `dir="ltr"` forced on emails, phones, SKUs, order numbers, money and chart containers; `rtl:rotate-180` on directional chevrons. All user-facing copy goes through `t()` in en/fr/ar (1,192 keys, 0 missing) — a redesign change that adds a string in one locale only is incomplete. DIAG-24/25/36: the copy fixes (neutral placeholders, merchant-language subtitles, one verb per action type) are made in all three locales via an i18n copy guide, not by editing English only. DIAG-38: the two layout one-offs (`grid-cols-[1fr_1fr_1fr_auto]`, `-start-[21px]`) become a `BuilderRow` and a `Timeline` dot component if reused.

## 14. Token status summary

| Token / pattern | Status |
|---|---|
| brand-50/100/300/500/600/700/800, ink-600–950, slate scale, chart.* | Exists — keep; brand-600 restricted to display/icons |
| `.page-title`, `.page-subtitle`, `.section-title`, `.focus-ring`, `shadow-card`, `.page-enter`, `.animate-rise/pop/fade` | Exists — keep (`.page-enter` fill fixed per §7 step 0) |
| Theme (`cco.theme`, pre-paint script, `theme-color` sync) | Exists — keep |
| `ModalFooter` slot + fixed header/body/footer split; invalid-input border (`aria-[invalid=true]`); `font-mono` token; `shadow-modal`/`shadow-dropdown` names; `Notice`, `Checkbox`, `KpiCard`, `TableSkeleton`/`LoadingState`, `Menu`, `Tabs` primitives | **New** (small, values taken from existing usages) |
| `bg-black/50` backdrop, `text-brand-600` links, `text-slate-400` readable text, `bg-brand-600` primary buttons, raw `<table>`, hand-rolled card `div`s, blue focus rings | **Replaced — do not reintroduce** |
| A floating Toast component; a `tertiary` button variant; stacked-card mobile tables | **Not added** (deliberate — see §§4, 10) |
