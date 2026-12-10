# COD Commerce OS — Product Requirements

| Field | Value |
|---|---|
| Status | Phase 0 — requirements (not yet implemented) |
| Version | 0.1.0 |
| Date | 2026-12-09 |
| Owner | Waha (Abdelwahab Darifi) |
| Stack | JavaScript only — React + Vite + Tailwind (frontend), Node.js + Express + MongoDB/Mongoose (backend), modular monolith |
| Default currency | MAD (Moroccan dirham) |
| Default timezone | Africa/Casablanca |
| Languages | English (EN), French (FR), Arabic (AR, RTL) |
| Money representation | Integer minor units (centimes): 249 Dh = `24900`. Never floats for money. |

> **Reading guide.** This document is the product contract. If a feature is
> not in this document, it is not in the MVP. If this document and a later
> implementation disagree, this document wins until it is explicitly amended.
> Nothing in this document claims an integration works until it has been
> implemented and tested against the provider's real documentation or
> sandbox (see §12).

---

## 1. Vision

### 1.1 Problem

Moroccan e-commerce runs on Cash on Delivery. A merchant can have hundreds
of "delivered" orders a month and still not know whether the business made
money, because the money that matters is not the order total — it is the cash
the carrier actually hands over, minus product cost, shipping, returns,
packaging, advertising, and fees, and minus the orders that came back.

Existing tools in this market are either a basic order list, a carrier
tracking page, or a spreadsheet the merchant maintains by hand. None of them
reconciles what was ordered, what was delivered, what was actually collected,
and what it really cost.

### 1.2 Product

COD Commerce OS is a multi-tenant SaaS platform for e-commerce businesses
operating with Cash on Delivery, starting in Morocco and architected for
MENA / international expansion.

It manages the whole COD operation — orders, customers, products, shipments,
returns, WhatsApp confirmation, automation — and, on top of that, answers
one question no order list can answer:

**For every delivered order, how much profit did we actually keep?**

### 1.3 Core differentiation — Delivered Profit Intelligence

This is the product's positioning and its hardest rule:

- **Delivered ≠ collected.** An order whose status is `delivered` is *not*
  financially collected until a carrier payout / settlement record says the
  cash arrived. Profit reports must distinguish *expected* profit (delivered,
  not yet settled) from *realised* profit (delivered and settled).
- **Returned ≠ zero cost.** A returned order contributes 0 revenue but still
  cost outbound shipping, return shipping, and packaging — and product cost
  if the item is damaged, lost, or unrecoverable (see §9.4).
- **Cancelled ≠ free.** A cancelled order contributes 0 revenue; advertising
  spent to acquire it is still spent (see §9.5 for how it is allocated).
- **Finance is a distinct domain.** Order status, payment status, shipping
  status, and settlement status are four separate fields on an order
  (§6.3). Financial reconciliation lives in its own module with its own
  ledger (§9), not as a column on the orders table.
- **Every profit figure shows its breakdown.** A merchant must be able to
  click any profit number and see revenue, each cost line, and the
  allocation rule that produced it. A profit number without a breakdown is
  a bug.

---

## 2. Target user

### 2.1 Primary persona — Moroccan COD merchant

- Sells physical products online (own store, YouCan/Shopify, Instagram /
  Facebook / WhatsApp), ships via a Moroccan carrier, collects cash on
  delivery.
- Volume: tens to a few hundred orders per day at maturity; MVP must work
  correctly at 10 orders/day and stay correct at 1,000/day.
- Works mostly from a phone, often in Darija/French; the interface must be
  fully usable on mobile (§13.4).
- Buys traffic on Meta (Facebook/Instagram) and needs to know cost per
  *delivered* order, not cost per click or per created order.
- Currently confirms orders by phone/WhatsApp, tracks deliveries in the
  carrier's portal, and reconciles COD in a spreadsheet — or not at all.

### 2.2 Secondary personas

| Persona | Needs |
|---|---|
| Operator / confirmation agent | Confirm orders fast, call/WhatsApp customers, change status, add notes. Cannot see finance or settings. |
| Manager | Run the day: confirmation queue, shipping queue, delivery problems, returns, team performance. |
| Owner / Admin | Profit, reconciliation, ad spend, team, billing, integrations. The only role that can change financial configuration. |
| Accountant (Viewer) | Read-only access to finance and exports. Cannot change orders or settings. |

### 2.3 Moroccan context the product must respect

- **Phone numbers are the customer identity.** Customers are identified by
  a normalised Moroccan phone number (§7.2), not by email. Duplicate
  detection, CRM history, and WhatsApp messaging all key off the phone.
- **Cities matter operationally.** Delivery success, return rate, and cost
  vary strongly by city. City is a first-class filter and report dimension
  everywhere.
- **COD is the payment method.** Card/prepaid orders are out of MVP scope;
  the schema keeps a `paymentMethod` field for the future but MVP behaviour
  is COD-only.
- **Language.** The merchant's customers speak Darija/Arabic and French.
  The merchant's interface is EN/FR/AR; customer-facing WhatsApp templates
  are AR/FR first.
- **Low-cost operation.** The platform must be viable on free/low tiers
  (Vercel frontend, low-cost Node hosting, Atlas free/shared tier at MVP
  scale). No paid service may be a hard dependency of the MVP core.

---

## 3. Scope — MVP and out of scope

### 3.1 MVP scope (Phases 1–5)

Auth + workspaces + roles; orders + lifecycle + CSV import/export;
customers; products + inventory; shipments + first carrier; returns;
finance (costs, ledger, COD reconciliation, profit); dashboard analytics
from real data only; automation rules (deterministic, no visual editor);
WhatsApp adapter (mock/test until credentials exist); AI Gateway
abstraction with deterministic insights first; subscriptions/billing
skeleton; audit logs.

### 3.2 Explicitly out of scope for MVP

| Out of scope | Why / when |
|---|---|
| Visual workflow / automation editor | Deterministic rule forms only (Phase 5). A drag-and-drop editor is a later phase. |
| Microservices | Modular monolith only. No service split before proven scale need. |
| TypeScript | JavaScript throughout, per the master prompt. No migration without an explicit decision. |
| Card / prepaid payments, invoicing, tax engine | COD-only MVP. Schema reserves fields; behaviour is not built. |
| Multi-warehouse inventory | Single stock pool per variant in MVP; stock movements are recorded so multi-warehouse can be added later (§8.3). |
| Meta Conversions API (live) | Adapter interface + documented configuration only (§12.4). No live calls until credentials + approval exist. |
| Native mobile app | Responsive web app only. APK packaging is a separate, later decision. |
| Marketplace (multi-merchant storefront) | This is a merchant operations SaaS, not a marketplace. |
| AI that executes financial/operational actions | AI suggests; a human authorises. AI output is never trusted business data (§12.5). |

### 3.3 What "done" means

A feature is complete only when: backend logic, server-side validation,
permission enforcement, error states, tenant-isolation tests, and
documentation all work. A page that renders is not a completed feature.
See the acceptance gates in §14.

---

## 4. Global conventions

### 4.1 Money — integer minor units (centimes)

- All money is stored and computed as **integers in centimes** (MAD × 100).
  `249 Dh` → `24900`. `0.5 Dh` → `50`.
