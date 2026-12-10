# COD Commerce OS — Automation & AI (Phase 5)

Companion reference for the Phase 5 automation engine, Returns workflow,
AI Gateway, first AI features and advanced analytics. The implemented API
is documented in `API_DOCUMENTATION.md` (§9.2, §11, §12.1, §12.4); this
document is the conceptual reference — what each piece does, what it
deliberately cannot do, and what it costs.

> **Mock-only labelling (read first).** Nothing in Phase 5 talks to a live
> AI provider, a live carrier, or a live WhatsApp Business account. The AI
> Gateway's providers are `deterministic` (rule-based, cost 0) and
> `mock_llm` (canned templates labelled `[MOCK]`, fixed mock rates). The
> WhatsApp and carrier actions run through the Phase 4 mock adapters
> unless a real integration is connected and healthy. Any UI or API
> response that says otherwise is a bug — AI output is labelled with its
> provider + mode on every response, and mocks are labelled as mocks.

---

## 1. Automation engine (§5.1)

### 1.1 Rules

A rule is: **trigger + conditions (AND) + actions**, plus an `enabled`
flag. Rules are workspace-scoped and evaluated only for their own
workspace's orders.

**Triggers** (`AUTOMATION_TRIGGERS`, `models/AutomationRule.js`):

| Trigger | Fires when |
|---|---|
| `order_created` | An order is created |
| `order_status_changed` | An order's status changes (any transition) |
| `order_delivered` | An order reaches `delivered` |
| `order_no_answer` | An order reaches `no_answer` |
| `order_returned` | An order is returned (refund/exchange applies the finance effect) |
| `order_high_value` | An order is high-value — see below |

**High-value derivation.** There is no separate "high-value" event in the
order flow. When the trigger is `order_created` or
`order_status_changed` and `order.totalMinor >= 50000` (500 MAD), the
rule is *also* evaluated as `order_high_value`. A rule whose trigger is
`order_high_value` therefore fires on creation/status change of a
high-value order, and only then. The starter template adds its own
`totalMinor >= 50000` condition as well (§1.5).

**Conditions.** AND semantics: every condition must match. Fields:
`totalMinor`, `status`, `city`, `source`, `paymentStatus`,
`shippingStatus`, `customerReturnRate`, `customerTotalOrders`,
`customerDeliveredOrders`, `customerCancelledOrders`,
`customerReturnedOrders`, `confirmationAttempts`. Operators: `eq`, `ne`,
`gt`, `gte`, `lt`, `lte`, `contains`, `in`, `not_in`. Condition values
come from the order and its customer metrics only — never from free text
or code. A rule with no conditions fires on every event of its trigger
(while enabled).

**Actions — deterministic only.** The action list is the whole surface:

| Action | Does |
|---|---|
| `send_whatsapp_template` | Sends a WhatsApp template via `whatsappService` (consent-gated, logged). A missing integration/template/consent **skips** the action (recorded in the run result) instead of failing the run. |
| `create_task` | Creates a follow-up `AutomationTask` (title, note, `dueHours`, default 24). |
| `send_internal_note` | Adds an internal note (visible to the team). |
| `add_order_note` | Adds a note to the order (OrderEvent trail). |
| `set_order_tag` | Sets a tag on the order. |

Actions are flat objects: `{ type, templateName, templateLanguage,
params: [strings], title, note, dueHours, tag }`. Template params support
`{{orderNumber}}`, `{{customerName}}`, `{{totalMinor}}`,
`{{totalMAD}}`, `{{city}}`, `{{status}}`, `{{phone}}` interpolation.

### 1.2 What automation can never do (no-auto-execution rule)

- **No action changes order status or money.** `assign_member` and
  `change_status` do not exist as automation actions (the old API-doc
  §12.1 draft listed them; they were never implemented and the UI does
  not offer them). A rule carrying any other action type fails its run
  loudly — it can only get in via a direct DB write, since the API
  validates the action enum.
- **No action executes a financial or operational decision.** AI output
  is the same: suggestions only (§3). A human applies everything through
  the normal endpoints.
- **Firing never blocks the order write.** `triggerAutomation()` catches
  its own errors per rule and logs them; callers fire-and-forget it. A
  broken rule can delay a task, never an order.

