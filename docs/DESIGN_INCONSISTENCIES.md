# Design Inconsistencies — COD Commerce OS

- **Date:** 2026-12-11. **Status:** diagnosis only — no code was changed. Companion to `docs/COMPLETE_UI_UX_AUDIT.md` (full finding list DIAG-01–DIAG-46) and `docs/COMPONENT_CONSISTENCY_REPORT.md` (code-level evidence).
- **Method:** every pair of similar components was compared across pages, in the live browser (Playwright, local build, 390/1280/1920) and in the source. This document groups the inconsistencies by kind and shows the comparison, so the pattern — not just the instance — is visible.

## 1. Layout conflicts

| Comparison | Page A | Page B | What differs | Finding |
|---|---|---|---|---|
| Page root spacing | OrderDetail (`space-y-4`) | Every other page (`space-y-6`) | One page is tighter for no reason | DIAG-31 |
| Outer padding | Billing (root `p-6` on top of the shell's `px-4 lg:px-8`) | Every other page (bare `space-y-6`) | Billing content is double-padded | DIAG-12 |
| Filter layout | Products / Customers / Team — inline label + control ("Status [All statuses]") | Orders / Finance / Shipping / Reconciliation — label above control | Two filter languages; the inline version squeezes controls narrower on phones | DIAG-04 |
| Filter density | Orders — 9 controls stacked full-width at 390 (~2 viewport heights before the table) | Products / Customers — 2–3 controls | Same `FilterBar` idea, wildly different phone cost | DIAG-45 |
| Card header padding | Shared `CardHeader` `px-5 py-4` | Products low-stock `px-4 pt-4`; Orders filter-card `px-4 py-3` rows | Three header paddings for the same card | DIAG-16 |
| KPI card content | Dashboard / Reconciliation — label + value | Finance — label + value + "Show breakdown" link on every card | Analytics — label + value + formula caption | Same shell, three content contracts; a user cannot tell which cards are expandable | DIAG-27 |
| Integrations grid | Provider cards in a 3-col grid | — (internal comparison) | Unequal heights, misaligned action rows, "Last sync" at different heights, "Not connected" badge wrapping to two lines | DIAG-30 |
| Loading padding | Spinner surfaces: `py-6` (Products modals) | `py-8` (Customers detail, OrderDetail history, Automation) | `py-12` (Members, Settings, Orders, OrderDetail) | Same "loading" state, three paddings | DIAG-23 |
| Modal footer spacing | Confirm modals `mt-6 flex justify-end gap-2` | Form modals bare `flex justify-end gap-2` inside `space-y-4` | Same visual row, two spacing mechanisms | DIAG-33 |

## 2. Typography conflicts

| Comparison | Page A | Page B | What differs | Finding |
|---|---|---|---|---|
| Section headings (h2) | OrderDetail, Products, Automation — `.section-title` (`text-lg`, slate-100 dark) | Dashboard, Analytics — raw `text-lg font-semibold dark:text-white` | Same level, different dark colour (`white` vs `slate-100`) | DIAG-17 |
| Sub-headings (h3) | `CardTitle` — `text-base font-semibold` | 14+ hand-rolled `h3 className="text-sm font-semibold"` (Products, Customers, Automation, Returns, AI panels) | Same level, two sizes | DIAG-17 |
| Card titles | `CardTitle` — `text-base` | Dashboard (all 8 cards) + Analytics — `CardTitle className="text-sm"` overrides | Same component, overridden smaller on two pages | DIAG-17 (code) |
| Page title | `.page-title` (`text-2xl`) | 404 — raw `text-2xl font-bold tracking-tight` duplicating it inline | Same style, re-implemented | DIAG-17 (code) |
| Money | `formatMoney` everywhere | Billing price — `` `${(plan.priceMinor / 100).toFixed(2)} MAD` `` (hardcoded "MAD", no locale) | Same value type, different formatter | DIAG-19 |
| Percentages | — | 10 sites inline `(x * 100).toFixed(1) + '%'` | No shared formatter; same output, ten implementations | DIAG-19 |
| Dates | `formatDate` / `formatDateTime` (Africa/Casablanca) | Date-locale ternary copy-pasted 12× in 7 files; `fr-FR` for dates vs `fr-MA` for money | Same locale decision made twelve times, two ways | DIAG-18 |
| Meta text wrapping | Customers name cell at 390: "Fatima Zahra" wraps, "Last order: 11 Dec 2026" stacks into 4 lines | Other tables' name cells | Same cell pattern, no `whitespace-nowrap` rule | DIAG-42 |
| Finance meta line | "Basis: delivered Delivered orders: 1 Return rate: 0.0% …" space-separated | — | No separators at all | DIAG-40 |

## 3. Colour conflicts

| Comparison | Where | What differs | Finding |
|---|---|---|---|
| Success notices | Products, Customers, Orders, Members, Settings, Returns, OrderDetail — `bg-brand-50 text-brand-700` (17 sites) | Integrations (5 sites) + Shipping — `bg-emerald-50 text-emerald-700` | Finance settings — `bg-green-50 text-green-700` | Same "success" meaning, three greens | DIAG-13 |
| Brand-600 use | Documented rule: display / large-text / decorative icons only | `text-brand-600` on icons (Dashboard 8×, OrderDetail, Analytics, Forgot/Reset success icons) + `text-emerald-600` one-off (Products stock-delta) + `bg-brand-500` dot (Shipping) | Rule exists, usage drifts | DIAG-14 |
| Usage bars | Billing "AI calls 0 / 0" and "WhatsApp 0 / 0" — full red bar + red text | Any real usage bar — fill proportional to use | A limit of 0 is treated as "at limit" (`limit === 0 \|\| used >= limit`) | DIAG-07 |
| Dark surfaces | Cards `ink-900`, inputs `ink-800` | Modal panel `ink-850` (used only 4×) | Two dark surface tones with no documented rule | DIAG-22 |
| Dark secondary text | Most pages `dark:text-slate-400` | Dashboard/Analytics raw h2s `dark:text-white` | Same role, two colours | DIAG-22 |
| Light secondary text | Everywhere `text-slate-500` (4.76:1, passes) | `Products.jsx:932` `text-slate-400` with no `dark:` variant | One orphaned failing colour | DIAG-22 |
| Status pills | OrderDetail header: "Delivered" (status) + "Collected" (payment) + "Delivered" (shipping) | — | Same word, same green, two different meanings, no labels | DIAG-28 |
| Billing pills | "trialing" (grey pill) | "Provider: manual" (outlined pill) | Two pill styles side by side for the same kind of metadata | § per-page summary |

## 4. Component conflicts

| Component | Variant A | Variant B | Finding |
|---|---|---|---|
| Primary button | Standard `md` 36px / 14px (Products, Customers, Shipping, Automation, Returns, Team, Settings, Billing) | Integrations card actions `sm` 32px / 12px; Reconciliation payout `lg` 44px / 16px; Finance tabs raw 38px buttons | DIAG-26 |
| Tabs | Orders — `Button size="sm"` pills, 32px, green active pill, correct `aria-controls`, arrow-key nav | Finance — raw `<button>`s `px-4 py-2`, 38px, different active style, every button's `aria-controls` points at the *active* tab's panel; active tab wraps to two lines at 390 | DIAG-03 |
| Filter bar | `FilterBar` (Products, Customers, Members) — search + labelled selects | Orders/Finance/Shipping/Automation/Returns/Reconciliation — hand-rolled rows | DIAG-04 |
| Filter select | Shared `Select` (`h-9`, ring, disabled style) in forms | `FilterBar`'s native `<select>` (`h-9 px-2`, no disabled style, no mobile text rule) | DIAG-11 |
| Modal | Default `max-w-lg` (New customer, Invite, Payout, Shipment, Rule…) | `max-w-2xl` (Create/edit product, Import CSV, Adjust stock, Request return, Customer detail) — no rule for which | DIAG-15 |
| Modal (critical) | Tall pages (Reconciliation) — modal renders correctly | Short pages (Products, Customers) — title + X above the viewport | Same component, page-height-dependent failure | DIAG-01 |
| Checkbox | Orders — 44px `<label>` + `accent-brand-700` | Automation toggle — 44px label, browser-default blue checkbox + Yes/No text; Returns/Integrations/RuleForm — bare `h-4 w-4`, no accent, no 44px wrapper | DIAG-20 |
| Notice/banner | Error banner class string copy-pasted 49×; success 26×; warning 7× | Placement varies: above the list (most), inside tabpanel with `mx-4 mt-4` (Orders duplicates), inside modal forms, inside Cards | DIAG-10 |
| Skeleton | Orders, Products, Customers, Finance-expenses — identical 5-row `h-10` blocks | Every other loading surface — centred `<Spinner>` | DIAG-23 |
| Card | `Card` (shadow-card, `px-5 py-4`) | Billing plan cards — raw `div` (`rounded-xl border p-4`, no shadow-card) | DIAG-34 |
| Row-action icons | `h-4 w-4` (71×) | `h-3.5 w-3.5` (Products/Customers row buttons) | DIAG-32 |
| Empty state | Shared `EmptyState` (icon circle + title + description + action) | Shipping — plain card with a description, no icon | § per-page summary |
| Copy-field | Members invite link — input + Copy button + "Copied" state | Integrations Sendit webhook row — different input + Copy treatment | § plan (shared copy-field pattern) |
| Definition lists | OrderDetail customer card — tidy two-column `dl` | Shipping detail modal — looser list | § plan |

## 5. Navigation conflicts

Almost none found — navigation is the strongest area (score 9/10). What exists:

| Comparison | What differs | Finding |
|---|---|---|
| Menu roles | `UserMenu` / `WorkspaceSwitcher` use `menu` / `menuitem` | `LanguageSwitcher` uses `listbox` / `option` — same interaction, different ARIA roles | DIAG-09 (code) |
| Menu widths | Workspace / user menus `w-64` | Language menu `w-44` | DIAG-09 (code) |
| Focus ring | `.focus-ring` on 11 files' controls | Missing on Sidebar collapse toggle and Header hamburger | DIAG-21 |
| Theme control | Settings — labelled Light/Dark/System radios | Header UserMenu — three bare icons, faint active state | DIAG-44 |
| Sidebar collapse | Active item has `bg-brand-50` wash | When collapsed to icon-only, the wash is the only indicator (no bar) | § plan (optional) |

Sidebar active states, collapse, mobile drawer (14 items at 390, backdrop dims properly), back links, 404 page and URL-synced filters are all consistent and correct.

## 6. Responsive conflicts

| Comparison | What differs | Finding |
|---|---|---|
| Horizontal overflow | 65 of 66 measurements pass (0px) | Analytics @390 overflows 39px — a 656px table inside a 413px card; the Finance `contain-paint`/`min-w-0` treatment was not applied there | DIAG-06 |
| Finance tabs @390 | Active tab "Profit report" wraps to two lines | Other tabs stay one line — uneven tab-row heights | DIAG-03 |
| Orders filters @390 | 9 controls stack to ~2 viewport heights | Products/Customers filters are 2–3 controls | DIAG-45 |
| Customers table @390 | Name cell wraps; "Last order" meta stacks 4 lines | Other tables keep name cells on one line | DIAG-42 |
| Modal behaviour | Tall pages — modal centred and fully visible | Short pages — modal title/X above the viewport at 390, 1280 *and* 1920 | DIAG-01 |
| Touch targets | Buttons `min-h-11` (44px) on phones | Finance tab buttons 36px; some checkboxes bare `h-4 w-4` with no 44px wrapper | DIAG-03, DIAG-20 |

## 7. Copy conflicts (same product, different voices)

| Where | Copy | Problem | Finding |
|---|---|---|---|
| Register placeholders | "Abdelwahab Darifi", "e.g. BaloBali" | Founder's name and store brand as example values in a multi-tenant signup | DIAG-24 |
| Billing plans | "Prices are not set yet — they are Waha's decision." | Internal decision note in customer-facing UI | DIAG-24 |
| Subtitles (6 pages) | "COD amounts are stored in centimes and shown in MAD", "only real backend data is shown here", "from real backend data", "all from the live backend", "never invented", "Search runs on the server by tracking number…" | Developer reassurances ("centimes", "backend", "server", "never invented") instead of merchant language | DIAG-25 |
| Orders empty state | "Orders created manually or imported from CSV will appear here" | Promises manual order creation, which does not exist (D1) | DIAG-25 |
| Header verbs | "New product" / "New customer" / "Create shipment" / "Request return" / "Record carrier payout" / "Invite member" / "Create rule" | New vs Create vs Request vs Record vs Invite for the same kind of action; modal titles ("New product") already disagree with submit buttons ("Create") | DIAG-36 |
| Forbidden states | Finance, Reconciliation, Analytics, Integrations all render `finance.forbiddenTitle` / `finance.forbiddenHint` | Another page's copy key reused as a shared string | DIAG-37 |
| Carrier-less orders | Reconciliation "By carrier" shows "—" | A dash reads as missing data, not "no carrier assigned" | DIAG-41 |
| Settings plan row | Always "—" | The workspace object carries no `plan` field, so the row can never show a value | DIAG-43 |
| Import CSV | "No file chosen" shown twice (native input + hint line) | Redundant copy in the same modal | DIAG-46 |

## Summary — the drift in one paragraph

The token system is remarkably clean (only 9 arbitrary Tailwind values in the whole client, almost no hardcoded hex in JSX), and the redesign fixed the big behaviours. The remaining drift is not in the tokens — it is in the *patterns built on top of them*: six pages hand-roll their own filter rows, two pages hand-roll their own tabs, three header menus hand-roll their own panels, ~75 banner class strings are copy-pasted, and the same words ("Delivered", "Create", "success green") mean different things on different pages. The one Critical defect is structural, not stylistic: a page-enter animation's retained transform breaks `position: fixed` for every modal on short pages. Fix the shared primitives (Modal, Tabs, FilterBar, Notice, Checkbox, Menu, Skeleton) and the per-page drift mostly disappears with them.