- **Never use JavaScript floats for money.** No `Number` price fields, no
  `price * qty` in floating point. All arithmetic is integer arithmetic;
  division (e.g. revenue-based ad allocation) rounds once, at the end, with
  the rounding rule documented on the report (§9.6).
- Amounts are displayed formatted per locale/currency
  (`249,00 MAD` / `249.00 MAD` / `٢٤٩٫٠٠ د.م.`), but the stored value is
  always the integer.
- This is a deliberate difference from Waha's earlier KDP Intelligence
  project, which used MongoDB `Decimal128`. COD Commerce OS uses integer
  centimes because COD amounts, carrier settlements, and ad spend in MAD
  are all naturally integer-centime values, integer arithmetic eliminates
  an entire class of rounding bugs, and it is cheaper to reason about in
  tests. If a future currency needs sub-centime precision, the change is
  a documented migration, not a silent float.
- Every money field carries its currency (`currency: "MAD"`); multi-currency
  is prepared, not implemented, in MVP.

### 4.2 Time

- All timestamps stored in UTC (`createdAt`/`updatedAt` via Mongoose).
- All display, filtering, and daily aggregation use **Africa/Casablanca**
  unless the workspace explicitly configures another timezone.
- Date-range filters are inclusive of the start day and exclusive of the
  day after the end day, in the workspace timezone. This rule must be
  stated on every date-filtered report.

### 4.3 Language and RTL

- Interface strings come from translation dictionaries (`EN`/`FR`/`AR`);
  no user-facing string is hardcoded in a component.
- Arabic renders RTL (`dir="rtl"`); layout, tables, and charts must be
  verified in RTL, not just translated.
- Customer-facing WhatsApp templates are stored per language; the
  workspace picks a default template language.

### 4.4 Phone normalisation (Morocco)

- Input may be `0612345678`, `+212612345678`, `212612345678`, or with
  spaces/dashes. Stored canonical form is **E.164: `+212612345678`**
  (leading `0` replaced by `+212`; `212…` prefixed with `+`).
- Invalid numbers (wrong length, non-Moroccan prefix after normalisation)
  are rejected at validation with a clear error, not silently stored.
- The national display form (`06 12 34 56 78`) is derived for display only.

### 4.5 Identifiers and numbering

- Every tenant-owned record carries `workspaceId` (§13.1).
- Order numbers are human-readable, sequential per workspace
  (e.g. `CCO-000123`), generated server-side, unique per workspace.
  They are never supplied by the client and never reused after deletion
  (orders are soft-cancelled, not hard-deleted — see §6.5).
- External IDs (`externalOrderId` from YouCan/Shopify/CSV) are unique per
  workspace + store, and are the basis for import idempotency (§6.6).

---

## 5. Module: Authentication, onboarding, workspaces

### 5.1 User stories

| # | As a… | I want to… | So that… |
|---|---|---|---|
| A1 | New merchant | Register with name, email, password and a workspace (store) name | I have an isolated workspace in under a minute |
| A2 | Merchant | Log in and stay logged in securely on phone and desktop | I don't re-authenticate constantly, and a stolen token is useless after logout |
| A3 | Merchant | Reset my password by email, and revoke all sessions after doing so | A compromised password stops working everywhere |
| A4 | Owner | Invite a team member by email with a role (Admin/Manager/Operator/Viewer) | They join my workspace and nothing else |
| A5 | Owner | Remove a member or change their role | A departing agent loses access immediately |
| A6 | Member of several workspaces | Switch workspace | I keep each merchant's data separate |
| A7 | Merchant | Complete onboarding: store, currency (MAD), timezone, first product | The dashboard is not empty and confusing on day one |

### 5.2 Acceptance criteria

- [ ] Passwords are bcrypt-hashed (cost ≥ 12); plaintext passwords are
      never stored or logged.
- [ ] Sessions use a JWT in an **HTTP-only, Secure, SameSite cookie**;
      no token is readable by frontend JavaScript. Refresh/revocation is
      implemented (see `API_DOCUMENTATION.md` §2); logout revokes the
      session server-side.
- [ ] Register creates exactly one user, one workspace, and one Owner
      membership, atomically (no orphan user, no orphan workspace).
- [ ] Login rate-limiting: 5 failed attempts per email+IP per 15 minutes,
      then a generic error (no "email exists / password wrong" distinction).
- [ ] Password reset tokens are crypto-random, stored only as a SHA-256
      hash, expire in 1 hour, single-use; the response never reveals
      whether the email exists. In production the link only reaches the
      user via a configured email provider; without one, the flow is
      honestly unavailable, not faked.
- [ ] A member invitation can only be accepted into the workspace it was
      issued for; an expired/used invitation is rejected.
- [ ] A user with no membership in workspace W receives `403` (not `404`
      with a leak, not data) for every W-scoped route.
- [ ] Onboarding is resumable: a merchant who stops halfway returns to the
      same step; skipping onboarding never blocks the dashboard.
- [ ] Every auth event (login, logout, password change, invite, role
      change, member removal) is written to AuditLogs.

---

## 6. Module: Orders

Orders are the operational core. Everything else (finance, CRM, shipping)
is derived from, or attached to, orders.

### 6.1 Grounding in what Waha already has

Waha's existing BaloBali store
(`balobali-apk/abaya-app/server/src/models/Order.js`) already has the
shape this module generalises:

| BaloBali today | COD Commerce OS |
|---|---|
| `orderNumber` (unique, global) | `orderNumber`, unique **per workspace**, sequential per workspace |
| `customer: { name, phone, address, city, notes }` | Same, plus normalised phone (§4.4), customer reference, tags |
| `items: [{ product, slug, name, colour, size, price, qty }]` | `items: [{ productId, variantId, sku, name, variantLabel, unitPrice, unitCost, qty }]` — money in centimes, cost captured at order time |
| `subtotal`, `deliveryFee`, `total` (float `Number`) | `subtotal`, `shippingCharge`, `discount`, `codAmount` — **integer centimes**; `total` is derived, never hand-edited |
| `paymentMethod: 'COD'` | `paymentMethod: 'COD'` (MVP), field reserved for future methods |
| `status: pending/confirmed/shipped/delivered/cancelled` | Full 11-state lifecycle (§6.3) + separate `paymentStatus` and `shippingStatus` (§6.4) |
| `source: 'web'` | `source` enum: `web`, `youcan`, `shopify`, `whatsapp`, `phone`, `instagram`, `csv_import`, `manual` |
| No workspace, no events, no costs | `workspaceId`, `storeId`, append-only `OrderEvents`, cost snapshot per line |

A BaloBali order must be importable into COD Commerce OS via CSV import
(§6.6) without loss: order number, customer, items, totals, status mapped
`pending → new`, `confirmed → confirmed`, `shipped → shipped`,
`delivered → delivered`, `cancelled → cancelled`.

### 6.2 Order fields