### 1.3 Runs, idempotency, loop guard, retries

- **One run per (rule, order, trigger event).** The idempotency key is
  `ruleId:orderId:eventId`, enforced by a unique index on
  `AutomationRun`. Re-triggering the same event dedupes to one run
  (verified live: 3 identical triggers → 1 run). A duplicate-key race
  on the index is the guard working, not an error.
- **Loop guard: max depth 3** per causal chain (`MAX_DEPTH = 3`).
  `triggerAutomation()` takes a `depth`; anything above 3 stops, logs,
  and creates no runs. Automation actions cannot themselves trigger
  automation (they do not change order status), so chains only grow via
  genuine order events.
- **Runs are the audit trail.** Every run is stored with `status`
  (`queued | running | succeeded | failed | dead`), `attempts`,
  `maxAttempts` (3), `depth`, `error`, and `result: { actions: [...] }`
  (per-action outcome). Failed and dead runs stay visible in run
  history — failures are never silent.
- **Retries: the `automation.run` job, 3 attempts, exponential
  backoff, then `dead`.** After the last attempt the run is `dead` and
  stays listable via `GET /automation/runs?status=dead`. There is no
  manual retry endpoint in Phase 5 — fix the cause (rule, template,
  integration) and re-trigger the order event, or handle the order by
  hand.
- **Tasks** (`AutomationTask`, statuses `open | done`) are plain
  follow-up reminders. A task never changes order status or money.

### 1.4 Roles

Rules/runs: Manager+ (`automation:manage` / `automation:read`).
Tasks: Operator+ (`tasks:manage` / `tasks:read`). See
`API_DOCUMENTATION.md` §12.1.

### 1.5 Starter templates (§5.2)

`POST /automation/rules/templates/seed` creates the three starter rules,
**disabled by default**, idempotent on `templateKey` (re-seeding returns
them as `skipped`, never duplicates):

| Template key | Name | Trigger | Action |
|---|---|---|---|
| `starter:new_order_confirmation` | New-order confirmation (WhatsApp) | `order_created` | `send_whatsapp_template` `order_confirmation` (en), params `{{orderNumber}}`, `{{totalMAD}}` |
| `starter:high_value_follow_up` | High-value order follow-up task | `order_high_value` | `create_task` "Follow up high-value order {{orderNumber}} ({{totalMAD}} MAD)", due 24 h |
| `starter:no_answer_retry` | No-answer retry reminder | `order_no_answer` | `create_task` "Retry call for no-answer order {{orderNumber}}", due 24 h |

Enable a template from the Automation page (or `PATCH
/automation/rules/:id`) after reviewing it. The WhatsApp template only
sends once a WhatsApp integration is connected and the customer has not
opted out — otherwise the action is skipped and the skip is visible in
the run.

---

## 2. Returns management (§5.3)

Full return/exchange workflow — **not** the Phase 3 finance-only
recording. `POST /finance/returns/:orderId` is kept working for
backwards compatibility but is **superseded**: new integrations must use
`/api/v1/returns`. The two share one finance path
(`financeService.recordReturn`), so the finance effect is applied
exactly once per order however the return was recorded.

### 2.1 Flow

```
requested → approved → received / restocked → exchanged / refunded
   ↘ rejected (from requested or approved)
```

| Step | Endpoint | Notes |
|---|---|---|
| Request | `POST /returns` | Only a `delivered` order — or an already-`returned` order with no active Return (a second item from the same order). Anything else is `422`. One active Return per order (`409` on a second). Items default to every not-yet-returned line. |
| Approve | `POST /returns/:id/approve` | `requested` → `approved`. |
| Reject | `POST /returns/:id/reject` | `requested`/`approved` → `rejected`. Terminal. |
| Receive | `POST /returns/:id/receive` | `approved` → `restocked` (if `restock=true`) or `received` (if `restock=false`). **This is the only place stock is restored** — via `StockMovement` reason `return_restock`. |
| Refund | `POST /returns/:id/refund` | `received`/`restocked` → `refunded`. Applies the finance effect exactly once (below). |
| Exchange | `POST /returns/:id/exchange` | `received`/`restocked` → `exchanged`. Same finance effect as a refund, then creates the replacement order from the return items. The replacement id is `replacementOrderId` on the return. |

