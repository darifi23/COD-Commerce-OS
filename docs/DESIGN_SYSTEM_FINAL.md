# Design System — Final (as built, 2026-12-11)

The consolidated design system after the DIAG-01…46 fix work. This is the as-built record: tokens, primitives and usage rules that exist in the code today, with adoption gaps stated honestly. It supersedes the proposal in `docs/UNIFIED_DESIGN_SYSTEM.md` where they differ. Principle throughout: **unify, don't rebrand** — emerald primary, dark-navy dark mode, Inter, MAD money, EN/FR/AR with RTL.

Sources of truth: `apps/client/tailwind.config.js` (colour/font/shadow tokens), `apps/client/src/index.css` (component classes + keyframes), `apps/client/src/components/ui/` (primitives), `apps/client/src/lib/utils.js` (money/date/percent formatting), `apps/client/src/lib/chartPalette.js` (chart hex mirror).

## 1. Colour tokens

| Token | Value | Rule |
|---|---|---|
| `brand-50` | `#ecfdf5` | Active-nav / success-banner / icon-chip background |
| `brand-100` / `brand-300` | `#d1fae5` / `#6ee7b7` | Success badge bg (light) / success text (dark) |
| `brand-500` | `#10b981` | Focus ring, selection tint, dark success tint — **never text** |
| `brand-600` | `#059669` | **Display/large-text/decorative icons only** (white on it = 3.77:1, fails AA normal text). One known straggler icon: ForgotPassword success check |
| `brand-700` | `#047857` | **Primary action colour**: primary buttons, text links, active nav, `accent-brand-700` (5.48:1, AA) |
| `brand-800` | `#065f46` | Primary hover |
| Light neutrals | `slate-50` page, white surface, `slate-200` card borders, `slate-300` input borders, `slate-900` primary text, `slate-500` secondary text (4.76:1), `slate-400` decorative only | Never `slate-400` for readable text on white |
| Dark neutrals (`ink`) | `ink-950 #0a0f1c` page, `ink-900 #0f172a` card surface, `ink-850 #131c31` **raised/modal surface only**, `ink-800 #1a2438` hover, `ink-700 #243145` borders, `ink-600 #334155` input borders | ink-850 vs ink-900 rule is documented in `tailwind.config.js`; dark secondary text `dark:text-slate-400` is intentional (passes on ink-900) |
| Semantic pairs | Success `brand-50/700` (dark `brand-500/10` + `brand-300`); Danger `red-50/700`, button `red-600`; Warning `amber-50/700`; Info badge `sky-100/700` | One success green only — `emerald-*`/`green-*` banner families are gone (DIAG-13) |
| Backdrop | `slate-950/30` + `backdrop-blur-[2px]` + fade | Single backdrop token for Modal and mobile drawer |
| Chart palette | `chart.*` tokens mirrored in `lib/chartPalette.js` (violet/sky/amber/red/green/slate/pink) | The only hardcoded hex allowed; no chart colour outside these |

Theme: `light` / `dark` / `system` persisted as `cco.theme`, `dark` class applied before first paint, `theme-color` meta synced (`#ffffff` / `#0a0f1c`). Control: Settings radios + labelled Light/Dark/System control in the header user menu (DIAG-44).

## 2. Typography

Inter stack (`fontFamily.sans`); Arabic uses the system Arabic fallback in the same stack. `font-mono` (`ui-monospace…`) for order numbers, SKUs and codes — tabular, never proportional.

| Level | Class | Size/weight |
|---|---|---|
| Page title (h1, one per page) | `.page-title` | 24px bold, tracking-tight |
| Page subtitle | `.page-subtitle` | 14px slate-500 |
| Section title (h2) | `.section-title` | 18px semibold (dark `slate-100`) |
| Card title (h3) | `CardTitle` | 16px semibold |
| Body | default | 14px in tables/cards; form inputs 16px on phones, 14px from `sm` (prevents iOS zoom) |

Known straggler: Onboarding h2 still raw `text-base font-semibold` (DIAG-17).

## 3. Shadows, radius, focus

- `shadow-card` (cards), `shadow-modal`, `shadow-dropdown` — named tokens codifying the values already in use; no other shadow values.
- Radius: cards/modals `rounded-xl`, controls `rounded-lg`, badges/pills `rounded-full`.
- `.focus-ring` utility is the one focus style. Adoption gap: Header hamburger still lacks it (DIAG-21); Sidebar collapse toggle and shared controls have it.
- Touch targets: 44px minimum on phones for primary controls (header buttons, checkboxes via `Checkbox`, tab pills).

## 4. Primitives (`apps/client/src/components/ui/`)

One primitive per job — if it exists here, pages must use it, not hand-roll it.