An order carries: `orderNumber`, `externalOrderId`, `storeId`,
`customer` (snapshot at order time + `customerId` reference),
`items[]`, `subtotal`, `discount`, `shippingCharge`, `codAmount`
(`subtotal − discount + shippingCharge`), `currency`, `status`,
`paymentStatus`, `shippingStatus`, `settlementStatus`,
`source`, `city`, `address`, `notes` (internal), `customerNotes`,
`tags`, cost snapshot (`unitCost` per line, `packagingCost`),
`carrierId`, `trackingNumber`, `createdBy`, timestamps.
`codAmount` is computed server-side from lines + discount + shipping;
the client may not submit a `codAmount` that disagrees with the
computation (mismatch → `422`).

### 6.3 Order lifecycle (11 states)

States: `new`, `pending_confirmation`, `confirmed`, `ready_to_ship`,
`shipped`, `in_transit`, `delivery_problem`, `delivered`, `returned`,
`cancelled`, `no_answer`.

Allowed transitions (enforced server-side; anything else → `409`):

| From | To |
|---|---|
| `new` | `pending_confirmation`, `confirmed`, `cancelled`, `no_answer` |
| `pending_confirmation` | `confirmed`, `cancelled`, `no_answer`, `new` (re-queue) |
| `confirmed` | `ready_to_ship`, `cancelled`, `no_answer` |
| `ready_to_ship` | `shipped`, `cancelled` |
| `shipped` | `in_transit`, `delivery_problem`, `delivered`, `returned` |
| `in_transit` | `delivery_problem`, `delivered`, `returned` |
| `delivery_problem` | `in_transit`, `delivered`, `returned`, `cancelled` |
| `delivered` | `returned` (only via a Return record, §10 — never by a bare status edit) |
| `returned` | — (terminal; a re-ship is a new order or an exchange return) |
| `cancelled` | — (terminal) |
| `no_answer` | `pending_confirmation`, `confirmed`, `cancelled` |

Rules:

- `delivered` normally originates from a **trusted carrier webhook**
  (§12.2) or a permission-controlled manual operation (Manager+), always
  with a complete audit trail. An Operator may not mark an order
  delivered.
- `returned` is never set by a bare status edit; it is the result of a
  Return record (§10) or a carrier return webhook.
- Every transition records an `OrderEvent`: actor, timestamp, previous
  status, new status, source (`manual`, `carrier_webhook`, `automation`,
  `import`, `api`), and note. OrderEvents are append-only.
- A `no_answer` order tracks an attempt counter (`confirmationAttempts`);
  automation may re-queue it, but after 3 attempts it must surface in a
  "needs attention" list, not loop forever.

### 6.4 Separate statuses — never collapse them

| Field | Values | Meaning |
|---|---|---|
| `status` | §6.3 | Operational lifecycle |
| `paymentStatus` | `unpaid`, `partially_paid`, `paid`, `refunded` | Has the merchant been paid (by carrier settlement)? |
| `shippingStatus` | `not_shipped`, `label_created`, `picked_up`, `in_transit`, `out_for_delivery`, `delivered`, `return_in_transit`, `returned_to_sender`, `failed` | Physical parcel state from the carrier |
| `settlementStatus` | `not_due`, `awaiting_settlement`, `partially_settled`, `settled`, `disputed` | COD cash reconciliation state (§9.3) |

A delivered order with `settlementStatus: awaiting_settlement` is
**not** collected money. Dashboards must show it as outstanding, not as
revenue in hand.

### 6.5 User stories — orders

| # | As a… | I want to… | So that… |
|---|---|---|---|
| O1 | Operator | Create an order manually (customer + items + city) | Phone/WhatsApp orders enter the system |
| O2 | Operator | Confirm an order after calling the customer, with a note | Only real customers get shipped |
| O3 | Manager | See a confirmation queue ordered by oldest first, with attempt counts | No order waits unconfirmed |
| O4 | Operator | Search by order number, phone, or customer name | I find an order while the customer is on the phone |
| O5 | Manager | Filter by date, status, city, store, carrier, source, payment status | I answer "what is stuck in Casablanca today?" |
| O6 | Manager | Bulk-confirm, bulk-cancel, bulk-assign carrier, bulk-export | 50 orders are processed in minutes, not one by one |
| O7 | Owner | See the full history of an order (who did what, when, from where) | Disputes are settled from the record, not from memory |
| O8 | Operator | Edit an order only while it is `new`/`pending_confirmation`/`confirmed` | A shipped parcel is never silently re-priced |
| O9 | Manager | Add an internal note without changing the status | Context survives shift changes |

### 6.6 Acceptance criteria — orders

- [ ] Create validates: customer name + normalised phone + city + address,
      ≥ 1 item, each item with a valid product/variant, `qty ≥ 1`,
      `unitPrice` in centimes, `codAmount` recomputed server-side.
- [ ] `orderNumber` is sequential per workspace with no gaps visible to
      the merchant as duplicates; concurrent creates never collide
      (atomic counter / unique index + retry).
- [ ] List supports filters in §6.5, search, `page`/`limit` (default 20,
      max 100), sorting by `createdAt`, `codAmount`, `status`; response
      time p95 < 500 ms at 10k orders/workspace on indexed queries.
- [ ] Bulk actions are atomic per order, report per-order success/failure,
      and never partially apply a transition to one order while failing
      another silently; each affected order gets an OrderEvent.
- [ ] Editing a shipped-or-later order's items/prices is rejected (`409`);
      address/phone corrections after shipping are allowed only for
      Manager+ and are logged as events.
- [ ] Orders are never hard-deleted. Cancellation is a status transition
      with a reason; a "deleted" order is a cancelled order with a reason.
- [ ] Cross-workspace access to an order returns `403`; a non-existent
      order in the caller's workspace returns `404`. The two are never
      confused in a way that leaks existence.

### 6.7 CSV import / export and duplicate detection

**Import.**

- [ ] CSV import accepts a documented template (columns: external order
      ID, customer name, phone, city, address, SKU/variant, qty, unit
      price, discount, shipping, source, notes). A template file is
      downloadable from the UI and documented in `API_DOCUMENTATION.md`.
- [ ] Import runs as a background job (BullMQ/Redis when configured;
      in-process queue otherwise — never blocks the request). The merchant
      sees progress and a final report.
- [ ] Every row is validated independently; one bad row never aborts the
      file. The import report lists, per row: imported / skipped-duplicate
      / error with reason and row number.