There is **no `resolve` endpoint and no disposition/resolution
concept** — the old API-doc §9.2 `resolve` flow (disposition
`resellable/damaged/lost/unrecoverable`) was never implemented and the
UI does not offer it. Restock is decided at **request** time
(`restock`, default `true`) and applied at **receive** time, only when
the return was approved.

**Reasons** (enum): `damaged`, `wrong_item`, `size_fit`,
`customer_refused`, `other`.
**Statuses** (enum): `requested`, `approved`, `received`, `restocked`,
`exchanged`, `refunded`, `rejected`.

### 2.2 Money — applied exactly once

Refund/exchange (and the Phase 3 endpoint) all funnel through
`financeService.recordReturn`:

- Delivered revenue is reversed (the order contributes 0 delivered
  revenue; `deliveredCodMinor` → 0).
- Return shipping (`returnShippingMinor`, default from the workspace
  finance settings) is costed **once**.
- If the order was settled, the settlement is reversed with explicit
  ledger entries (the original payout record is never edited);
  `paymentStatus` becomes `refunded`, `settledMinor` → 0.
- Product/packaging/outbound costs stay counted once as sunk costs
  (Phase 3 rule, unchanged).

Double-application is prevented twice: `Return.financeApplied` guards
retries in `returnsService`, and `recordReturn`'s ledger idempotency
keys make a re-application a no-op. If the order is already
`returned` (e.g. via the Phase 3 endpoint), the finance effect was
already applied there — the Return is marked `financeApplied` and the
effect is skipped, never double-counted. A second refund/exchange call
is rejected (`422`, wrong status), so finance cannot double-apply that
way either.

The order's status becomes `returned` only when the finance effect is
applied (refund/exchange) — a return that is merely requested, approved
or received leaves the order `delivered`. `order_returned` automation
fires after the refund/exchange write.

---

## 3. AI Gateway (§5.4) and first AI features (§5.5)

### 3.1 Gateway

`services/ai/gateway.js` is the provider-agnostic entry point:
`complete(feature, input, handlers) → { output, usage, provider, mode
}`. Features own only their (read-only) computation; the gateway owns
limits, labelling and usage recording.

**Providers** (`AI_PROVIDERS`):

| Provider | Model | Cost | Behaviour |
|---|---|---|---|
| `deterministic` (**default**) | `deterministic-v1` | **0** | Rule-based, computed from the input by local code. No external call. |
| `mock_llm` | `mock-llm-v1` | Fixed mock rate (below) | Canned template responses, always labelled with a `[MOCK]` marker. Never presented as real LLM output. Makes no network call. |

**No real LLM provider is configured in Phase 5.** No LLM SDK
dependency is added. Choosing a provider (and its budget) is an open
decision for Waha — see §5.

**Mock rate table** (integer centimes per 1,000 tokens, rounded up per
side): input 20, output 60. A mock call is never free, so cost caps are
exercisable in tests without a real provider. Token counts are a
deterministic estimate (~4 chars per token, min 1), not a provider
count.

**Limits are enforced BEFORE the provider is called**, from
`Workspace.settings.ai`:

| Setting | Default | Effect when reached |
|---|---|---|
| `monthlyLimitMinor` | `null` (no cap) | `429 AI_LIMIT_EXCEEDED` (cost cap) |
| `monthlyCallLimit` | `null` (no cap) | `429 AI_LIMIT_EXCEEDED` (call cap) |
| `enabled` | `true` | `422 AI_DISABLED` |
| `provider` | `deterministic` | Selects the provider for the workspace |

A blocked call still records an `AIUsage` row with status `limited`,
so the block is visible in usage history. The month is the calendar
month (UTC). Limits are per workspace.

**Usage rows** (`AIUsage`): one row per gateway call — including
blocked (`limited`) and failed (`failed`) calls. Fields: `provider`,
`model`, `feature` (`suggest_message | order_risk | summary |
explain_performance`), `tokensIn`, `tokensOut`, `costMinor` (integer
centimes), `status` (`completed | failed | limited`), `error`.
**Cost is integer centimes everywhere** (app-wide convention) — the UI
displays it with `formatMoney`, which divides by 100. A cost shown
100× too large or too small is a display bug, not a data bug.