| Primitive | Contract | Adoption today |
|---|---|---|
| `Button` | Variants primary (brand-700) / secondary / outline / ghost / **danger-ghost**; sizes `sm` 32px (in-table row actions only), `md` 36px (page primaries), `lg` 44px (auth/full-width) | Everywhere; one `sm` card-action straggler (Integrations Sendit connect, DIAG-26) |
| `Input` / `Select` / `Textarea` | Shared height, ring, disabled style, mobile 16px text | Everywhere, including inside `FilterBar` (DIAG-11) |
| `FormField` | Label + hint + error wiring, `aria-invalid` | Forms |
| `Checkbox` | 44px label, `accent-brand-700` | Orders only; Automation/Returns still bare (DIAG-20) |
| `Card` (+`CardHeader/Title/Description/Content`) | `min-w-0` built in (DIAG-35), `shadow-card`, dark `ink-900` | Most pages incl. Billing plan cards (DIAG-34); a few hand-rolled header paddings remain (DIAG-16) |
| `Badge` / `StatusBadge` | Variants default/success/warning/danger/info/outline; status maps in `lib/orderStatus.js`; header pills carry text labels ("Status: …") | Everywhere (DIAG-28) |
| `Modal` + `ModalFooter` | **Portalled to `document.body`** (DIAG-01); flex-column with fixed header, scrollable body, footer slot (DIAG-02); `size` `sm/md/lg/xl` — form with ≥6 fields or a list → `xl`, simple confirm → `md` (DIAG-15); focus to first field on open, Escape/backdrop close, focus trap + return (DIAG-08); confirm modals use `ModalFooter`, form modals keep the submit row inside the form (DIAG-33) | All modals; Returns still passes legacy `className="max-w-2xl"` (= xl) |
| `Tabs` + `TabPanel` | One tab implementation; each tab's `aria-controls` points at its own panel; 44px pills, horizontal scroll on phones | Orders + Finance (DIAG-03) |
| `FilterBar` | Search + select/text/date/custom entries; entries shrink (`min-w-0`) so 320px never overflows | 5 of 9 list pages; Shipping/Automation/Returns/Reconciliation hand-roll (DIAG-04) |
| `Notice` | Tones error/success/warning/info, one banner style + placement rule | 9 pages; 62 copy-pasted banner strings remain (DIAG-10) |
| `KpiCard` | Label + value + optional caption **or** action (not both) | Dashboard, Reconciliation, Analytics; Finance keeps `ProfitBreakdown` cards (DIAG-27) |
| `Menu` (+`MenuItem`) | Shared dropdown built on `useClickOutside` + `useMenuKeyboard` | **Created, not yet adopted** — header menus still hand-rolled (DIAG-09) |
| `Table` family | Shared table shell, row hover `ink-800/60` dark | List pages |
| `TableSkeleton` / `LoadingState` | One skeleton pattern, one centred-loading padding | Orders + Finance; other pages still Spinner (DIAG-23) |
| `EmptyState` | Icon + title + description + optional action | List pages |
| `Pagination`, `Spinner`, `ErrorBoundary` | Shared | Everywhere |

## 5. Formatting rules (`lib/utils.js`)

- **Money:** integer centimes in, `formatMoney(minor, 'MAD', locale)` out. Negatives render locale-correctly ("MAD -210.00" in en, "د.م. 210,00-" in ar); `-0` normalises to "MAD 0.00" (DIAG-29). Never hand-format with `toFixed` + "MAD".
- **Percent:** `formatPercent` only (DIAG-19).
- **Dates:** `dateLocale(locale)` is the single locale mapping; `formatDate`/`formatDateTime` take it (DIAG-18). No per-page ternaries.
- **Copy:** merchant language, no dev jargon, no founder name/brand in placeholders (DIAG-24/25). Creation verbs: "New product/customer/shipment/rule"; action verbs per type (Record payout, Request return, Invite member); "Create task" is the known exception (DIAG-36). Forbidden states should use `common.forbiddenTitle/Hint` (Finance/Automation/Returns still page-specific, DIAG-37).
- **i18n:** every string in en/fr/ar — currently **1,202 keys, 0 missing**. RTL via logical properties (`ms-`, `me-`, `ps-`, `pe-`, `start-`, `end-`); verified rendering + 0 overflow in Arabic.

## 6. Layout rules

- Page root `space-y-6`; shell owns page padding (no page-level `p-6`, DIAG-12).
- `.page-enter` entrance animation has **no fill mode** — a retained transform must never become a containing block for fixed descendants again (DIAG-01 root cause). Modals portal to body regardless.
- No horizontal overflow at 320–1920 on any route (gate-verified, 189 measurements). Grid cards carry `min-w-0` via `Card`.
- Orders filters collapse behind a disclosure on phones (DIAG-45); equal-height card grids pin actions with `mt-auto` (DIAG-30).
- Arbitrary Tailwind values are not part of the system; two Automation builder grids and the Shipping timeline dot still use them (DIAG-38, not fixed).

## 7. Known adoption gaps (incremental, non-blocking)

DIAG-04 FilterBar (4 pages), DIAG-09 Menu (header), DIAG-10 Notice (62 banners), DIAG-14 brand-600 icon, DIAG-16/17 heading/padding stragglers, DIAG-20 Checkbox, DIAG-21 hamburger focus-ring, DIAG-22 `dark:text-white` stragglers, DIAG-23 skeletons, DIAG-26 Sendit button size, DIAG-27 Finance KPI pattern, DIAG-36 "Create task", DIAG-37 forbidden keys, DIAG-38 arbitrary values. Detail per finding: `docs/UI_UX_FIXES_REPORT.md`.