- [ ] The original file and per-row raw data are retained for audit and
      reprocessing (cap: 10,000 rows/import, stated on the job — same cap
      Waha's KDP project uses, for the same reason).
- [ ] Imported orders start in `new` with `source: csv_import`, unless
      the file explicitly maps a status that is a legal initial state.

**Duplicate detection.**

- [ ] Hard duplicate: same `workspaceId + storeId + externalOrderId` →
      row skipped, counted as duplicate, never a second order.
- [ ] Soft duplicate (flagged for review, not auto-rejected): same
      normalised phone + same `codAmount` + same item SKUs within 24 h →
      order created with a `possibleDuplicateOf` flag and shown in a
      review queue. Rationale: a real customer can legitimately order
      twice in a day; silently dropping the second order loses a sale,
      silently keeping both double-ships.
- [ ] Re-importing the same file is idempotent: second run imports 0 new
      orders (all rows duplicate/skipped), proven by test.

**Export.**

- [ ] Export honours the current filters, streams CSV (never loads the
      whole result into memory), and includes order number, dates, status,
      payment/settlement status, customer, city, items, amounts in
      centimes and in formatted MAD, carrier, tracking.
- [ ] Export is permission-gated (Manager+) and logged in AuditLogs.

---

## 7. Module: Customers (CRM)

### 7.1 User stories

| # | As a… | I want to… | So that… |
|---|---|---|---|
| C1 | Operator | Open a customer by phone and see every order | I know if this is a first-time or repeat buyer |
| C2 | Manager | See delivered / cancelled / returned counts and return rate per customer | I don't ship a second order to a serial returner blind |
| C3 | Operator | Add an internal note or tag (e.g. `vip`, `fraud-risk`, `hard-to-reach`) | The next agent is warned |
| C4 | Owner | See top customers by delivered revenue | I know who my real customers are |

### 7.2 Acceptance criteria

- [ ] A customer record is created/merged automatically on order creation,
      keyed by `workspaceId + normalised phone` (§4.4). Two spellings of
      the same number never create two customers.
- [ ] Metrics are **computed from order history, never hand-entered**:
      `totalOrders`, `deliveredOrders`, `cancelledOrders`,
      `returnedOrders`, `returnRate` (returned ÷ delivered, 0 when no
      deliveries), `totalDeliveredRevenue` (settled + awaiting-settlement
      delivered COD, labelled separately), `lastOrderAt`, `firstOrderAt`.
- [ ] No unsupported assumptions: the system never infers gender, income,
      or intent. Tags and notes are human-entered only; risk flags are
      shown as "based on N delivered / M returned orders", with the
      numbers visible.
- [ ] Merging two customer records is Manager+, preserves both histories
      in OrderEvents/AuditLogs, and is reversible in the audit trail
      (the merge event records both IDs).
- [ ] Customer export (GDPR-style data export) and deletion workflows
      exist (§13.5); deletion anonymises orders' customer snapshot
      (orders themselves are financial records and are retained).
- [ ] Customer list is paginated, searchable by name/phone, filterable by
      tag and by return-rate band.

---

## 8. Module: Products, variants, inventory

### 8.1 User stories

| # | As a… | I want to… | So that… |
|---|---|---|---|
| P1 | Owner | Create a product with variants (colour/size), SKU, selling price, cost price | Orders price themselves and profit is computable |
| P2 | Manager | See stock per variant and low-stock alerts | I reorder before selling out |
| P3 | Operator | Pick a variant when creating an order and see its price and stock | I don't sell what isn't there |
| P4 | Owner | See per-product delivered revenue, return rate, and profit | I know which product actually makes money |

### 8.2 Acceptance criteria — products

- [ ] Product: name, description, images, `isActive`; Variant: SKU
      (unique per workspace), attributes (e.g. colour/size — free-form
      key/value, not hardcoded to one category), `price`, `costPrice`,
      `stockQty`, `lowStockThreshold`.
- [ ] `costPrice` is mandatory before a variant can be sold: profit
      cannot be computed without it. A variant with no cost is blocked
      from orders with a clear error, not silently treated as zero cost
      (zero cost would fake 100% margin).
- [ ] Prices/costs are integer centimes (§4.1). Changing a variant's
      price never rewrites past orders: orders snapshot `unitPrice` and
      `unitCost` at creation (§6.2).
- [ ] Product performance is computed from delivered orders only for
      revenue/profit; created-order counts are shown separately and
      labelled as such.

### 8.3 Acceptance criteria — inventory

- [ ] Stock changes only through a **StockMovement** record:
      `{ variantId, type, qtyDelta, reason, orderId?, actor, note }`,
      types: `sale`, `restock`, `return`, `adjustment`, `damage`, `loss`.
      There is no endpoint that sets stock to an arbitrary number.
- [ ] Confirming/shipping an order decrements stock; cancelling before
      shipping restores it; a return restores it only when the return
      disposition is `resellable` (§10).
- [ ] Overselling is prevented at order creation when stock is enabled
      for a variant (`stockQty − reserved < qty` → `409`); the merchant
      can disable stock enforcement per product, explicitly, and that
      choice is visible on the product.
- [ ] Low-stock alert fires when `stockQty ≤ lowStockThreshold`
      (in-app + optional WhatsApp/email to Owner/Admin); the alert is
      not spammed more than once per variant per day.
- [ ] Inventory is single-pool per variant in MVP; StockMovement records
      carry an optional `warehouse` field reserved for future
      multi-warehouse support — no multi-warehouse behaviour is built.

---

## 9. Module: Finance — Delivered Profit Intelligence

This is the module the product is judged on. It is specified more
precisely than any other module, because a wrong profit number is worse
than no profit number.

### 9.1 Cost model (configurable per workspace)

| Cost | Source | When incurred |
|---|---|---|
| Product cost | Variant `costPrice` × qty, snapshotted on the order | On delivery (realised) / on creation (expected) |
| Packaging cost | Workspace default per order, overridable per order | On shipment |
| Outbound shipping | Carrier fee for the shipment (actual, not the charge to the customer) | On shipment |
| Return shipping | Carrier return fee | On return |
| Advertising | Expense records / Meta import (see §9.5) | Allocated per §9.5 |
| Payment/transaction fees | Carrier COD fee, payout fee | On settlement |
| Other operational expenses | Manual `Expense` records (rent, salaries, tools…) | As recorded |

The merchant configures packaging cost, default shipping costs, and
carrier fees in Settings; actual carrier fees from shipment/settlement
records override defaults when present. A default is never silently
treated as an actual: reports label estimated vs actual costs.

### 9.2 Financial ledger

- [ ] Every financial fact is a **LedgerEntry**: `{ workspaceId, orderId?,
      carrierPayoutId?, type, amount, currency, direction (debit/credit),
      status (expected/actual), source, reference, createdAt }`.
      Types include `cod_expected`, `cod_settled`, `product_cost`,
      `shipping_cost`, `return_shipping_cost`, `packaging_cost`,
      `ad_spend_allocated`, `fee`, `expense`, `adjustment`.
- [ ] Ledger entries are append-only. Corrections are new entries
      (reversal + corrected entry), never edits. The ledger is the audit
      trail for every profit figure.
- [ ] An order's financial state is always derivable from its ledger
      entries; the order document caches totals for display but the
      ledger is the source of truth in a dispute.

### 9.3 COD reconciliation

States per order: `not_due` → `awaiting_settlement` (on delivery) →
`partially_settled` → `settled`; `disputed` from any awaiting/partial state.

- [ ] On delivery, the order's `codAmount` becomes **expected COD**
      (`cod_expected` ledger entry, `settlementStatus:
      awaiting_settlement`).
- [ ] A **CarrierPayout** records a settlement from a carrier:
      `{ carrierId, payoutReference, payoutDate, totalAmount,
      currency, status (pending/confirmed), allocations[] }`.
      Each allocation links a payout to an order and an amount.
- [ ] Reconciliation matches payout allocations to delivered orders by
      tracking/order number. Matched amounts move the order to
      `partially_settled` or `settled` and create `cod_settled` entries.
- [ ] Unmatched payout lines, short-paid orders (settled < COD), and
      over-paid lines are listed in a **reconciliation exceptions**
      queue — never auto-written off, never silently absorbed.
- [ ] The dashboard shows, separately and always: expected COD,
      settled COD, outstanding COD (`expected − settled`), and COD
      overdue (delivered > N days, N configurable, default 7, and still
      unsettled).

### 9.4 Profit formulas (the contract)

All amounts in centimes. All formulas are computed per order, then
aggregated; aggregation never averages averages.

**Per delivered order:**

```
settledRevenue   = sum of cod_settled ledger entries for the order
expectedRevenue  = codAmount (only when status = delivered)
productCost      = Σ (unitCost × qty) over items
packagingCost    = order packaging cost
shippingCost     = actual outbound shipping cost
returnCost       = return shipping cost, if returned (0 otherwise)
fees             = carrier COD/payout fees allocated to the order
allocatedAdCost  = per §9.5

realisedProfit   = settledRevenue − productCost − packagingCost
                   − shippingCost − returnCost − fees − allocatedAdCost
expectedProfit   = expectedRevenue − productCost − packagingCost
                   − shippingCost − fees − allocatedAdCost
                   (shown only while settlement is outstanding, labelled EXPECTED)
```

**Per returned order:**

```
revenue          = 0
productCost      = unitCost × qty ONLY if disposition ∈ {damaged, lost,
                   unrecoverable}; 0 if disposition = resellable
                   (the item goes back to stock, §8.3)
costs            = outbound shipping + return shipping + packaging
profit           = −(productCost + outbound + return + packaging
                   + allocatedAdCost)
```

**Per cancelled / no-answer order:**

```
revenue = 0; product/shipping/packaging costs = 0 (never shipped)
profit  = −allocatedAdCost   (advertising spent is still spent)
```

**Aggregates (period P, e.g. a day/week/month):**

```
deliveredRevenue(P)  = Σ settledRevenue over orders delivered in P
                       (+ Σ expectedRevenue shown separately as "expected")
grossProfit(P)       = Σ (revenue − productCost − shipping − packaging
                       − returnCost − fees) over delivered orders in P
netProfit(P)         = grossProfit(P) − Σ ad spend allocated in P
                       − Σ other expenses in P
netMargin(P)         = netProfit(P) ÷ deliveredRevenue(P)
                       (null, not 0, when deliveredRevenue = 0)
deliveredOrders(P), returnRate(P) = returned ÷ delivered,
costPerDelivered(P)  = ad spend in P ÷ deliveredOrders(P)
```

Rules that must hold in code and in tests:

- [ ] Returned orders are never counted in revenue, in delivered-order
      counts, or in `deliveredRevenue`. They appear only as costs and in
      the return rate.
- [ ] An order contributes to exactly one period (its delivery date, in
      the workspace timezone) and is never double-counted across periods.
- [ ] Every profit figure in the UI links to a breakdown: per-order lines
      and per-cost-type totals, with the ad-allocation mode named.
- [ ] Realised and expected profit are never mixed in one number. A
      report shows both, labelled, or shows realised only.

### 9.5 Advertising cost allocation

The merchant picks one allocation mode per workspace (changeable; the
mode in force at report time is stated on the report, and a mode change
does not rewrite past ledger entries):

| Mode | Rule |
|---|---|
| `per_order` | Period ad spend ÷ all orders created in the period, allocated to every order (including cancelled). |
| `per_delivered` | Period ad spend ÷ delivered orders in the period; only delivered orders carry ad cost. **Default mode.** Rationale: the merchant's real question is "what did each delivered order cost to acquire". |
| `revenue_based` | Period ad spend allocated proportionally to each delivered order's `codAmount`. |
| `manual` | The merchant assigns an explicit ad cost per order (or per campaign/order mapping when a Meta import exists); unassigned spend is shown as "unallocated ad spend", never silently spread. |

- [ ] Ad spend is recorded as `Expense` records (category `advertising`,
      with optional campaign reference) or via a Meta import; the source
      of every dirham is traceable.
- [ ] Allocation is computed at report time from expenses + orders, and
      cached per period; changing an expense invalidates the cache for
      its period.
- [ ] The profit report always shows: total ad spend, allocation mode,
      allocated amount, and unallocated amount (manual mode).

### 9.6 Rounding policy

- Integer-centime arithmetic throughout; the only division is allocation
  (§9.5). Allocation remainders (the leftover centimes after dividing)
  are assigned to the largest order in the set, deterministically, and
  the rule is printed on the report. The sum of allocated amounts always
  equals the total ad spend exactly — no centimes appear or disappear.
- Currency conversion (future): conversion uses the rate stored on the
  day of the transaction; historical figures are never re-converted with
  today's rate.

### 9.7 User stories — finance

| # | As a… | I want to… | So that… |
|---|---|---|---|
| F1 | Owner | See today's realised profit, expected profit, and outstanding COD on one screen | I know what I made and what I'm still owed |
| F2 | Owner | Open a carrier payout and see which orders it covers and what's missing | I chase the carrier with evidence |
| F3 | Owner | Record an expense (ads, packaging, rent) in 30 seconds | Profit stays honest without bookkeeping |
| F4 | Owner | See cost per delivered order and net margin by product, city, and carrier | I cut what loses money |
| F5 | Owner | Export the ledger for my accountant | Tax/bookkeeping doesn't need my dashboard |

### 9.8 Acceptance criteria — finance

- [ ] Profit report endpoint returns revenue, each cost line, allocated
      ad cost, gross/net profit, margin, and the full breakdown — all
      from ledger entries, in one response (see `API_DOCUMENTATION.md`
      §9 for the example).
- [ ] A test suite proves, with hand-computed fixtures: delivered+settled
      profit, delivered+unsettled (expected only), returned, cancelled,
      and each ad-allocation mode — including the remainder rule (§9.6).
- [ ] No report ever shows a profit figure computed from `status =
      delivered` alone without a settlement check.
- [ ] Expenses support categories, date, amount (centimes), note,
      receipt attachment (S3-compatible storage; file metadata only in
      the DB), and are editable only by Owner/Admin, with edits logged.

---

## 10. Module: Shipments, carriers, returns

### 10.1 Shipments and carriers

- [ ] **Carrier adapter interface** (one interface, many carriers):
      `createShipment(order)`, `getTracking(trackingNumber)`,
      `cancelShipment(trackingNumber)`, `parseWebhook(payload,
      signature)`. Adding a carrier means implementing the adapter, not
      changing order code.
- [ ] First carrier in Phase 4 is chosen by Waha from the carriers his
      merchants actually use (e.g. Amana, Ozon, Aramex, or a local
      courier — decision recorded in `docs/SYSTEM_ARCHITECTURE.md`
      before implementation). Until then, a **mock carrier adapter**
      implements the interface with deterministic fake tracking and is
      clearly labelled `mock` in the UI and API.
- [ ] Shipment: `{ orderId, carrierId, trackingNumber, labelUrl?,
      status, codAmount, createdAt, events[] }`. Creating a shipment
      moves the order `ready_to_ship → shipped` (one operation, one
      OrderEvent).
- [ ] Carrier webhooks update `shippingStatus` and order `status`
      through the same transition validation as manual changes (§6.3).
      Webhook processing is **idempotent**: the same delivery (same
      carrier event ID / same tracking + status + timestamp) applied
      twice creates one OrderEvent and one status change — proven by
      test (§12.2).
- [ ] Webhook signatures are verified where the carrier supports them;
      an unverifiable webhook is rejected (`401`) and logged, never
      processed.
- [ ] Tracking page (merchant-facing + a shareable customer link) shows
      the shipment's events in plain language.

### 10.2 Returns and exchanges

- [ ] A Return is created from a delivered (or in-transit) order:
      `{ orderId, reason, disposition, items[], returnShippingCost,
      status (requested, in_transit, received, resolved), resolution }`.
      Reasons: `refused_at_door`, `no_answer`, `wrong_item`, `damaged`,
      `changed_mind`, `other`. Dispositions: `resellable`, `damaged`,
      `lost`, `unrecoverable`.
- [ ] Resolving a return sets the order to `returned`, restores stock
      only when disposition is `resellable` (§8.3), and creates the
      return-cost ledger entries (§9.4).
- [ ] An exchange is a return + a new order linked by
      `exchangeOfOrderId`; the new order is priced and stocked normally.
- [ ] Return rate is reported per product, per city, and per carrier —
      the three dimensions where a return problem is diagnosable.

---

## 11. Module: Dashboard and analytics

### 11.1 Rules

- [ ] **Every metric is computed from real backend data.** No hardcoded,
      seeded, or decorative numbers in production. An empty workspace
      shows empty states ("No orders yet — import or create your first
      order"), not zeros dressed up as a business.
- [ ] Every dashboard card states its period, its basis (realised vs
      expected), and links to the underlying list/report.
- [ ] Dashboard data comes from the analytics endpoints
      (`API_DOCUMENTATION.md` §10), not from the orders list endpoint.

### 11.2 Dashboard contents (MVP)

- Realised profit, expected profit, outstanding COD (with overdue split).
- Orders by status (counts + funnel: created → confirmed → shipped →
  delivered → returned/cancelled), with confirmation rate and delivery
  rate.
- Delivered orders, return rate, cost per delivered order, net margin.
- Revenue and profit series (daily, workspace timezone).
- Top products by delivered profit (not by created orders).
- Delivery performance by city and by carrier (delivery rate, avg days
  to deliver, return rate).
- Confirmation queue size and oldest unconfirmed order age.
- Low-stock warnings; pending reconciliation exceptions count.

### 11.3 Acceptance criteria

- [ ] All dashboard figures reconcile with the profit report and the
      orders list for the same period (same filters → same numbers),
      proven by an integration test.
- [ ] Dashboard loads with at most 3 API calls; p95 < 800 ms at MVP
      scale; charts render on a phone without horizontal scrolling.

---

## 12. Module: Automation, integrations, AI

### 12.1 Automation engine

- [ ] A rule is `{ trigger, conditions[], actions[], enabled,
      execution history, retryPolicy }`. Triggers (MVP):
      `order_created`, `order_confirmed`, `order_shipped`,
      `order_delivered`, `order_returned`, `order_no_answer`,
      `payout_received`. Conditions: order total above/below a
      threshold, city in a list, source is X, customer is repeat/new.
      Actions (MVP): send WhatsApp template, create a follow-up task,
      assign to a team member, add a tag, change status (only along a
      legal transition, §6.3).
- [ ] Rules run in a background job, never in the request path. Each run
      is recorded (`AutomationRun`: rule, order, actions attempted,
      success/failure, error, retry count). A failing rule never blocks
      the order operation that triggered it.
- [ ] Retry: transient external failures retry with backoff (max 3);
      permanent failures are reported, not retried forever.
- [ ] No visual workflow editor in MVP: rules are created through a
      structured form. The rule model is designed so a visual editor
      can be added later without migrating rules.

**Example rule (acceptance test):** trigger `order_created`, condition
`codAmount > 30000` (300 Dh), actions: send WhatsApp confirmation
template + create follow-up task for the Operator. The test proves the
message is queued, the task exists, and an order of 200 Dh triggers
nothing.

### 12.2 Integrations — adapters, not hardcoding

Every external service is behind an adapter interface in
`server/src/integrations/<provider>/`. The core never imports a
provider SDK directly.

| Integration | MVP state | Rule |
|---|---|---|
| **WhatsApp** (Official WhatsApp Business Platform) | Adapter interface + **mock adapter** until credentials exist. Real adapter implemented in Phase 4 against the provider's current documentation. | Template messages only for business-initiated messages; consent tracked per customer (`whatsappOptIn`, timestamp, source); message status webhooks update `Message.status` (`sent/delivered/read/failed`); retries with backoff; every message logged with cost when the provider reports it. No message is sent without a stored template + consent check. |
| **Carriers** | Adapter interface + mock carrier (§10.1); first real carrier in Phase 4. | Shipment creation, tracking, cancellation, webhooks (§10.1). |
| **E-commerce: YouCan, Shopify** | Adapter interfaces + documented import mapping in Phase 4; live sync only after credentials. | Order import maps to the COD order shape (§6.1); `externalOrderId` is the idempotency key; a failed sync never creates a partial order. |
| **Meta Conversions API** | Interface + configuration documentation only in MVP. | No live calls, no claims of a working integration, until credentials and a test event succeed. |
| **Email (password reset, invites)** | Provider configured via env; without one, the flows honestly report unavailability (§5.2). | No credentials in code or in the repo. |

**Rules for all integrations:**

- [ ] No integration is presented in the UI as "connected" unless a
      health check against the real provider (or the explicitly-labelled
      mock) has succeeded.
- [ ] Credentials are stored encrypted (at rest) and never exposed to
      the frontend, never logged, never in the repo.
- [ ] Webhook signatures are verified where supported; idempotency keys
      are stored and checked before processing; duplicate deliveries
      create no duplicate events, orders, or ledger entries (tested).
- [ ] Every integration failure is visible: last error, last success,
      and a per-workspace integration health list. Silent failures are
      a defect.

### 12.3 WhatsApp — detailed requirements

- Templates are versioned and stored per workspace; sending uses a
  template name + language + parameters, never free-form business text
  outside the 24-hour window rules.
- Consent: `optedIn` / `optedOut` / `unknown` per customer, with
  timestamp and source (order form, WhatsApp reply, manual). An
  `optedOut` customer receives no business-initiated message, even if
  a rule fires — the AutomationRun records `skipped: opted_out`.
- Cost tracking: when the provider reports a per-message cost, it is
  stored on the Message and aggregated in finance as a messaging cost;
  when it does not, cost is shown as "not reported by provider", never
  invented.

### 12.4 AI Gateway

- [ ] A single **AI Gateway** abstraction (`server/src/ai/gateway.js`):
      `generate({ task, input, workspaceId })`. Providers are
      pluggable; the product never calls an LLM SDK from business code.
- [ ] MVP AI is **deterministic first**: insights computed from real
      aggregates (e.g. "Return rate in Casablanca is 28% vs 14%
      overall, based on 120 delivered orders"), labelled `deterministic`.
      LLM prose is an optional layer on top, labelled with provider +
      mode, and only when `AI_PROVIDER`/`AI_API_KEY` are configured —
      the same honesty rule Waha's KDP project uses.
- [ ] Future features (behind the gateway, not all in MVP): customer
      message suggestions, order-risk insights, operational summaries,
      performance explanations, natural-language analytics, automation
      recommendations.
- [ ] Guardrails: usage + cost tracked per workspace (`AIUsage`:
      `{ workspaceId, task, provider, model, tokensIn/Out,
      costEstimate, createdAt }`); workspace-level monthly limits
      enforced (limit reached → deterministic fallback, not an error
      to the merchant); data minimisation (only the aggregates needed
      for the task are sent — never full customer lists, never raw
      phone numbers unless the task requires it, and then only with
      the workspace's consent setting); AI output is never written to
      orders, ledger, or statuses without human authorisation and
      validation.
- [ ] With no data, AI answers "insufficient data" — it never invents
      an explanation for numbers that don't exist.

### 12.5 Billing and subscriptions

- [x] Plans (MVP): a free/starter tier with explicit limits (orders/month,
      team seats, WhatsApp messages/month, AI usage) and a paid tier.
      **Phase 6 (2026-12-10): implemented** — free/starter/growth/scale
      with provisional limits (free 100 orders / 3 seats / 1 store /
      0 AI / 0 WhatsApp per month; see API docs §12.5). Exact prices
      are STILL a business decision for Waha — no price is set and no
      billing provider is chosen; plan changes are manual.
- [x] Limit enforcement is server-side, per workspace, with a clear
      `402`/`403` + upgrade prompt — never a silent failure, never a
      client-side-only check. **Phase 6: implemented as `403
      SUBSCRIPTION_LIMIT`** (orders, seats) and `429 AI_LIMIT_EXCEEDED`
      (AI) — the PRD's `402` was not used; the API docs §3 code table is
      authoritative. Enforced in `ordersService.createOrder`,
      `workspaceService.inviteMember`, `ai/gateway.complete` and proven
      by `tests/billing.test.js`. WhatsApp/store checks exist as tested
      service functions but are not yet wired into the send /
      store-create paths (pre-launch gap, see LAUNCH_READINESS.md).
- [x] Subscription state: `{ workspaceId, plan, status, currentPeriodEnd,
      limits, usage }`. Billing provider integration (e.g. Stripe) is
      Phase 6; until then the subscription endpoints return the
      configured plan honestly and mark payment as "not yet configured".
      **Phase 6: the endpoints are implemented and the payment state is
      honestly `provider: 'manual'`, `paymentConfigured: false`,
      `priceMinor: null`; invoices are `[]`. The provider choice is
      still open — it is Waha's decision.**
- [x] Cancelling a subscription never deletes workspace data; the
      workspace falls back to the free tier's limits. **Phase 6:
      implemented** — a plan change creates a new row (history kept)
      and a downgrade leaves all data readable; proven by test
      (`billing.test.js`: downgrade keeps orders readable).

### 12.6 Team and settings

- [ ] Team management: list members, invite, change role, remove (§5).
      Role permissions are enforced in middleware + services (§13.1).
- [ ] Workspace settings: name, logo, currency (MAD default), timezone
      (Africa/Casablanca default), language, packaging cost default,
      COD overdue threshold (days), ad-allocation mode (§9.5),
      low-stock behaviour, WhatsApp default template language.
- [ ] Store settings: one workspace can hold several stores (website,
      YouCan, Instagram…); each store has a source, a default carrier,
      and its own `externalOrderId` namespace.
- [ ] Settings changes that affect money (packaging cost, allocation
      mode, currency) are Owner/Admin-only and written to AuditLogs.

---

## 13. Non-functional requirements

### 13.1 Tenant isolation (highest priority)

- [ ] Every tenant-owned document carries `workspaceId`; every
      tenant-scoped query filters by it server-side. There is no
      code path that queries orders/customers/products/finance by ID
      alone without verifying workspace membership.
- [ ] A `workspaceId` supplied by the frontend (header, query, or body)
      is never trusted: the server verifies the authenticated user is a
      member of that workspace before any data access.
- [ ] Automated tests prove a user cannot read, update, delete, or
      access records belonging to another workspace — for orders,
      customers, products, finance, and files. A test that only checks
      the UI is not sufficient.
- [ ] Files (receipts, labels, CSVs) are stored under a workspace-scoped
      path/key; signed URLs (if used) are scoped and short-lived.

### 13.2 Roles and permissions (enforced server-side)

| Capability | Owner | Admin | Manager | Operator | Viewer |
|---|---|---|---|---|---|
| Manage workspace, billing, settings | ✓ | ✓ | — | — | — |
| Manage team / roles | ✓ | ✓ | — | — | — |
| Change financial config (costs, allocation) | ✓ | ✓ | — | — | — |
| View finance / profit / reconciliation | ✓ | ✓ | ✓ | — | ✓ (read-only) |
| Record expenses / payouts | ✓ | ✓ | ✓ | — | — |
| Create / edit orders (pre-shipping) | ✓ | ✓ | ✓ | ✓ | — |
| Confirm orders | ✓ | ✓ | ✓ | ✓ | — |
| Mark delivered (manual) | ✓ | ✓ | ✓ | — | — |
| Ship / manage shipments | ✓ | ✓ | ✓ | ✓ | — |
| Manage products / stock | ✓ | ✓ | ✓ | — | — |
| Manage customers / notes / tags | ✓ | ✓ | ✓ | ✓ | — |
| Manage returns | ✓ | ✓ | ✓ | — | — |
| Manage automation / integrations | ✓ | ✓ | ✓ | — | — |
| Import / export | ✓ | ✓ | ✓ | export: own queue only* | — |
| View dashboard / orders / customers | ✓ | ✓ | ✓ | ✓ | ✓ |

\* Operator export, if enabled, is limited to orders they handled and is
logged; the default is Manager+ for full export. The final rule is set
in Settings and enforced server-side.

- [ ] The UI hides actions the role cannot perform, but the backend is
      the enforcement point: a direct API call with a lower role must
      fail with `403`.

### 13.3 Security

- [ ] Bcrypt password hashing; HTTP-only cookie sessions; CSRF protection
      where applicable; rate limiting on auth and on webhook endpoints;
      CORS allow-list (no `*` with credentials); security headers
      (Helmet or equivalent); input validation on every endpoint (Zod);
      centralised error handling; no stack traces in production.
- [ ] Secrets only via environment variables; no secret in the repo, in
      logs, or in frontend code. Integration tokens encrypted at rest.
- [ ] AuditLogs for: auth events, role changes, status transitions to
      `delivered`/`returned`/`cancelled`, financial config changes,
      expense/payout creation, exports, integration connect/disconnect,
      customer merges, data export/deletion.
- [ ] Privacy by design: data export (all workspace data, machine-readable)
      and deletion (workspace + anonymisation) workflows exist; a
      deletion request is confirmed, logged, and completed within the
      period stated in Settings.
- [ ] Security assumptions and limitations are documented in
      `docs/SECURITY.md` (to be written in Phase 1); known gaps are
      listed, not hidden.

### 13.4 Performance, reliability, mobile

- [ ] Pagination everywhere (default 20, max 100); no unbounded list
      endpoint; no unbounded embedded arrays in schemas.
- [ ] Indexed queries (§6.6: p95 < 500 ms at 10k orders/workspace;
      dashboard p95 < 800 ms). Compound indexes per
      `docs/DATABASE_SCHEMA.md` (to be written in Phase 1).
- [ ] Slow external calls (WhatsApp, carrier, AI) run in background jobs
      (BullMQ/Redis when configured); the request path never waits on
      them. A failed job is retried with backoff, then reported — never
      lost silently.
- [ ] All major pages usable on a phone (single-column layouts, thumb-
      reachable primary actions, tables that collapse to cards);
      verified on phone + tablet + desktop, in EN/FR/AR.
- [ ] Uptime-relevant behaviour: the app degrades honestly — if the
      carrier API is down, shipments show "carrier unavailable, retrying"
      with the last known state, not a fake "delivered".

### 13.5 Quality bar

- Unit + integration + end-to-end tests (Vitest, Supertest, Playwright).
  Priority areas: auth, tenant isolation, permissions, order creation,
  duplicate detection, CSV import, status transitions, webhook
  idempotency, financial calculations, carrier reconciliation,
  subscription limits, integration failures, data export.
- No feature ships with a placeholder that looks functional. If it is
  not built, the UI says so ("coming soon — not yet available") and the
  API returns `501` or an honest "not configured" response, never fake
  data.

---

## 14. Implementation phases and acceptance gates

Build in order. **Do not start the next phase until the previous phase
passes its gate.** Each gate is checked by running the tests, the lint,
and the production build — not by reading the code.

| Phase | Scope | Acceptance gate |
|---|---|---|
| **1 — Foundation** | Repo, frontend + backend setup, DB connection, auth, workspaces, roles/permissions, shared UI system, docs (`README`, architecture, schema, API, security, roadmap, testing, deployment) | Register → workspace → invite → login works end-to-end; cross-workspace access tests pass; tenant-isolation tests pass; lint + build green |
| **2 — Core Operations** | Orders, customers, products, lifecycle, OrderEvents, CSV import/export, duplicate detection | Full order lifecycle test passes; import of a 1,000-row file reports correctly; duplicate re-import imports 0; bulk actions audited |
| **3 — Finance** | Costs, profit calculations, ledger, COD reconciliation, carrier payouts, dashboard analytics | Hand-computed profit fixtures pass for delivered/settled, delivered/unsettled, returned, cancelled, and all 4 ad-allocation modes; reconciliation matches a sample payout with exceptions listed |
| **4 — Integrations** | WhatsApp adapter (mock → real), first carrier adapter, background jobs, webhooks | Mock carrier + mock WhatsApp pass end-to-end; a real carrier webhook delivered twice creates one event; signature verification rejects a forged webhook |
| **5 — Intelligence** | Automation rules, AI Gateway (deterministic first), advanced analytics, returns management | Example rule (§12.1) passes; AI returns "insufficient data" on an empty workspace; returns flow restores stock only when resellable |
| **6 — Beta** | Security review, performance testing, E2E testing, documentation, pilot merchants | Security checklist in `docs/SECURITY.md` complete; Playwright suite green on phone/tablet/desktop; pilot merchant completes a full day (create → confirm → ship → deliver → reconcile) without engineer help |

---

## 15. Risks, dependencies, and open questions

### 15.1 Risks

| Risk | Impact | Mitigation |
|---|---|---|
| Carrier APIs differ widely; some Moroccan carriers have no public API / webhooks | Shipping + reconciliation delayed | Adapter interface first; mock carrier; CSV payout import as a fallback reconciliation path in Phase 3 (a carrier payout can be imported from a file, not only from an API) |
| WhatsApp Business Platform approval / template approval takes time | Confirmation automation delayed | Mock adapter + manual WhatsApp (click-to-chat link) as the Phase 2 fallback; templates submitted early |
| Ad-spend data lives in Meta Ads, not in the app | Profit is wrong if ad spend is missing | Manual expense entry from day one; Meta import is an enhancement, not a precondition for profit |
| Merchant enters wrong product costs | All profit figures wrong | Cost mandatory (§8.2); cost shown on every profit breakdown so errors are visible; bulk cost import with review |
| Single developer + AI agent team | Scope creep, burnout | Phase gates (§14); no phase starts until the previous gate passes |

### 15.2 External dependencies (all env-configured, none hardcoded)

MongoDB Atlas; Redis/BullMQ (when jobs are needed); S3-compatible
storage (receipts, labels, CSVs); Vercel (frontend); Node hosting
(backend + workers); WhatsApp Business Platform; first carrier API;
email provider (password reset / invites); optional LLM provider
(AI Gateway).

### 15.3 Questions that genuinely block development (for Waha)

1. **First carrier:** which carrier should Phase 4 integrate first
   (the one his merchants actually use)? This decides the first real
   adapter; the mock carrier covers everything until he answers.
2. **Plan limits:** what are the free-tier limits (orders/month, seats,
   WhatsApp messages)? Needed before Phase 6 billing enforcement, not
   before Phase 1.
3. **Email provider:** which provider sends password-reset and invite
   emails (or should the MVP use a transactional provider Waha already
   has)? Without one, those flows honestly report unavailability (§5.2).
4. **E-commerce priority:** YouCan or Shopify first for the Phase 4
   store adapter? CSV import covers both until he answers.
5. **BaloBali migration:** should the existing BaloBali store become the
   first workspace/store on COD Commerce OS (import its orders via CSV),
   or stay a separate app? The mapping is in §6.1 either way.

*No other question blocks Phase 1. Phase 1 proceeds on the defaults in
§4 (MAD, Africa/Casablanca, EN/FR/AR, per-delivered ad allocation).*

---

## Appendix A — Glossary

| Term | Meaning |
|---|---|
| COD | Cash on Delivery — the customer pays the carrier in cash at the door. |
| Delivered Profit Intelligence | The product's core: profit computed from delivered + settled orders, with a full cost breakdown. |
| Expected profit | Profit on delivered-but-unsettled orders (the carrier still holds the cash). Labelled, never mixed with realised profit. |
| Realised profit | Profit on delivered-and-settled orders (the cash arrived). |
| Outstanding COD | Delivered COD not yet settled by the carrier. |
| Carrier payout / settlement | A payment from the carrier to the merchant covering a set of delivered orders. |
| Reconciliation | Matching payout allocations to delivered orders; unmatched items become exceptions. |
| Workspace | One merchant's isolated tenant (all data is scoped to it). |
| Store | A sales channel inside a workspace (website, YouCan, Instagram…). |
| Ledger entry | One append-only financial fact; the source of truth for profit. |
| Order event | One append-only record of a status change or important order action. |

## Appendix B — Traceability

- Master prompt: `COD COMMERCE OS` (2026-12-09) — vision, stack,
  principles, phases 1–6, working rules.
- Companion document: `docs/API_DOCUMENTATION.md` (same Phase 0) — the
  API contract that implements this document.
- Prior art consulted: BaloBali order model
  (`balobali-apk/abaya-app/server/src/models/Order.js`) and KDP
  Intelligence docs (`kdp-intelligence/docs/api.md`,
  `kdp-intelligence/docs/database.md`) — envelope, cookie auth, and
  workspace conventions reused; money representation deliberately
  changed to integer centimes (§4.1).