**Data minimisation.** Features receive only the fields they need
(order number/total/status/city, customer first name/phone/city and
aggregate counts) — never passwords, tokens, full addresses, or full
order history. Usage rows never store prompts.

### 3.2 First AI features — suggestions only, never actions

Every feature returns a labelled suggestion. **AI output never executes
a financial or operational action** — a human applies everything
through the existing endpoints. Every response carries `provider`,
`mode` (`deterministic` | `mock`), `model`, `usage`, and `feature`;
the UI always shows the mode/provider badge next to the output.

| Feature | Endpoint | What it returns |
|---|---|---|
| Message suggestion | `POST /ai/suggest-message` `{ orderId, tone? }` | `{ message, tone, orderId, orderNumber, … }` — a **draft**. `tone` ∈ `friendly \| formal \| brief`. Sending still requires the WhatsApp send endpoint + consent check. The UI "Apply" only copies the draft into the composer. |
| Order risk | `POST /ai/order-risk` `{ orderId }` | `{ riskScore (0–100), level (low \| medium \| high), reasons, … }` — rule-based from real customer/order history (return rate, cancellations, no delivered order yet, order value, repeat history). Mock returns a canned 50/medium. |
| Operational summary | `POST /ai/summary` `{ startDate?, endDate? }` | `{ period, summary, data, … }` — orders/delivered/returned/cancelled, delivered + settled revenue, outstanding/overdue COD, net profit, return rate, for the period. |
| Performance explanation | `POST /ai/explain-performance` `{ startDate?, endDate? }` | `{ period, explanation, data, … }` — revenue/profit/margin plus a cost breakdown and the settled-vs-delivered gap, for the period. |

All four compute from **real aggregates only**. With no data the
summary/explanation still answer with the real (zero) figures — they
never invent numbers. There is no `GET /ai/insights`, no `POST
/ai/ask`, and no `GET /ai/recommendations` — the old API-doc §12.4
names were never implemented.

**Usage display.** `GET /ai/usage` returns the month's rows plus
`month: { month, calls, costMinor }`; `GET /ai/settings` returns the
limits. The UI shows calls, cost (centimes → MAD), limit and remaining,
and a capped/disabled state when the limit is reached or AI is
disabled — not an error box. Usage is Owner/Admin only.

---

## 4. Advanced analytics (§5.6)

Base `/api/v1/analytics`, `FINANCE_READ` gate. All figures are real
aggregations from Orders/Finance for the requested period (default last
30 days); an empty workspace returns empty lists, never invented
numbers. Money is integer centimes (`*Minor`).

| Endpoint | Returns |
|---|---|
| `GET /analytics/cohorts` | `{ cohorts: [{ cohortMonth, customers, orders, deliveredOrders, returnedOrders, deliveredRevenueMinor, returnRate }] }` — cohort month = month of the customer's **first order ever** (not just in the period), so a returning customer stays in their original cohort. |
| `GET /analytics/cities` | `{ cities: [{ city, orders, deliveredOrders, returnedOrders, cancelledOrders, deliveredRevenueMinor, grossProfitMinor, netProfitMinor, returnRate }] }` |
| `GET /analytics/products` | `{ products: [{ productId, name, orders, quantity, deliveredOrders, returnedOrders, deliveredRevenueMinor, deliveredQuantity }] }` — **no profit split per product**: shared costs are not split across lines, so there is deliberately no `netProfit` here. (The Phase 3 `GET /finance/profit/by-product` groups by first product with shared-cost attribution instead.) |
| `GET /analytics/carriers` | `{ carriers: [{ carrierId, name, orders, deliveredOrders, returnedOrders, deliveredRevenueMinor, settledMinor, outstandingMinor, grossProfitMinor, netProfitMinor, returnRate }] }` — `name` is the payout's `carrierName` when one exists; unassigned orders group under `carrierId: null`. |
| `POST /analytics/natural-language` `{ query }` | `{ query, understood: { intent, range, city?, status? }, answer, data }` — see §4.1. |

### 4.1 Natural-language analytics — read-only by design

