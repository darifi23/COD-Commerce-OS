# UX Quality Score — COD Commerce OS

- **Date:** 2026-12-11. **Status:** diagnosis only — no code was changed. Companion to `docs/COMPLETE_UI_UX_AUDIT.md` (findings DIAG-01–DIAG-46).
- **Method:** scores were set from the live-browser inspection (Playwright, local build, 390/1280/1920, all 14 app routes + Order detail) and corroborated by the code-level consistency audit. Scores are honest and critical — no inflated marks. Each score is 0–10; 10 would mean nothing left to improve in that category.

## Scores

| Category | Score | Reason |
|---|---|---|
| Visual hierarchy | 8 | Page h1 → section h2 → card h3 scale is now consistent after the redesign; KPI cards and tabs still vary, and a few raw `text-lg`/`text-sm` headings escape the scale (DIAG-17, DIAG-27). |
| Consistency | 6 | Tokens are consistent, but tabs, buttons, filters, KPI cards, modal widths, checkboxes and success greens drift per page (DIAG-03, DIAG-04, DIAG-15, DIAG-20, DIAG-26, DIAG-13). One shared primitive per job would fix most of it. |
| Clarity | 6 | Dev jargon in subtitles ("centimes", "backend", "never invented"), duplicate "Delivered" pills with no labels, and red 0/0 usage bars actively mislead (DIAG-25, DIAG-28, DIAG-07). |
| Readability | 8 | Type scale and brand-700 contrast (5.48:1) are good; only minor wrapping at 390 (DIAG-42) and one orphaned `text-slate-400` (DIAG-22). |
| Usability | 6 | Core flows work, but DIAG-01 blocks product/customer creation on short pages — the first thing a merchant does. Orders filters at 390 bury the table two viewports down (DIAG-45). |
| Accessibility | 7 | Escape / focus trap / skip link / ARIA verified working; deductions for the icon-only theme control (DIAG-44), unlabeled duplicate pills (DIAG-28), identical "Remove" labels (DIAG-39), Finance's `aria-controls` bug (DIAG-03), and 36px tab buttons. |
| Responsiveness | 8 | 65 of 66 overflow measurements pass (0px); only Analytics at 390 fails by 39px (DIAG-06). Tables scroll internally; modals become bottom sheets on phones. |
| Professional appearance | 7 | Clean modern shell; the ragged Integrations grid (DIAG-30), founder-name placeholders (DIAG-24) and mixed pill styles cheapen it. |
| Perceived quality | 7 | Feels solid except DIAG-01, which is the first thing a merchant hits when adding a product, and the copy layer that still reads like a demo. |
| Interaction feedback | 8 | Inline notices, spinners, disabled states and confirms are all present; Escape closes modals. Deductions: no shared Notice component means feedback placement varies (DIAG-10), and skeletons cover only 4 of ~15 loading surfaces (DIAG-23). |
| Navigation clarity | 9 | Sidebar, active states, collapse, mobile drawer (all 14 items at 390), back links, 404 page and URL-synced filters are all good. Only the menu-role/width drift (DIAG-09) and two missing focus rings (DIAG-21) hold it back. |
| **Overall customer experience** | **7** | **A good, coherent app with one critical modal bug and a layer of copy/component polish missing.** |

## What would raise each score

| Category | Now | To reach 9+ |
|---|---|---|
| Visual hierarchy | 8 | Apply `.section-title` / `CardTitle` everywhere (DIAG-17) and one KPI pattern (DIAG-27). |
| Consistency | 6 | Ship the shared primitives: Modal (DIAG-01/02), Tabs (DIAG-03), FilterBar everywhere (DIAG-04), Notice (DIAG-10), Checkbox (DIAG-20), Menu (DIAG-09). |
| Clarity | 6 | Merchant-language subtitles + fixed empty state (DIAG-25), labelled pills (DIAG-28), honest usage bars (DIAG-07). |
| Readability | 8 | Fix the Customers name-cell wrap (DIAG-42) and the `text-slate-400` orphan (DIAG-22). |
| Usability | 6 | Fix DIAG-01 (Critical) and collapse Orders filters on phones (DIAG-45). |
| Accessibility | 7 | Fix DIAG-03's `aria-controls`, label the pills, label the remove buttons (DIAG-39), add text to the theme control (DIAG-44), 44px tab buttons. |
| Responsiveness | 8 | Apply the Finance containment to Analytics (DIAG-06). |
| Professional appearance | 7 | Equal-height Integrations cards (DIAG-30), neutral placeholders (DIAG-24), one pill style. |
| Perceived quality | 7 | DIAG-01 + DIAG-25 together — the two things a new merchant notices first. |
| Interaction feedback | 8 | Shared `Notice` (DIAG-10) + `TableSkeleton` on the remaining list pages (DIAG-23). |
| Navigation clarity | 9 | One `Menu` primitive (DIAG-09) + `.focus-ring` on the two shell buttons (DIAG-21). |
| Overall customer experience | 7 | The Critical + all 6 High findings fixed and verified live. |

## How the scores were reached (evidence, not opinion)

- **Visual inspection:** 14 routes × 2 widths screenshotted, 66 overflow measurements, 12 modals probed, drawer/dropdowns/dark mode exercised — 63 screenshots in `docs/qa-screenshots/diag-*.png`, raw measurements in `/tmp/diag-results.json`.
- **Code audit:** 20 pages / 24 components read; 28 `<Modal>` usages; 71 `size="sm"` Buttons vs 10 `size="lg"`; `h-4 w-4` icons 71× vs `h-3.5` 14×; `role="alert"` 68 sites, `role="status"` 26 sites; red banner string 49×; `useListParams` 9/11 list surfaces; debounce on 5 pages; `dateLocale` ternary 12× in 7 files; `toFixed(1)%` 10 sites; `focus-ring` in 11 files; 9 arbitrary Tailwind values; 0 hex colours in JSX class strings.
- **What the scores do NOT cover:** Onboarding, AcceptInvite, ResetPassword, RTL/Arabic rendering, Manager-role view, pagination/bulk actions with many rows, real-phone widths, and live staging — all listed as unverified in `docs/COMPLETE_UI_UX_AUDIT.md`. Scores reflect the Owner-role desktop + 390px local run.
- **Prior state for comparison:** the redesign's own QA (docs/QA_REPORT.md) found 29 findings and fixed them all; this diagnosis is the *next* layer — it does not re-score the fixed items, it scores what remains.