The NL endpoint is a deterministic parser over real aggregates, **not**
an LLM and **not** an AI Gateway feature (it is `POST
/analytics/natural-language`, not `POST /ai/ask`). It understands
intents: return rate, profit, delivered revenue, top products, top
cities, delivered/returned/cancelled counts, and date-range phrases
(today, this week, this month, last 7/30 days, last month).

- **Anything it cannot parse → `422 NL_QUERY_UNPARSEABLE`.**
- **Anything requesting a write or action** (create, delete, update,
  send, cancel, refund, change, add, remove, pay, charge, edit,
  import, export, order, buy, sell, …) → **`422
  NL_QUERY_READ_ONLY`**. The endpoint cannot create, update, delete,
  send, cancel or refund anything — it only reads.
- The answer is always computed from the same profit report the Finance
  page uses, so NL figures reconcile with Finance.

---

## 5. AI limitations + cost policy

- **No real LLM in Phase 5.** `deterministic` computes from your data
  by rules; `mock_llm` returns canned text. Neither is a model
  judgement — treat every output as a suggestion to review, never as
  fact. The UI labels every output with its provider + mode; if a
  label is missing, that is a bug.
- **No auto-execution, ever.** AI never sends a message, changes an
  order, touches money, or applies a recommendation. Automation actions
  are equally restricted (§1.2).
- **Cost policy.** Deterministic calls cost 0. Mock calls cost the
  fixed mock rate (20 in / 60 out centimes per 1,000 tokens, rounded up
  per side). A real provider, when one is chosen, will be billed per
  its own pricing and recorded the same way (`costMinor`, integer
  centimes) — the gateway, usage rows and caps do not change. Until a
  provider and a budget are approved by Waha, the only way to incur AI
  cost is the mock rate in tests.
- **Caps are the budget control.** Set `monthlyLimitMinor` and/or
  `monthlyCallLimit` in AI settings (`PATCH /ai/settings`,
  Owner/Admin/Manager) before enabling `mock_llm` or any future real
  provider. When a cap is hit the gateway answers `429
  AI_LIMIT_EXCEEDED` and records a `limited` row — nothing is charged
  beyond the limit, and nothing silently falls back to a free tier.
  (The old doc's "limit reached → deterministic fallback" was never
  implemented and is wrong: the limit blocks, it does not downgrade.)
- **Data minimisation** (§3.1) applies to every feature and to usage
  rows. Prompts are never stored.
- **Open decisions (blockers, need Waha):** AI provider choice,
  monthly AI budget cap, first carrier choice, WhatsApp Business app +
  credentials. Until those are decided, live AI, live WhatsApp sends
  and live carrier E2E remain mock-only — by design, not by accident.

## 6. Limits (implemented)

- Automation: max 20 conditions per rule, max 10 actions per rule,
  max 3 attempts per run, loop depth max 3, high-value threshold
  50,000 centimes.
- Returns: max 50 items per return; one active Return per order.
- AI: monthly cost/call caps as configured (null = uncapped); usage
  rows are kept indefinitely in Phase 5 (no retention roll-up job
  yet — the 90-day roll-up in the Phase 0 schema draft is not built).
- NL analytics: read-only intents only; everything else is `422`.
- Frontend: i18n parity — 1,091 keys in EN/FR/AR, 0 missing.

## 7. Where the code lives

| Piece | Location |
|---|---|
| Automation engine | `apps/server/src/services/automationService.js`, `routes/v1/automation.js`, `models/AutomationRule.js`, `AutomationRun.js`, `AutomationTask.js`, `validation/automation.js` |
| Returns | `apps/server/src/services/returnsService.js`, `routes/v1/returns.js`, `models/Return.js`, `validation/returns.js` |
| AI Gateway | `apps/server/src/services/ai/gateway.js`, `models/AIUsage.js`, `validation/ai.js` |
| AI features | `apps/server/src/services/aiService.js`, `routes/v1/ai.js` |
| Advanced analytics + NL | `apps/server/src/services/advancedAnalyticsService.js`, `routes/v1/analytics.js`, `validation/analytics.js` |
| Frontend | `apps/client/src/pages/Automation.jsx`, `Returns.jsx`, `Analytics.jsx`; `services/automation.js`, `returns.js`, `ai.js`, `analyticsAdvanced.js`; `components/ai/` |
