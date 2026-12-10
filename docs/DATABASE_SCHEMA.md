# COD Commerce OS — Database Schema

| Field | Value |
|---|---|
| Status | **Phase 0 — Draft for approval** |
| Date | 2026-12-09 |
| Database | MongoDB Atlas (MongoDB 7+/8) · ODM: Mongoose 8 · Node.js ≥ 20 · ES modules |
| Companion doc | `SYSTEM_ARCHITECTURE.md` (§6 tenant isolation, §7 money, §5 adapters) |
| Default currency | `MAD` · Default timezone `Africa/Casablanca` · Locales EN / FR / AR |

> **Read this first.** This document is the normative schema for Phase 1.
> A Phase 1 implementation that deviates from a field type, an enum, an index,
> or the money rule below is a defect, not a style choice. Where a decision is
> genuinely open, it is marked **OPEN** with its default.

---

## 0. Global conventions (apply to every collection unless stated otherwise)

### 0.1 Common fields

Every collection has Mongoose `timestamps: true` (`createdAt`, `updatedAt`),
unless it is append-only (then `createdAt` only — see §9, §18, §23).

```js
// Every tenant-owned document — no exceptions
workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true, index: true }
```

Collections that are **not** tenant-owned (global/platform scope) are exactly
two: `Users` (§1 — a user exists before any workspace) and the platform-level
fields of `Subscriptions` (§20, which still carries `workspaceId`). Everything
else carries `workspaceId`, is created from `req.workspaceId` (never from client
input), and is queried with `{ workspaceId }` on every read/write — see
`SYSTEM_ARCHITECTURE.md` §6.2. A Mongoose pre-hook guard that throws when a
tenant query lacks `workspaceId` is defence-in-depth, not a substitute.

### 0.2 Money — integer minor units (normative, irreversible)

> **All money is an integer number of minor units (centimes for MAD).
> `24900` = 249.00 MAD. No floats. No Decimal128. No money strings.**

- Field naming: every money field ends in **`Minor`**:
  `unitPriceMinor`, `totalMinor`, `codAmountMinor`, `costMinor`, `amountMinor`.
- Type: `Number`, `required` where the value is intrinsic, `min: 0` unless the
  field explicitly allows negatives (refunds / adjustments on ledger entries
  only), validated as an integer by Mongoose (`Number.isInteger`) **and** by Zod
  at the API boundary.
- Currency: sibling field `currency: { type: String, default: 'MAD', enum: ['MAD', /* future: 'EUR','USD','AED','SAR','EGP', … */] }`
  on every money-bearing document and on every money-bearing line (order items,
  ledger entries, expenses). MVP is MAD-only; the field exists so multi-currency
  can be added without a migration.
- Rounding: **half-up**, computed in integers at the boundary
  (`packages/shared/src/money.js`). See `SYSTEM_ARCHITECTURE.md` §7.2 for the
  line-total, discount, and ad-allocation remainder rules.
- **Deliberate break from KDP:** KDP stores money as `Decimal128`
  (`~/workspace/kdp-intelligence/server/src/utils/money.js`). COD does not:
  Decimal128 serialises as `{"$numberDecimal": "249.00"}` in JSON, breaks naive
  aggregations, and requires a conversion at every consumer. Integers are exact
  in JS, JSON, and MongoDB `$sum`. **Deliberate break from BaloBali:** BaloBali
  stores `price: Number` as a float (`~/workspace/balobali-apk/abaya-app/server/src/models/Order.js`).
  Float money is banned in COD.

### 0.3 Phone normalisation (Moroccan, normative)

- Stored canonical form: **E.164** `+2126xxxxxxxx` / `+2127xxxxxxxx`
  (mobile), `+2125xxxxxxxx` accepted for landlines but flagged.
- Normalisation (shared helper `packages/shared/src/phone.js`, used by the API,
  the CSV importer, and the ecommerce adapters):
  strip spaces/dashes/dots/parentheses → leading `0` becomes `+212` →
  leading `212` becomes `+212` → validate `^\+212[67]\d{8}$` (mobile).
- Every customer-facing phone field stores **both**:
  `phone` (normalised — the lookup/dedup key) and `phoneRaw` (as supplied).
- Never store a phone as a JS `Number` (leading zeros and `+` are lost).

### 0.4 IDs, references, and soft delete

- `_id`: default `ObjectId`. Public-facing numbers are separate fields
  (`orderNumber`, `shipmentNumber`, …) — never expose raw ObjectIds as business
  identifiers in URLs shown to merchants where a readable number exists.
- References: `ObjectId` + `ref`, always **within the same workspace**; the
  service layer verifies the referenced document belongs to `req.workspaceId`
  before linking it (a `productId` from another workspace must 404, not link).
- Referential consistency is enforced in services, not by MongoDB (no FKs).
  Deleting a product that has orders is forbidden while orders reference it
  (the product is deactivated instead — `status: 'archived'`).
- Soft delete: `deletedAt: { type: Date, default: null }` on Orders, Customers,
  Products, ProductVariants, Stores, AutomationRules. Default queries exclude
  `deletedAt != null`. Hard delete exists only in the workspace-erasure flow.
- No unbounded embedded arrays. High-volume or independently-queried data lives
  in its own collection: `OrderItems`, `OrderEvents`, `Messages` (see §8, §9, §15).
  Small, bounded snapshots (≤ ~20 entries, never user-appended without limit)
  may be embedded and are marked as such below.

### 0.5 Index conventions

- Every tenant collection has `{ workspaceId: 1, createdAt: -1 }` (list pages)
  and `{ workspaceId: 1, status: 1, createdAt: -1 }` (or its status equivalent)
  unless the collection has no status field.
- Unique indexes are **always scoped to `workspaceId`** (a duplicate in another
  merchant's workspace is not a duplicate). Globally-unique fields exist only
  where the value is globally unique by nature (`Users.email`,
  `Integrations` provider account IDs are unique per workspace, not global).
- Index names are explicit (`name: '…'`) so a failed index build is diagnosable
  in Atlas. Background index creation in production; `autoIndex: false` in
  production, indexes created by a migration script (Phase 1).
- Text search: a single `{ workspaceId: 1, <field>: 'text' }` index per
  collection where free-text search is required (Orders: customer name/phone;
  Customers: name/phone; Products: name/SKU). Atlas Search is a Phase 5 option,
  not an MVP dependency.

---

## 1. Users

Platform identity. A user exists before any workspace; workspace membership is
a separate collection (§3). **Not tenant-owned** (no `workspaceId`).

| Field | Type | Required / Default | Notes |
|---|---|---|---|
| `name` | String, trim, maxlength 100 | required | Display name |
| `email` | String, lowercase, trim | required, unique (global) | Login identifier; unique index `{ email: 1 }` |
| `passwordHash` | String | required | `bcryptjs`, cost 12. Never selected by default (`select: false`), never logged, never returned |
| `phone` | String | optional | Normalised E.164 if present (§0.3) |
| `locale` | String, enum `['en','fr','ar']` | default `'fr'` | UI locale; Morocco-first default is French, user-changeable |
| `timezone` | String | default `'Africa/Casablanca'` | IANA timezone |
| `role` | String, enum `['user','admin']` | default `'user'` | **Platform** role only (support/super-admin). Tenant permissions come from `WorkspaceMembers.role` (§3) — never use this field to authorise tenant data |
| `status` | String, enum `['active','suspended','pending_verification']` | default `'pending_verification'` | `suspended` blocks login everywhere. **Phase 1 deviation:** register sets `status: 'active'` — there is no email-verification flow yet, so `pending_verification` is reserved for a future verification flow (see Appendix C). |
| `emailVerifiedAt` | Date | default `null` | |
| `lastLoginAt` | Date | default `null` | |
| `passwordChangedAt` | Date | default `null` | Invalidates JWTs issued before it (refresh-token rotation check) |
| `refreshTokens` | `[{ tokenHash, createdAt, expiresAt, revokedAt, deviceLabel, ip }]` | default `[]` | **Bounded:** keep last 5 per user; older entries pruned on login. Stores **hashes** only, never raw tokens. See `SYSTEM_ARCHITECTURE.md` §6.1 — OPEN: rotating refresh vs KDP's single 7-day JWT; default is rotating refresh |
| `passwordResetTokenHash` | String | default `null` | Hashed, single-use, 1-hour expiry (`passwordResetExpiresAt`) |
| `passwordResetExpiresAt` | Date | default `null` | |

**Indexes:** `{ email: 1 }` unique; `{ status: 1, createdAt: -1 }`.

**Decisions / risks:** email is the global unique login key — a merchant who
wants two workspaces under two emails must use two accounts (documented in
onboarding). Password-reset tokens are hashed like passwords; a DB leak does
not yield usable reset links.

---

## 2. Workspaces

The tenant. One merchant organisation = one workspace. All tenant data hangs
off this document.

| Field | Type | Required / Default | Notes |
|---|---|---|---|
| `name` | String, trim, maxlength 120 | required | Merchant / brand name, e.g. `BaloBali` |
| `slug` | String, lowercase | required, unique (global) | URL-safe, generated from name + short suffix on collision |
| `ownerId` | ObjectId → `User` | required | The Owner (also has a `WorkspaceMembers` row with `role: 'owner'`) |
| `status` | String, enum `['active','suspended','trialing','past_due']` | default `'trialing'` | `suspended`/`past_due` block writes (reads allowed) |
| `defaultCurrency` | String, enum `['MAD']` (extendable) | default `'MAD'` | MVP: MAD only |
| `locale` | String, enum `['en','fr','ar']` | default `'fr'` | Workspace default for emails/templates |
| `timezone` | String | default `'Africa/Casablanca'` | |
| `logoUrl` | String | optional | S3 key/URL (§SYSTEM_ARCHITECTURE.md §10.2) |
| `contactEmail` | String, lowercase | optional | Merchant notification email (cf. BaloBali `Balobali.brand.ma@gmail.com` pattern) |
| `contactPhone` | String | optional | Normalised E.164 |
| `settings` | subdocument (see below) | defaults | Finance + operations settings — the only place workspace-wide defaults live |
| `settings.adsAllocation` | String, enum `['per_order','per_delivered_order','revenue_based','manual']` | default `'per_delivered_order'` | How ad spend is allocated to profit (see §7.2 in companion doc). Change is audited |
| `settings.showCostsToOperators` | Boolean | default `false` | If `false`, Operator role never sees cost prices / margins (field-level filtering in services) |
| `settings.codConfirmationRequired` | Boolean | default `true` | Orders must pass confirmation before shipping |
| `settings.lowStockThreshold` | Number (integer) | default `5` | Default per-variant threshold (overridable per variant) |
| `settings.orderNumberPrefix` | String, maxlength 10 | default `'CMD'` | e.g. `CMD-000123`; per-workspace sequence (see §8) |
| `settings.orderNumberNext` | Number (integer) | default `1` | Atomic counter — incremented with `findOneAndUpdate` `$inc`; the sequence, not the display, is the source of truth |
| `settings.whatsappEnabled` | Boolean | default `false` | Derived from a connected WhatsApp integration; not settable directly without one |
| `settings.ai` | subdocument `{ provider, enabled, monthlyLimitMinor, monthlyCallLimit }` | defaults (`deterministic`, `true`, `null`, `null`) | AI Gateway settings — see §22. `monthlyLimitMinor` is a cost cap in integer centimes; `null` = uncapped |

**Indexes:** `{ slug: 1 }` unique; `{ ownerId: 1, createdAt: -1 }`;
`{ status: 1, createdAt: -1 }`.

**Decisions / risks:** the order-number counter lives on the Workspace (not a
separate counters collection) so the `$inc` and the order insert can be reasoned
about together; a gap in the sequence after a failed insert is acceptable and
documented (numbers are not required to be gapless, only unique and monotonic).
`settings` is a bounded subdocument — adding a new setting is a schema change,
not a free-form bag, so settings stay typed and validated.

---

## 3. WorkspaceMembers

Join table: who belongs to which workspace, with which role. This is the
collection `workspaceScope` checks (`SYSTEM_ARCHITECTURE.md` §6.2).

| Field | Type | Required / Default | Notes |
|---|---|---|---|
| `workspaceId` | ObjectId → `Workspace` | required | |
| `userId` | ObjectId → `User` | required | |
| `role` | String, enum `['owner','admin','manager','operator','viewer']` | required, default `'operator'` | Per-workspace role (§6.3 in companion doc). KDP had `owner/admin/member/viewer`; COD replaces ambiguous `member` with `manager`/`operator` |
| `status` | String, enum `['active','invited','suspended']` | default `'invited'` | `invited` until the invite is accepted; `suspended` blocks access without deleting history |
| `invitedBy` | ObjectId → `User` | optional | |
| `invitedAt` / `joinedAt` | Date | default `null` | |
| `permissionsOverride` | `[String]` | default `[]` | **Rare, explicit** extra/revoked permission strings; empty in 99% of rows. Kept so a single person can be granted e.g. `orders:mark-delivered` without a role change. Audited on change |

**Indexes:** `{ workspaceId: 1, userId: 1 }` **unique** (one membership per
user per workspace); `{ userId: 1, createdAt: 1 }` (finding a user's workspaces);
`{ workspaceId: 1, role: 1 }`.

**Decisions / risks:** there must always be ≥ 1 active `owner` per workspace —
enforced in the service (removing/demoting the last owner is rejected).
`role` changes are audited (`AuditLogs`).

---

### 3.1 WorkspaceInvitations

Added in Phase 1 (not in the Phase 0 draft). One row per invite; accepting it
creates the `WorkspaceMember` (§3). **Tenant-owned** (`workspaceId`).

| Field | Type | Required / Default | Notes |
|---|---|---|---|
| `workspaceId` | ObjectId → `Workspace` | required | Single-workspace invite — the invitee joins this workspace only |
| `email` | String, lowercase, trim | required | The invitee's email; accept requires the signed-in user's email to match (case-insensitive) |
| `role` | String, enum `['admin','manager','operator','viewer']` | required | `owner` is not invitable — a workspace has one Owner |
| `tokenHash` | String | required | SHA-256 of the raw token; the raw token is **never stored or logged**. Returned to the inviter once at creation (Phase 1 has no email provider); in production it must be emailed instead |
| `status` | String, enum `['pending','accepted','expired','revoked']` | default `'pending'` | Accepting sets `accepted`; an accept attempt past `expiresAt` flips it to `expired` and returns `410` |
| `expiresAt` | Date | required | Creation + 7 days |
| `invitedBy` | ObjectId → `User` | required | |
| `acceptedBy` / `acceptedAt` | ObjectId / Date | default `null` | Set on accept |

**Indexes:** `{ tokenHash: 1 }` unique (accept lookup); `{ workspaceId: 1, email: 1, status: 1 }` (one pending invite per email per workspace — re-inviting while one is pending is rejected with `409`).

**Decisions / risks:** the token is the only secret in the flow — anyone with
the link can accept *as the invited email*, so the link must only reach the
invitee. Tokens are single-use: a second accept returns `409`. No email is
sent in Phase 1; the inviter shares the `/invite/:token` link manually.

---

## 4. Stores

A sales channel inside a workspace (website, YouCan store, Instagram DM, …).
Orders belong to a store; products may be shared across stores.

| Field | Type | Required / Default | Notes |
|---|---|---|---|
| `workspaceId` | ObjectId → `Workspace` | required | |
| `name` | String, trim, maxlength 120 | required | e.g. `BaloBali — Website` |
| `type` | String, enum `['website','youcan','shopify','instagram','whatsapp','manual','other']` | required, default `'website'` | Channel type; `youcan`/`shopify` link to an `Integrations` row |
| `slug` | String, lowercase | required | Unique per workspace |
| `integrationId` | ObjectId → `Integration` | optional (default `null`) | Set when the store is fed by an ecommerce integration |
| `url` | String | optional | Storefront URL |
| `currency` | String | default `'MAD'` | Inherits workspace default; overridable for a future multi-currency store |
| `isDefault` | Boolean | default `false` | Exactly one default per workspace (enforced in service) |
| `status` | String, enum `['active','archived']` | default `'active'` | Archived stores accept no new orders |
| `deletedAt` | Date | default `null` | Soft delete (§0.4) |

**Indexes:** `{ workspaceId: 1, slug: 1 }` unique; `{ workspaceId: 1, status: 1 }`;
`{ workspaceId: 1, createdAt: -1 }`.

---

## 5. Products

Sellable product (e.g. BaloBali *Ruffle Abaya*). Price/cost live on the variant
(§6) where sizes/colours differ; the product holds the shared commercial data.

| Field | Type | Required / Default | Notes |
|---|---|---|---|
| `workspaceId` | ObjectId → `Workspace` | required | |
| `storeId` | ObjectId → `Store` | optional | `null` = sold in all stores of the workspace |
| `name` | String, trim, maxlength 200 | required | |
| `slug` | String, lowercase | required | Unique per workspace |
| `description` | String, maxlength 5000 | default `''` | |
| `category` | String, trim, maxlength 100 | optional | Free text in MVP; a `Categories` collection is Phase 5 if needed |
| `images` | `[{ key, url, alt, sortOrder }]` | default `[]` | **Bounded** (max 10, enforced by Zod). S3 keys, never base64 (§10.2 companion doc) |
| `status` | String, enum `['active','draft','archived']` | default `'draft'` | `archived` = no new orders; existing orders unaffected |
| `tags` | `[String]` | default `[]` | Bounded (max 20, each ≤ 50 chars) |
| `deletedAt` | Date | default `null` | |

**Indexes:** `{ workspaceId: 1, slug: 1 }` unique; `{ workspaceId: 1, status: 1, createdAt: -1 }`;
`{ workspaceId: 1, name: 'text', slug: 'text' }` (text search).

**Decisions / risks:** no `price`/`stock` on the Product itself — those are
variant-level (§6). A product with no variants cannot be ordered (the order
service rejects a variant-less product). This is a deliberate break from
single-product BaloBali, where the product *was* the variant.

---

## 6. ProductVariants

One buyable combination (e.g. Ruffle Abaya / Bordeaux / M). The SKU is the
unit of stock and the unit of cost.

| Field | Type | Required / Default | Notes |
|---|---|---|---|
| `workspaceId` | ObjectId → `Workspace` | required | |
| `productId` | ObjectId → `Product` | required | Parent; must be in the same workspace |
| `sku` | String, trim, uppercase | required | Unique per workspace |
| `name` | String, trim, maxlength 200 | required | e.g. `Ruffle Abaya — Bordeaux — M` (denormalised for order snapshots) |
| `attributes` | subdocument `{ colour, size, … }` | default `{}` | Free-form but typed: `colour: String, size: String`. Extra keys allowed only via schema change — prevents attribute chaos |
| `sellingPriceMinor` | Number (integer minor units) | required, `min: 0` | e.g. `24900` for 249.00 MAD |
| `costPriceMinor` | Number (integer minor units) | required, `min: 0` | Product cost — **never sent to Operator/Viewer** unless `settings.showCostsToOperators` |
| `currency` | String | default `'MAD'` | |
| `stockQuantity` | Number (integer) | required, default `0`, `min: 0` | Current on-hand stock. **Never edited directly by an API client** — only via `adjustStock` (§7) |
| `lowStockThreshold` | Number (integer) | optional | Overrides `Workspace.settings.lowStockThreshold` |
| `barcode` | String | optional | |
| `weightGrams` | Number (integer) | optional | Needed by carriers in Phase 4 |
| `status` | String, enum `['active','archived']` | default `'active'` | |
| `deletedAt` | Date | default `null` | |

**Indexes:** `{ workspaceId: 1, sku: 1 }` **unique**; `{ workspaceId: 1, productId: 1, status: 1 }`;
`{ workspaceId: 1, stockQuantity: 1 }` (low-stock query); `{ workspaceId: 1, createdAt: -1 }`.

### 6.1 Stock movements — why there is no direct stock edit

Stock is money. A stock number that changes without a reason cannot be audited
and cannot be reconciled with orders.

- **Rule:** `stockQuantity` changes only through `productsService.adjustStock({ variantId, delta, reason, referenceType, referenceId, actorId })`,
  which (a) applies the change atomically (`$inc` with a `stockQuantity >= -delta`
  guard so stock never goes negative), (b) writes a **`StockMovements`** row,
  and (c) writes an `AuditLogs` row for manual adjustments.
- **`StockMovements` (supporting collection, not in the master-prompt entity
  list — required by §12 of the master prompt, "avoid changing stock quantities
  without recording the reason"):** `workspaceId, variantId, productId,
  delta (integer, signed), quantityAfter (integer), reason` (enum:
  `order_created | order_cancelled | order_returned | manual_adjustment |
  restock | damage | correction`), `referenceType, referenceId` (e.g. the Order),
  `actorId, note, createdAt`. Indexes: `{ workspaceId: 1, variantId: 1, createdAt: -1 }`,
  `{ workspaceId: 1, referenceId: 1 }`.
- Order creation **reserves** stock (`reason: 'order_created'`, `delta: -qty`);
  cancellation **releases** it (`+qty`); a return **restores** it only if the
  item is marked resellable on the `Returns` row (otherwise `reason: 'damage'`
  with no restoration). A race between two orders for the last unit is resolved
  by the atomic `$inc` guard — the second order fails with
  `INSUFFICIENT_STOCK`, it does not oversell.
- **Future multi-warehouse:** add `warehouseId` to `StockMovements` and a
  `Warehouses` collection; `stockQuantity` on the variant becomes a cached total.
  The movement log is already warehouse-ready; the MVP has one logical warehouse.

---

## 7. Customers

CRM profile, keyed by normalised phone. A customer is created/updated
automatically from orders (upsert by phone) and may also be created manually.
Metrics are **computed from order history**, never typed in by hand.

| Field | Type | Required / Default | Notes |
|---|---|---|---|
| `workspaceId` | ObjectId → `Workspace` | required | |
| `firstName` / `lastName` | String, trim, maxlength 100 | `firstName` required | Stored split; `fullName` is a virtual/helper, not a stored field |
| `phone` | String (E.164) | required | Normalised (§0.3) — the dedup key |
| `phoneRaw` | String | optional | As supplied |
| `phoneSecondary` | String (E.164) | optional | Second number, normalised the same way |
| `email` | String, lowercase | optional | |
| `city` | String, trim, maxlength 100 | optional | Free text in MVP; normalised to a canonical city list in Phase 5 (carrier city codes differ — a mapping table is a Phase 4 task) |
| `address` | String, maxlength 500 | optional | Last known address (snapshot per order is authoritative — see §8) |
| `notes` | String, maxlength 5000 | default `''` | Internal notes (never shown to the customer) |
| `tags` | `[String]` | default `[]` | Bounded (max 20) |
| `whatsappConsent` | String, enum `['granted','denied','unknown']` | default `'unknown'` | See §5.2 companion doc. `consentedAt`, `consentSource` alongside |
| `consentedAt` | Date | default `null` | |
| `consentSource` | String, enum `['order_form','whatsapp','manual','import', null]` | default `null` | |
| `metrics` (denormalised, recomputed) | subdocument | — | **Cached aggregates, recomputed from Orders** (see below). Never edited directly. `metricsUpdatedAt: Date` records the last recompute |
| `metrics.totalOrders` | Number (integer) | default `0` | All orders ever |
| `metrics.deliveredOrders` | Number (integer) | default `0` | |
| `metrics.cancelledOrders` | Number (integer) | default `0` | |
| `metrics.returnedOrders` | Number (integer) | default `0` | |
| `metrics.noAnswerOrders` | Number (integer) | default `0` | Count of orders ending `no_answer` — the COD risk signal |
| `metrics.returnRate` | Number (float, 0–1, 4 dp) | default `0` | `returnedOrders / max(deliveredOrders + returnedOrders, 1)` — **the only float in the schema**, a ratio, never money |
| `metrics.totalDeliveredRevenueMinor` | Number (integer minor units) | default `0` | Σ `totalMinor` of delivered orders |
| `metrics.totalSpentMinor` | Number (integer minor units) | default `0` | Σ `totalMinor` of all non-cancelled orders (display only) |
| `metrics.lastOrderAt` | Date | default `null` | |
| `metrics.firstOrderAt` | Date | default `null` | |
| `deletedAt` | Date | default `null` | |

**Indexes:** `{ workspaceId: 1, phone: 1 }` **unique** (one profile per phone per
workspace — the dedup key); `{ workspaceId: 1, phoneSecondary: 1 }` sparse;
`{ workspaceId: 1, createdAt: -1 }`; `{ workspaceId: 1, city: 1, createdAt: -1 }`;
`{ workspaceId: 1, fullName: 'text', phone: 'text' }` — implemented as a text
index on `firstName, lastName, phone`.

**Decisions / risks:** metrics are denormalised for list-page performance
(a CRM list must not run an aggregation per row), but they are **derived**:
`customersService.recomputeMetrics(customerId)` runs after every order
transition and nightly as a reconciliation job; a mismatch between the cached
metrics and a live aggregation is a bug, and the nightly job reports it.
No unsupported assumptions are stored (no "likely to buy", no inferred income
— master prompt §11). `returnRate` uses delivered+returned as its denominator,
so a customer with only cancelled orders has rate `0`, not `NaN`.

---

## 8. Orders

The central document. Money fields are **frozen snapshots** taken at order
creation (prices/costs as they were then). A later price change never rewrites
history; a correction is a new `OrderEvent` + (if money changes) a ledger entry.

| Field | Type | Required / Default | Notes |
|---|---|---|---|
| `workspaceId` | ObjectId → `Workspace` | required | |
| `storeId` | ObjectId → `Store` | required | |
| `customerId` | ObjectId → `Customer` | required | Resolved by normalised phone at creation |
| `orderNumber` | String | required | Human number: `{prefix}-{sequence, zero-padded 6}` e.g. `CMD-000123`. Unique **per workspace** |
| `externalOrderId` | String | optional (default `null`) | ID from YouCan/Shopify/CSV. Unique per workspace **when present** (sparse unique index) |
| `source` | String, enum `['manual','website','youcan','shopify','whatsapp','instagram','csv']` | required, default `'manual'` | Origin channel |
| `status` | String, enum — see §8.1 | required, default `'new'` | **Order lifecycle** (single field; payment/shipping are separate — §8.2) |
| `paymentStatus` | String, enum `['unpaid','cod_pending','collected','settled','refunded']` | required, default `'cod_pending'` | Money state — independent of `status` (see §8.2) |
| `shippingStatus` | String, enum `['not_shipped','ready','shipped','in_transit','out_for_delivery','delivery_problem','delivered','returned_to_sender','cancelled']` | required, default `'not_shipped'` | Carrier state — independent of `status` |
| `customerSnapshot` | subdocument (required) | — | **Frozen copy** of customer data at order time: `{ firstName, lastName, phone (normalised), phoneRaw, email, city, address, notes }`. The order must survive the customer profile being edited or deleted |
| `city` | String | required (denormalised from snapshot) | Indexed for filtering — Moroccan COD is city-driven |
| `address` | String | required | Delivery address as given for this order |
| `notes` | String, maxlength 2000 | default `''` | Merchant notes |
| `customerNotes` | String, maxlength 2000 | default `''` | Notes the customer wrote at checkout |
| `subtotalMinor` | Number (integer) | required, `min: 0` | Σ line totals (see §9 for lines) |
| `discountMinor` | Number (integer) | default `0`, `min: 0` | Order-level fixed discount; `≤ subtotalMinor` (validated) |
| `shippingFeeMinor` | Number (integer) | default `0`, `min: 0` | What the **customer** pays for delivery (often `0` — free shipping, cf. BaloBali 249 Dh free shipping) |
| `totalMinor` | Number (integer) | required, `min: 0` | `subtotalMinor − discountMinor + shippingFeeMinor`. **This is the COD amount to collect** |
| `currency` | String | default `'MAD'` | |
| `codAmountMinor` | Number (integer) | required | Denormalised copy of `totalMinor` at creation (the amount the carrier is told to collect). Kept separate so a later `totalMinor` correction does not silently change what the carrier collects |
| `productCostMinor` | Number (integer) | required, default `0` | Σ `unitCostMinor × qty` at order time (frozen) |
| `packagingCostMinor` | Number (integer) | default `0` | Set at packing time (workspace default or per-order override) |
| `outboundShippingCostMinor` | Number (integer) | default `0` | What the merchant pays the carrier to ship (≠ `shippingFeeMinor`) |
| `returnShippingCostMinor` | Number (integer) | default `0` | Set only if returned |
| `expectedCodMinor` | Number (integer) | required | = `codAmountMinor` while unpaid; the receivable |
| `deliveredCodMinor` | Number (integer) | default `0` | Set to `codAmountMinor` when carrier confirms delivery; `0` otherwise. **Not** cash — see §9 |
| `settledMinor` | Number (integer) | default `0` | Amount actually reconciled from a `CarrierPayouts` row. Only this counts as collected cash |
| `duplicateKey` | String | required | See §8.3 — hash for duplicate detection |
| `duplicateOfOrderId` | ObjectId → `Order` | default `null` | Set when this order was created despite a duplicate warning (operator override, audited) |
| `importId` | ObjectId → `ImportJob` (see §8.4) | default `null` | CSV import batch that created this order |
| `importRowNumber` | Number (integer) | default `null` | Row in the source file (for error reports) |
| `tags` | `[String]` | default `[]` | Bounded (max 20) |
| `confirmedAt` / `shippedAt` / `deliveredAt` / `cancelledAt` / `returnedAt` | Date | default `null` | Denormalised timestamps of the corresponding transitions (set by the transition service, never by the client) |
| `confirmedBy` / `deliveredBy` | ObjectId → `User` | default `null` | Actor of the key transitions (audit) |
| `deletedAt` | Date | default `null` | |

### 8.1 Order lifecycle enum (normative)

```
new → pending_confirmation → confirmed → ready_to_ship → shipped → in_transit
  → delivered
  ↘ delivery_problem → (in_transit | delivered | returned | cancelled)
  ↘ returned / cancelled / no_answer   (terminal, from defined states only)
```

Full enum: `['new','pending_confirmation','confirmed','ready_to_ship','shipped',
'in_transit','delivery_problem','delivered','returned','cancelled','no_answer']`.

Allowed transitions are a single source of truth in
`packages/shared/src/orderStatus.js` and enforced in `ordersService.transitionOrder`
— the API rejects any transition not in the map with `INVALID_TRANSITION`
(`409`). Terminal states (`delivered`, `returned`, `cancelled`) have **no**
outgoing transitions except `delivered → returned` (a return after delivery,
via the Returns module, §13) — and that path goes through a Return record, not
a bare status change. `no_answer` is reachable from `pending_confirmation` and
`confirmed` (confirmation calls unanswered) and may return to
`pending_confirmation` for a retry (max 3 attempts — a workspace setting,
`settings.maxConfirmationAttempts`, default `3`; enforced by counting
`OrderEvents` of type `confirmation_attempt`).

### 8.2 Three statuses, three meanings — do not conflate them

| Field | Answers | Who sets it |
|---|---|---|
| `status` | Where is this order in **our** workflow? | Operator / automation / carrier webhook (via the transition map) |
| `paymentStatus` | Where is the **money**? `unpaid` → `cod_pending` (shipped, awaiting carrier) → `collected` (carrier says delivered + COD taken) → `settled` (payout reconciled) → `refunded` | Finance service / payout reconciliation. **Never** set to `settled` by a status change alone |
| `shippingStatus` | Where is the **parcel**? | Carrier adapter / webhook, or manual shipment update |

The classic COD error — "status is Delivered, therefore we have the money" —
is impossible by construction: `status: 'delivered'` sets `deliveredCodMinor`
and `paymentStatus: 'collected'`; only a matched `CarrierPayouts` row sets
`settledMinor` and `paymentStatus: 'settled'`.

### 8.3 Duplicate detection

`duplicateKey` is a SHA-256 hex of:
`workspaceId | phone(normalised) | sorted(variantId:qty) | totalMinor | YYYY-MM-DD`
(computed in `ordersService`, never by the client). On creation the service
looks up `{ workspaceId, duplicateKey }` within the last 24 h:

- Hit + same `externalOrderId` → **reject** as duplicate (`DUPLICATE_ORDER`, `409`)
  unless the caller passes `allowDuplicate: true` with a reason (audited,
  sets `duplicateOfOrderId`).
- Hit without `externalOrderId` → **warn** (response includes
  `warnings: [{ code: 'POSSIBLE_DUPLICATE', orderId }]`) but allow creation —
  a real customer can legitimately order the same thing twice in a day; the
  merchant decides. The CSV importer treats a hit as an **error row** in the
  import report (it does not silently skip or silently create).
- `externalOrderId` collisions are also blocked by the sparse unique index
  (§0.5) — the index is the backstop if the service check races.

### 8.4 CSV import

Imports are a **job** (`csv.import`, §10.1 companion doc), not a synchronous
request. The import writes an `ImportJobs` row (supporting collection:
`workspaceId, fileName, fileKey, status: ['pending','processing','completed','failed'],
totalRows, createdCount, duplicateCount, errorCount, errors: [{ rowNumber, field, message, raw }]`
— `errors` capped at 500 rows, the full report is a downloadable CSV in S3).
`Orders.importId` + `importRowNumber` link each created order to its batch/row.
A garbage file (the KDP audit lesson: a wrong file crashed with a 500) returns
a **validation report**, never a 500.

### 8.5 Indexes (Orders)

| Index | Purpose |
|---|---|
| `{ workspaceId: 1, orderNumber: 1 }` unique | Human order number per merchant |
| `{ workspaceId: 1, externalOrderId: 1 }` unique, sparse | Integration dedup backstop |
| `{ workspaceId: 1, duplicateKey: 1, createdAt: -1 }` | Duplicate lookup |
| `{ workspaceId: 1, createdAt: -1 }` | Default list |
| `{ workspaceId: 1, status: 1, createdAt: -1 }` | Status board / filters |
| `{ workspaceId: 1, paymentStatus: 1, createdAt: -1 }` | Finance: outstanding COD |
| `{ workspaceId: 1, shippingStatus: 1, createdAt: -1 }` | Shipping board |
| `{ workspaceId: 1, customerId: 1, createdAt: -1 }` | Customer history |
| `{ workspaceId: 1, 'customerSnapshot.phone': 1, createdAt: -1 }` | Phone lookup (the field the operator actually searches) |
| `{ workspaceId: 1, city: 1, status: 1 }` | City filters (COD is city-driven) |
| `{ workspaceId: 1, storeId: 1, createdAt: -1 }` | Per-store lists |
| `{ workspaceId: 1, source: 1, createdAt: -1 }` | Source analysis |
| `{ workspaceId: 1, 'customerSnapshot.firstName': 'text', 'customerSnapshot.lastName': 'text', 'customerSnapshot.phone': 'text', orderNumber: 'text' }` | Free-text search |

---

## 9. OrderItems

One line of an order. Separate collection (not embedded): lines are queried,
corrected, and returned independently, and an order can have many lines.

| Field | Type | Required / Default | Notes |
|---|---|---|---|
| `workspaceId` | ObjectId → `Workspace` | required | |
| `orderId` | ObjectId → `Order` | required | |
| `productId` | ObjectId → `Product` | required | |
| `variantId` | ObjectId → `ProductVariant` | required | |
| `sku` | String | required | Snapshot (SKU at order time) |
| `name` | String | required | Snapshot: product + variant name at order time |
| `attributesSnapshot` | subdocument `{ colour, size }` | default `{}` | Snapshot of the variant's attributes |
| `quantity` | Number (integer) | required, `min: 1` | |
| `unitPriceMinor` | Number (integer) | required, `min: 0` | Selling price at order time (frozen) |
| `unitCostMinor` | Number (integer) | required, `min: 0` | Cost price at order time (frozen — the profit basis) |
| `discountMinor` | Number (integer) | default `0`, `min: 0` | Line-level discount |
| `lineTotalMinor` | Number (integer) | required | `roundHalfUp(unitPriceMinor × quantity) − discountMinor` (see §7.2 companion doc) |
| `currency` | String | default `'MAD'` | |
| `returnedQuantity` | Number (integer) | default `0`, `min: 0`, `≤ quantity` | How many of this line were returned (set by the Returns module) |

**Indexes:** `{ workspaceId: 1, orderId: 1 }`; `{ workspaceId: 1, variantId: 1, createdAt: -1 }`
(product performance); `{ workspaceId: 1, productId: 1, createdAt: -1 }`.

**Decisions / risks:** price/cost are snapshots, not live references — if a
variant's price changes tomorrow, yesterday's profit does not change. The
trade-off is storage (a few extra integers per line) for auditability; it is
the right trade.

---

## 10. OrderEvents

**Append-only** history of everything that happened to an order. Never updated,
never deleted (except workspace erasure). The order's `status` is a *cache* of
the latest event; the events are the truth.

| Field | Type | Required / Default | Notes |
|---|---|---|---|
| `workspaceId` | ObjectId → `Workspace` | required | |
| `orderId` | ObjectId → `Order` | required | |
| `type` | String, enum `['created','status_changed','confirmation_attempt','note_added','shipment_created','shipment_updated','delivered','returned','cancelled','payment_changed','duplicate_flagged','imported','exported','manual_edit']` | required | |
| `fromStatus` / `toStatus` | String (order-status enum, §8.1) | default `null` | For `status_changed` |
| `actorId` | ObjectId → `User` | default `null` | `null` = system / carrier webhook / automation (then `source` says which) |
| `actorName` | String | default `''` | Denormalised (the user may later be removed) |
| `source` | String, enum `['manual','carrier_webhook','automation','import','system','api']` | required, default `'manual'` | |
| `note` | String, maxlength 2000 | default `''` | Human reason — mandatory for manual `delivered`, `cancelled`, `returned` (validated in service) |
| `metadata` | Mixed (bounded, ≤ 2 KB) | default `{}` | Provider payload refs (tracking number, webhook event ID) — never full raw payloads (those live in `AuditLogs`/webhook logs if needed) |
| `createdAt` | Date | required | `timestamps` with `updatedAt: false` — append-only |

**Indexes:** `{ workspaceId: 1, orderId: 1, createdAt: 1 }` (chronological history);
`{ workspaceId: 1, type: 1, createdAt: -1 }`; `{ workspaceId: 1, createdAt: -1 }`.

**Decisions / risks:** `OrderEvents` is a separate collection (not an embedded
array on `Order`) because an order's history is unbounded over its life and
embedded arrays grow without limit (§0.4). Idempotency: a carrier webhook
re-delivery with the same `metadata.externalEventId` creates no second event —
the service checks `{ workspaceId, orderId, 'metadata.externalEventId' }`
before inserting (unique partial index on that path where present).

---

## 11. Shipments

One parcel movement for an order (usually 1:1 in the MVP; the collection
supports split shipments later).

| Field | Type | Required / Default | Notes |
|---|---|---|---|
| `workspaceId` | ObjectId → `Workspace` | required | |
| `orderId` | ObjectId → `Order` | required | |
| `carrierId` | ObjectId → `Carrier` | required | |
| `shipmentNumber` | String | required | Merchant-facing number, unique per workspace |
| `trackingNumber` | String | optional | Carrier tracking number (unique per carrier where present) |
| `externalShipmentId` | String | optional | Carrier's shipment ID |
| `status` | String, enum `['created','label_printed','picked_up','in_transit','out_for_delivery','delivery_problem','delivered','returned_to_sender','cancelled']` | required, default `'created'` | Mirrors carrier state; `Orders.shippingStatus` is updated from this |
| `codAmountMinor` | Number (integer) | required | Amount the carrier collects (copied from `Orders.codAmountMinor`) |
| `currency` | String | default `'MAD'` | |
| `shippingCostMinor` | Number (integer) \| `null` | default `0` | What the merchant pays (`null` = not reported by the carrier and no synced rate exists — distinct from a real `0.00 MAD` cost; copies to `Orders.outboundShippingCostMinor` as `0` when unknown) |
| `labelUrl` | String | optional | S3 URL of the carrier label |
| `isTest` | Boolean | default `false` | Sendit test parcel (1 MAD "TEST — NE PAS RAMASSER"): never enters finance — its delivery never moves the order to `delivered`, and payout matching rejects it |
| `senditDistrictId` / `senditDistrictName` | String | optional | Sendit district the parcel was addressed to |
| `neighbourhood` | String | optional | Neighbourhood (required for Casablanca/Mohammedia parcels) |
| `recipientSnapshot` | subdocument `{ name, phone, city, address }` | required | Frozen at shipment creation |
| `weightGrams` | Number (integer) | optional | |
| `lastTrackingAt` | Date | default `null` | Last successful carrier sync |
| `lastTrackingRaw` | Mixed (bounded) | default `{}` | Last normalised tracking payload (not the raw provider dump) |
| `cancelledAt` / `deliveredAt` | Date | default `null` | |
| `deletedAt` | Date | default `null` | |

**Indexes:** `{ workspaceId: 1, shipmentNumber: 1 }` unique;
`{ workspaceId: 1, orderId: 1 }`; `{ workspaceId: 1, trackingNumber: 1 }` sparse;
`{ workspaceId: 1, carrierId: 1, status: 1, createdAt: -1 }`;
`{ workspaceId: 1, status: 1, createdAt: -1 }`.

---

## 12. Carriers

Workspace-scoped carrier configuration. One row per carrier the merchant uses.
Credentials are **referenced, never stored in plaintext** (§0.5 / §6.5 companion doc).

| Field | Type | Required / Default | Notes |
|---|---|---|---|
| `workspaceId` | ObjectId → `Workspace` | required | |
| `name` | String, trim, maxlength 100 | required | e.g. `Amana`, `Ozon` — display name |
| `code` | String, lowercase, e.g. `amana` | required | Adapter key: selects the file in `adapters/carriers/<code>.js` |
| `status` | String, enum `['active','inactive']` | default `'active'` | |
| `credentialsRef` | String | optional | Reference to the encrypted credential (see §22 `Integrations` — carrier credentials live there; this field holds the `Integration` ID or a vault key ID, never the secret) |
| `config` | Mixed (bounded) | default `{}` | Non-secret settings: default service level, COD settlement delay (days), return fee, supported cities |
| `settlementDelayDays` | Number (integer) | default `7` | Expected days from delivery to payout (used to flag overdue settlements) |
| `codFeeMinor` | Number (integer) | default `0` | Carrier COD handling fee per parcel (a cost in profit) |
| `returnFeeMinor` | Number (integer) | default `0` | Fee charged when a parcel is returned |

**Indexes:** `{ workspaceId: 1, code: 1 }` **unique** (one config per carrier per
workspace); `{ workspaceId: 1, status: 1 }`.

**Decisions / risks:** the first carrier is Sendit (chosen 2026-12-10). The
adapter is implemented and tested against mocked HTTP only
(`tests/sendit.test.js`, 46 tests) — it has NEVER been exercised against
live Sendit (no merchant account or keys exist yet), so no live behaviour
is claimed until Waha provides the account + keys and the first live
health check / test parcel runs.

### 12.1 SenditDistrict (Sendit addition)

The synced Sendit district/rate list — the SOURCE OF TRUTH for Sendit
rates. Fetched from `GET /districts` on connect and refreshed weekly
(job `sendit.districts_sync`). The Casablanca tariff from research
(19 DH Casa / 35 DH big cities / 39–45 DH remote) is REFERENCE ONLY
and is never hardcoded anywhere.

| Field | Type | Required / Default | Notes |
|---|---|---|---|
| `workspaceId` | ObjectId → `Workspace` | required | |
| `districtId` | String | required | Sendit's own district id/code |
| `name` | String | required | District name (Latin) |
| `nameAr` | String | optional | Arabic name, when Sendit reports one |
| `city` | String | optional | City the district belongs to |
| `rateMinor` | Number (integer) \| `null` | default `null` | Shipping rate in centimes as reported by Sendit; `null` = not reported (never a hardcoded fallback) |
| `deliveryDaysMin` / `deliveryDaysMax` | Number | default `null` | Delivery window in days, parsed from Sendit's `delivery_time` (e.g. "24-48h" → 1–2) |
| `isNeighbourhood` | Boolean | default `false` | `true` when the city is Casablanca or Mohammedia — Sendit lists those districts as neighbourhoods |
| `syncedAt` | Date | default `null` | Last successful sync |

**Indexes:** `{ workspaceId: 1, districtId: 1 }` **unique**;
`{ workspaceId: 1, city: 1 }`; `{ workspaceId: 1, name: 1 }`.

---

## 13. Returns

A return / exchange request for a delivered order. A return is a
**process**, not just a status — it has its own lifecycle, stock
handling, and money effects. **Implemented Phase 5** — the Phase 0
draft below is replaced by this section (the draft's `resolve`
flow/dispositions, `returnNumber`, `shipmentId`, `type`,
`refundAmountMinor` and `resellable` items were never implemented).

| Field | Type | Required / Default | Notes |
|---|---|---|---|
| `workspaceId` | ObjectId → `Workspace` | required | |
| `orderId` | ObjectId → `Order` | required | One active Return per order (enforced in `returnsService`, not by a unique index) |
| `reason` | String, enum `['damaged','wrong_item','size_fit','customer_refused','other']` | required | |
| `status` | String, enum `['requested','approved','received','restocked','exchanged','refunded','rejected']` | required, default `'requested'` | Flow: `requested → approved → received/restocked → exchanged/refunded` (or `rejected`) |
| `items` | `[{ variantId, productId, quantity }]` | required, non-empty | Bounded (≤ the order's not-yet-returned lines). `variantId` identifies the stock line; `quantity` is the returned qty |
| `restock` | Boolean | default `true` | **Requested** at creation; applied at `receive` (approved + restock → `restocked`, stock restored via `StockMovement` reason `return_restock`; `restock=false` → `received`, no stock change) |
| `returnShippingMinor` | Number (integer) | default `0` | Carrier-charged return shipping; costed once via `financeService.recordReturn` |
| `notes` | String, maxlength 1000 | default `''` | Free text |
| `financeApplied` | Boolean | default `false` | Set when `recordReturn` has run for this Return — prevents double finance application |
| `replacementOrderId` | ObjectId → `Order` | default `null` | New order created by an exchange |
| `requestedBy` | ObjectId → `User` | required | Who requested the return |
| `history` | `[{ status, at, by?, note? }]` | default `[]` | Status transition trail |
| `createdAt` / `updatedAt` | Date | required | `timestamps` |

**Indexes:** `{ workspaceId: 1, orderId: 1 }`; `{ workspaceId: 1, status: 1, createdAt: -1 }`.

**Decisions / risks:** profit effect — a refunded/exchanged return
sets `Orders.status = 'returned'`, zeroes `deliveredCodMinor` for
profit purposes (the order contributes `0` delivered revenue), adds
`returnShippingMinor` as a cost once, and — if the order was settled —
reverses the settlement with explicit ledger entries (the original
payout record is never edited). Product/packaging/outbound costs stay
counted once as sunk costs. The order's original money snapshots are
**not** rewritten; the Return is the record of what changed. Never
double-count: `Return.financeApplied` guards retries, and
`recordReturn`'s ledger idempotency keys make a re-application a
no-op. The Phase 3 `POST /finance/returns/:orderId` path shares
`recordReturn`, so a return recorded either way applies finance
exactly once (the Phase 3 path is superseded but kept working — see
API §9.2). A return that is merely requested/approved/received leaves
the order `delivered` — the status flip happens only at refund/exchange.

---

## 14. Conversations

One conversation thread with a customer (WhatsApp in MVP; extensible to other
channels). Messages live separately (§15).

| Field | Type | Required / Default | Notes |
|---|---|---|---|
| `workspaceId` | ObjectId → `Workspace` | required | |
| `customerId` | ObjectId → `Customer` | required | |
| `orderId` | ObjectId → `Order` | optional | Linked when the conversation is about an order |
| `channel` | String, enum `['whatsapp','sms','email','other']` | required, default `'whatsapp'` | |
| `externalThreadId` | String | optional | Provider thread/conversation ID (unique per workspace + channel, sparse) |
| `status` | String, enum `['open','pending','resolved','archived']` | default `'open'` | |
| `lastMessageAt` | Date | default `null` | Denormalised for list sorting |
| `lastMessagePreview` | String, maxlength 200 | default `''` | Denormalised preview (never sensitive data beyond the message itself) |
| `unreadCount` | Number (integer) | default `0` | Inbound messages not yet read by an operator |

**Indexes:** `{ workspaceId: 1, customerId: 1, createdAt: -1 }`;
`{ workspaceId: 1, orderId: 1 }`; `{ workspaceId: 1, status: 1, lastMessageAt: -1 }`;
`{ workspaceId: 1, channel: 1, externalThreadId: 1 }` unique, sparse.

---

## 15. Messages

One message in a conversation. Separate collection — unbounded per conversation.

| Field | Type | Required / Default | Notes |
|---|---|---|---|
| `workspaceId` | ObjectId → `Workspace` | required | |
| `conversationId` | ObjectId → `Conversation` | required | |
| `direction` | String, enum `['inbound','outbound']` | required | |
| `type` | String, enum `['text','template','image','audio','document','system']` | required, default `'text'` | |
| `body` | String, maxlength 10000 | required for `text`/`template` | Message text (template name + parameters for `template`) |
| `templateName` | String | optional | WhatsApp template name (for `type: 'template'`) |
| `templateParams` | `[String]` | default `[]` | Bounded (max 20) |
| `status` | String, enum `['queued','sent','delivered','read','failed']` | default `'queued'` | Updated by WhatsApp status webhooks |
| `providerMessageId` | String | optional | WhatsApp `wamid.…` — unique per workspace, sparse (webhook dedup) |
| `externalEventId` | String | optional | Idempotency key for inbound webhooks |
| `costMinor` | Number (integer) | default `0` | Per-message cost (WhatsApp template pricing); `0` for inbound/free-form inside the window |
| `currency` | String | default `'MAD'` | |
| `sentBy` | ObjectId → `User` | default `null` | Operator, or `null` for automation/system |
| `sentByAutomationRuleId` | ObjectId → `AutomationRule` | default `null` | Traceability for automated sends |
| `errorCode` / `errorMessage` | String | default `null` | Provider failure detail (for retry/reporting) |
| `mediaKey` | String | optional | S3 key for image/audio/document |
| `createdAt` | Date | required | `timestamps` with `updatedAt: false` — messages are immutable once sent (a correction is a new message) |

**Indexes:** `{ workspaceId: 1, conversationId: 1, createdAt: 1 }` (thread order);
`{ workspaceId: 1, providerMessageId: 1 }` unique, sparse;
`{ workspaceId: 1, status: 1, createdAt: -1 }` (failed-message retry queue);
`{ workspaceId: 1, createdAt: -1 }`.

---

## 16. AutomationRules

A deterministic rule: *when trigger + conditions → actions*.
Form-driven in the MVP; no visual workflow editor. **Implemented
Phase 5** — the Phase 0 draft below is replaced by this section (the
draft's triggers `order_confirmed/order_shipped/order_cancelled/
no_answer/customer_created/shipment_delivered` and actions
`send_whatsapp_text/add_tag/change_status/notify_team` were never
implemented; `retryPolicy`, `priority`, `lastRunAt`, `runCount`,
`errorCount` and soft-delete were not implemented either).

| Field | Type | Required / Default | Notes |
|---|---|---|---|
| `workspaceId` | ObjectId → `Workspace` | required | |
| `name` | String, trim, maxlength 120 | required | e.g. `Confirm high-value orders on WhatsApp` |
| `trigger` | String, enum `['order_created','order_status_changed','order_delivered','order_no_answer','order_returned','order_high_value']` | required | `order_high_value` also fires when `order_created`/`order_status_changed` and `totalMinor >= 50000` (500 MAD) |
| `templateKey` | String | optional, unique sparse per workspace | Set by the seed (`starter:*`) so re-seeding is idempotent; `null` for hand-made rules |
| `conditions` | `[{ field, operator, value }]` | default `[]` | Bounded (max 20), AND semantics. `field` from the allow-list (`totalMinor, status, city, source, paymentStatus, shippingStatus, customerReturnRate, customerTotalOrders, customerDeliveredOrders, customerCancelledOrders, customerReturnedOrders, confirmationAttempts`); `operator` from `['eq','ne','gt','gte','lt','lte','contains','in','not_in']`; `value` is Mixed but size-capped. Evaluated in `automationService` — never `eval` |
| `actions` | `[{ type, templateName?, templateLanguage?, params?, title?, note?, dueHours?, tag? }]` | required, non-empty | Bounded (max 10), **flat** objects (no nested `params`). `type` enum: `['send_whatsapp_template','create_task','send_internal_note','add_order_note','set_order_tag']`. Template params support `{{orderNumber}}`, `{{customerName}}`, `{{totalMinor}}`, `{{totalMAD}}`, `{{city}}`, `{{status}}`, `{{phone}}` |
| `enabled` | Boolean | default `false` | Seeded starter templates are disabled; a rule must be enabled before it fires |
| `createdBy` | ObjectId → `User` | required | |

**Indexes:** `{ workspaceId: 1, trigger: 1, enabled: 1 }` (evaluation
lookup); `{ workspaceId: 1, createdAt: -1 }`;
`{ workspaceId: 1, templateKey: 1 }` unique, sparse (seed idempotency).

**Decisions / risks:** conditions/actions are **data, not code** — a
rule can never execute arbitrary logic. Actions never move money or
change order status (`assign_member`/`change_status` do not exist as
actions). Rules never block the order write — `triggerAutomation()`
catches its own errors per rule. `send_whatsapp_template` skips
(recorded in the run result) when integration/template/consent is
missing instead of failing the run.

---

## 17. AutomationRuns

One execution of one rule (success or failure). Separate from the rule
so run history is unbounded and auditable. **Implemented Phase 5** —
the Phase 0 draft below is replaced by this section (the draft's
`trigger`/`entityType`/`entityId` denormalisation and statuses
`success/partial/failed/skipped` were never implemented; `attempt` /
`durationMs` / `actionsExecuted` do not exist in this shape).

| Field | Type | Required / Default | Notes |
|---|---|---|---|
| `workspaceId` | ObjectId → `Workspace` | required | |
| `ruleId` | ObjectId → `AutomationRule` | required | |
| `triggerEvent` | String (same enum as §16) | required | The trigger that fired |
| `orderId` | ObjectId → `Order` | required | The order the event was about |
| `eventId` | String | required | Stable event id (e.g. `order_created:<orderId>` or the order's event id) — dedupe key part |
| `status` | String, enum `['queued','running','succeeded','failed','dead']` | required, default `'queued'` | `dead` = all 3 attempts exhausted |
| `attempts` | Number (integer) | default `0` | Attempts so far; `maxAttempts` is 3 |
| `maxAttempts` | Number (integer) | default `3` | |
| `depth` | Number (integer) | default `0` | Causal-chain depth; loop guard stops at `depth > 3` |
| `error` | String, maxlength 2000 | default `null` | Last error message |
| `result` | subdocument `{ actions: [{ type, status, detail?, error? }] }` | default `{ actions: [] }` | Per-action outcome (bounded ≤ rule's action count) |
| `idempotencyKey` | String | required | `ruleId:orderId:eventId` — one run per (rule, order, event) |
| `createdAt` / `updatedAt` | Date | required | `timestamps` |

**Indexes:** `{ workspaceId: 1, ruleId: 1, createdAt: -1 }`;
`{ workspaceId: 1, orderId: 1, createdAt: -1 }`;
`{ workspaceId: 1, status: 1, createdAt: -1 }`;
`{ workspaceId: 1, idempotencyKey: 1 }` **unique** (dedupe guard).

**Decisions / risks:** a duplicate-key rejection on the idempotency
index is the dedupe guard working, not an error. Failed and dead runs
are kept and listable (`GET /automation/runs?status=dead`) — failures
are never silent. There is no manual retry endpoint in Phase 5.

### 17.1 AutomationTasks

A follow-up task created by a rule action (`create_task`) or by a user.
Plain reminders — a task never changes order status or money.

| Field | Type | Required / Default | Notes |
|---|---|---|---|
| `workspaceId` | ObjectId → `Workspace` | required | |
| `orderId` | ObjectId → `Order` | optional | |
| `ruleId` | ObjectId → `AutomationRule` | optional | Null for manual tasks |
| `title` | String, trim, maxlength 200 | required | |
| `note` | String, maxlength 2000 | default `''` | |
| `status` | String, enum `['open','done']` | default `'open'` | |
| `dueAt` | Date | optional | From `dueHours` (default 24) at creation |
| `createdBy` | ObjectId → `User` | optional | |
| `createdAt` / `updatedAt` | Date | required | `timestamps` |

**Indexes:** `{ workspaceId: 1, status: 1, dueAt: 1 }`;
`{ workspaceId: 1, orderId: 1 }`.

---

## 18. Expenses

Any cost that is not already on an order: advertising, packaging bought in
bulk, fees, rent, salaries, other operational spend. The other half of profit.

| Field | Type | Required / Default | Notes |
|---|---|---|---|
| `workspaceId` | ObjectId → `Workspace` | required | |
| `type` | String, enum `['advertising','packaging','shipping','return_shipping','fees','rent','salaries','software','tools','other']` | required | |
| `category` | String, trim, maxlength 100 | optional | Free-text sub-category (e.g. `Meta Ads`, `TikTok Ads`) — and, on write, an accepted alias for `type` (validated against the same enum); the API accepts either spelling. |
| `amountMinor` | Number (integer) | required, `min: 1` | Always positive; direction is in `type`/ledger treatment, not a negative sign |
| `currency` | String | default `'MAD'` | |
| `date` | Date | required | The date the expense applies to (not necessarily `createdAt`) — profit is computed by `date` |
| `description` | String, maxlength 1000 | default `''` | |
| `orderId` | ObjectId → `Order` | optional | When the expense belongs to one order (e.g. extra packaging for that order) |
| `adPlatform` | String, enum `['meta','tiktok','google','snapchat','other', null]` | default `null` | For `type: 'advertising'` |
| `adCampaignRef` | String | optional | External campaign ID (for later Meta Ads sync) |
| `allocation` | String, enum `['per_order','per_delivered_order','revenue_based','manual', null]` | default `null` | How this expense is allocated (overrides the workspace default for this row) |
| `allocatedOrderIds` | `[ObjectId]` | default `[]` | **Bounded** (max 500; larger allocations are stored as a query — `allocationQuery` — not as an ID list). Manual allocation only |
| `receiptKey` | String | optional | S3 key of the receipt/invoice |
| `createdBy` | ObjectId → `User` | required | |
| `idempotencyKey` | String | optional | Client-supplied key for safe retries (unique per workspace, sparse) |

**Indexes:** `{ workspaceId: 1, date: -1 }` (profit-by-period);
`{ workspaceId: 1, type: 1, date: -1 }`; `{ workspaceId: 1, orderId: 1 }`;
`{ workspaceId: 1, idempotencyKey: 1 }` unique, sparse.

### 18.1 LedgerEntries (supporting collection — required by the finance module)

The master-prompt entity list has no standalone ledger collection, but §10 of
the master prompt requires "a financial ledger". The ledger is therefore a
**supporting collection** (`LedgerEntries`), and the order's money snapshots
(§8) are *not* the ledger — they are the inputs to it.

| Field | Type | Notes |
|---|---|---|
| `workspaceId`, `orderId` (optional), `expenseId` (optional), `payoutId` (optional) | ObjectId | One entry links to at most one source document |
| `type` | enum `['expected_cod','delivered_cod','settled_cod','product_cost','shipping_cost','packaging_cost','return_shipping_cost','advertising_cost','fee','other_expense','refund','adjustment']` | |
| `amountMinor` | integer, **signed** | Positive = money in / cost incurred as a positive cost? **Convention (normative):** revenue/settlement entries are positive, cost entries are negative, so `Σ amountMinor` over a period = net cash effect. Documented here so no reader has to guess. Refunds are negative revenue |
| `currency` | default `'MAD'` | |
| `date` | Date | The business date (delivery date, payout date, expense date) |
| `status` | enum `['pending','posted','reversed']` | `reversed` (with `reversesEntryId`) instead of deleting — the ledger is append-only |
| `reversesEntryId` | ObjectId → `LedgerEntry` | default `null` |
| `idempotencyKey` | String, unique per workspace | Prevents the KDP double-counting failure: re-import / re-finalisation with the same key creates no second entry |
| `note` | String | |

**Indexes:** `{ workspaceId: 1, idempotencyKey: 1 }` unique;
`{ workspaceId: 1, date: -1 }`; `{ workspaceId: 1, orderId: 1, type: 1 }`;
`{ workspaceId: 1, type: 1, date: -1 }`.

**Profit rule (normative):** profit is always computed **from the ledger +
order snapshots**, never from a stored `profit` field on the order. The
`financeService.computeOrderProfit(orderId)` function is the single
implementation, with the breakdown returned alongside the total.

**Phase 3 profit rule (implemented, 2026-12-10 — see Appendix E):**
basis is **delivered** revenue (`deliveredCodMinor`, delivered orders
only); `grossProfit = delivered revenue − product − packaging −
outbound shipping − return shipping` (fees are NOT in gross);
`netProfit = grossProfit − allocated ads − fees − other expenses`.
Returned orders contribute 0 revenue and their product, packaging,
outbound and return shipping costs are counted exactly once as sunk
costs (TESTING_STRATEGY fixture, net 6,300 centimes — normative over
the earlier API-docs note). Ad-allocation remainder centimes go to the
LARGEST order. Per-order costs use the order's snapshots when set
(> 0); delivered/returned orders fall back to the workspace finance
defaults (packaging 500, outbound 2500, return 2500).

---

## 19. CarrierPayouts

One settlement from a carrier: the carrier's statement for a period, matched
against delivered orders. This is where COD becomes cash.

**Implemented shape (Phase 3, 2026-12-10 — differs from the draft below;
see Appendix E).** There is no `Carrier` collection in Phase 3, so
`carrierName` (string) is the required carrier identifier and
`carrierId` is an optional free-form string reference (kept for a
future Carrier model). `payoutReference` (not `payoutNumber`) is unique
per workspace. `periodStart` / `periodEnd` are optional. `status` ∈
`['pending','received','disputed']` (default `'received'`; a PATCH to
`confirmed` is stored as `received`). `amountMinor` is the payout
total; `expectedAmountMinor` is Σ `deliveredCodMinor` of the allocated
orders; `receivedAmountMinor` equals `amountMinor`. `lines` carry
`{ orderId, orderNumber, expectedMinor, receivedMinor, status, note }`
with `status` ∈ `['matched','missing','amount_mismatch','duplicate',
'unexpected']` (bounded, max 1000 lines). `outstandingMinor` =
`expectedAmountMinor − amountMinor − feesMinor` (floored at 0).
`reconciledBy` / `reconciledAt` are set on creation.

| Field | Type | Required / Default | Notes |
|---|---|---|---|
| `workspaceId` | ObjectId → `Workspace` | required | |
| `carrierName` | String, trim, maxlength 100 | required | The carrier identifier in Phase 3 (no Carrier model) |
| `carrierId` | String | default `null` | Optional free-form reference for a future Carrier model |
| `payoutReference` | String, trim, maxlength 200 | required | Unique per workspace |
| `payoutDate` | Date | required | |
| `periodStart` / `periodEnd` | Date | default `null` | Settlement period (optional in Phase 3) |
| `status` | String, enum `['pending','received','disputed']` | required, default `'received'` | |
| `amountMinor` | Number (integer) | required | Payout total; allocations must sum to it |
| `expectedAmountMinor` | Number (integer) | required | Σ `deliveredCodMinor` of the allocated orders |
| `receivedAmountMinor` | Number (integer) | required | Equals `amountMinor` |
| `feesMinor` | Number (integer) | default `0` | Carrier fees deducted from the payout |
| `currency` | String | default `'MAD'` | |
| `statementKey` | String | optional | S3 key of the carrier's statement file |
| `lines` | `[{ orderId, orderNumber, expectedMinor, receivedMinor, status, note }]` | default `[]` | **Bounded** (max 1000 lines; larger payouts are split into multiple payout rows by period). `status` enum: `['matched','missing','amount_mismatch','duplicate','unexpected']` |
| `outstandingMinor` | Number (integer) | default `0` | `expectedAmountMinor − amountMinor − feesMinor` (floored at 0) |
| `reconciledBy` / `reconciledAt` | ObjectId → `User` / Date | default `null` | Set on creation |
| `createdBy` | ObjectId → `User` | required | |

**Indexes:** `{ workspaceId: 1, payoutReference: 1 }` unique;
`{ workspaceId: 1, carrierName: 1, payoutDate: -1 }`;
`{ workspaceId: 1, status: 1, createdAt: -1 }`.

**Decisions / risks:** reconciliation is a **matching** process, not a blind
accept: each line is matched by tracking/order number; mismatches stay visible
until resolved; only `matched` lines move their order to
`paymentStatus: 'settled'` and write a `settled_cod` ledger entry (§18.1).
The outstanding carrier balance shown on Finance is
`Σ deliveredCodMinor − Σ settledMinor` per carrier — computed live, never a
stored field that can drift. Payout creation/import/dispute are
**Owner/Admin only** (stricter than the §6.3 matrix "Manager+");
settling money is the highest-risk finance action.

---

## 20. Subscriptions

The workspace's billing plan. One active row per workspace (history kept).

| Field | Type | Required / Default | Notes |
|---|---|---|---|
| `workspaceId` | ObjectId → `Workspace` | required | |
| `plan` | String, enum `['free','starter','growth','scale']` | required, default `'free'` | Plan names are **provisional** — pricing is a Phase 6 decision, recorded in `DEVELOPMENT_ROADMAP.md`, not invented here |
| `status` | String, enum `['trialing','active','past_due','cancelled','expired']` | required, default `'trialing'` | |
| `trialEndsAt` | Date | optional | |
| `currentPeriodStart` / `currentPeriodEnd` | Date | optional | |
| `limits` | subdocument (see below) | — | **Enforced in services** (not just displayed). Hitting a limit returns `SUBSCRIPTION_LIMIT` (`403`, API docs §3) with the upgrade path; the AI plan limit returns `429 AI_LIMIT_EXCEEDED` (same code as the gateway's own caps, §22) |
| `limits.maxOrdersPerMonth` | Number (integer) | default `100` (free) | |
| `limits.maxTeamMembers` | Number (integer) | default `3` (free) | Seats in use = active members + pending invitations |
| `limits.maxStores` | Number (integer) | default `1` (free) | |
| `limits.maxAiCallsPerMonth` | Number (integer) | default `0` (free) | `0` = AI disabled on free |
| `limits.maxWhatsappMessagesPerMonth` | Number (integer) | default `0` (free) | |
| `provider` | String, enum `['manual']` | required, default `'manual'` | **Phase 6:** placeholder provider interface — no billing provider chosen, no payment collected. A real provider id must never appear here until that provider is actually connected |
| `externalCustomerId` | String | optional | Billing-provider customer ID (Stripe / Moroccan provider — Phase 6 choice, see §16 companion doc Q4) |
| `externalSubscriptionId` | String | optional | |

**Indexes:** `{ workspaceId: 1, createdAt: -1 }` (latest row = current);
`{ workspaceId: 1, status: 1 }`.

**Decisions / risks:** limits are stored **on the subscription row**, not
hardcoded in services, so a plan change is a data change. Usage counters live
in `AIUsage` (§22) and in monthly aggregation queries for orders/messages —
no separate counters collection in the MVP (a counter that drifts from reality
is worse than a query that is always right; caching is a Phase 5 optimisation
with a reconciliation job).

**Phase 6 implementation (2026-12-10, §6.6):** the model is implemented
(`apps/server/src/models/Subscription.js`) with plan definitions in
`services/billingService.js` (free 100/3/1/0/0; starter 500/5/3/100/500;
growth 2000/10/5/500/2000; scale 10000/25/10/2000/10000 — provisional,
prices unset, `priceMinor: null`). Enforcement is in the services:
`ordersService.createOrder` (orders), `workspaceService.inviteMember`
(seats), `ai/gateway.complete` (AI calls). A plan change creates a new
row and cancels the old one (history kept); a downgrade never deletes
data. `checkWhatsappLimit` / `checkStoreLimit` are implemented and
unit-tested but NOT yet wired into the WhatsApp send / store-create
paths — a disclosed pre-launch gap (see `docs/LAUNCH_READINESS.md`).

---

## 21. Integrations

One connected third-party account per workspace (WhatsApp, YouCan, Shopify,
Meta, AI provider, email, billing). Credentials are encrypted, never plaintext.

| Field | Type | Required / Default | Notes |
|---|---|---|---|
| `workspaceId` | ObjectId → `Workspace` | required | |
| `provider` | String, enum `['whatsapp','carrier','youcan','shopify','meta_capi','email','other']` | required | One row per workspace + provider (unique index). `carrier` rows carry the carrier code in `config.carrierCode`. |
| `name` | String, trim, maxlength 120 | required | Display name, e.g. `WhatsApp — BaloBali` |
| `adapter` | String | default `'mock'` | Which adapter serves the integration: `'mock'` (labelled test adapter), `'sendit'` for the Sendit carrier (first live carrier, chosen 2026-12-10 — implemented and tested against mocked HTTP only, never exercised live), or `'meta_cloud'` for real WhatsApp Cloud API. |
| `status` | String, enum `['not_connected','pending_verification','connected','error']` | required, default `'pending_verification'` | Implemented enum (Phase 4 brief; the draft's `connected/disconnected/error/pending` is superseded — see Appendix F). `error` = last health check / sync failed; surfaced in the UI with the last error. |
| `config` | Mixed (bounded, non-secret) | default `{}` | Template IDs, store URL, model name, webhook URL, scopes — anything that is **not** a secret. WhatsApp `phoneNumberId` lives here (also in credentials for validation). |
| `credentialsCiphertext` | String (`select: false`) | default `null` | AES-256-GCM ciphertext of the secret JSON (API key / token / app secret). Key from env `INTEGRATION_ENCRYPTION_KEY` (preferred) or `SECRETS_ENCRYPTION_KEY` (alias). **Never returned by any API**; only the adapter layer decrypts it, in memory, per call |
| `credentialsRef` | String | optional | Vault/key ID if a secret manager is used instead of the DB field |
| `externalAccountId` | String | optional | Provider's account/store ID |
| `scopes` | `[String]` | default `[]` | Granted OAuth scopes |
| `lastSyncAt` | Date | default `null` | |
| `lastHealthCheckAt` | Date | default `null` | Last health-check run (Phase 4 field, not in the draft). |
| `lastError` | String, maxlength 2000 | default `null` | Last failure (no secrets in it — validated) |
| `connectedBy` | ObjectId → `User` | optional | |

**Indexes:** `{ workspaceId: 1, provider: 1 }` **unique** (one WhatsApp account
per workspace in MVP; multi-account is a schema change, not a hack);
`{ workspaceId: 1, status: 1 }`.

**Decisions / risks:** KDP's `Integration` model already uses
`{ workspaceId, provider, marketplace }` unique — COD drops `marketplace`
(the concept does not apply) and adds the encrypted-credential discipline that
KDP's model did not spell out. An integration row with `status: 'connected'`
but no usable credential is a bug: `testConnection` must pass before the status
flips to `connected`.

---

## 22. AIUsage

One row per AI call (or per blocked/failed attempt). The enforcement
point for workspace AI limits and the cost record. **Implemented
Phase 5** — the Phase 0 draft below is replaced by this section (the
draft's `userId`, `purpose` enum, `inputTokens/outputTokens`,
`currency`, `latencyMs`, `success` flag and `metadata` were never
implemented; the 90-day retention roll-up job is not built in Phase 5).

| Field | Type | Required / Default | Notes |
|---|---|---|---|
| `workspaceId` | ObjectId → `Workspace` | required | |
| `provider` | String, enum `['deterministic','mock_llm']` | required | Phase 5 providers only — no real LLM yet |
| `model` | String | required | `deterministic-v1` / `mock-llm-v1` |
| `feature` | String, enum `['suggest_message','order_risk','summary','explain_performance']` | required | Which AI feature made the call |
| `tokensIn` / `tokensOut` | Number (integer) | default `0` | Deterministic estimate (~4 chars/token, min 1); mock rate applies to these |
| `costMinor` | Number (integer) | default `0` | Cost in integer centimes (mock rate: 20 in / 60 out per 1,000 tokens, rounded up per side; deterministic = 0). Never stored as a float |
| `status` | String, enum `['completed','failed','limited']` | default `'completed'` | `limited` = blocked by a cap before the provider was called (also recorded) |
| `error` | String | default `null` | Error message for `failed`/`limited` rows |
| `createdAt` | Date | required | `timestamps` with `updatedAt: false` |

**Indexes:** `{ workspaceId: 1, createdAt: -1 }` (monthly usage query);
`{ workspaceId: 1, feature: 1, createdAt: -1 }`;
`{ workspaceId: 1, provider: 1, createdAt: -1 }`.

**Decisions / risks:** usage is checked **before** the call
(`Σ costMinor` this month + estimated cost ≤ `monthlyLimitMinor`, and
calls ≤ `monthlyCallLimit`, else `429 AI_LIMIT_EXCEEDED`). A row is
written even on a blocked call (status `limited`, `costMinor: 0`).
Prompts are never stored (data minimisation). The month is the
calendar month (UTC).

**AI settings** live on `Workspace.settings.ai` (bounded subdocument):
`provider` (enum `['deterministic','mock_llm']`, default
`'deterministic'`), `enabled` (Boolean, default `true`),
`monthlyLimitMinor` (Number, default `null` = no cap),
`monthlyCallLimit` (Number, default `null` = no cap).

---

## 23. AuditLogs

Append-only record of sensitive operations. Written by services, read by
Owner/Admin only. **No update or delete API exists.**

| Field | Type | Required / Default | Notes |
|---|---|---|---|
| `workspaceId` | ObjectId → `Workspace` | required | (`null` only for platform-level actions such as a user registering — those rows are platform-scoped and readable only by platform admins) |
| `actorId` | ObjectId → `User` | default `null` | `null` = system / webhook |
| `actorName` / `actorEmail` | String | default `''` | Denormalised (the user may later be deleted) |
| `action` | String, enum (see below) | required | Stable machine strings, e.g. `order.status_changed`, `order.marked_delivered_manual`, `finance.payout_reconciled`, `team.role_changed`, `integration.connected`, `settings.changed`, `auth.login`, `data.exported` |
| `entityType` | String | required | e.g. `Order`, `WorkspaceMember`, `Integration` |
| `entityId` | ObjectId / String | required | |
| `before` / `after` | Mixed (bounded, ≤ 4 KB each) | default `{}` | Changed fields only. **Never** passwords, tokens, ciphertext, or full customer addresses unless the action is about the address itself |
| `ip` / `userAgent` | String | default `''` | From the request |
| `createdAt` | Date | required | `timestamps` with `updatedAt: false` |

**Indexes:** `{ workspaceId: 1, createdAt: -1 }` (the audit view);
`{ workspaceId: 1, entityType: 1, entityId: 1, createdAt: -1 }` (history of one record);
`{ workspaceId: 1, action: 1, createdAt: -1 }`;
`{ workspaceId: 1, actorId: 1, createdAt: -1 }`.

**Decisions / risks:** audit rows are **not** a replacement for `OrderEvents`
(§10) — events are the order's story, audit logs are the *who-did-what*
record across the workspace. Retention: 2 years minimum (Moroccan commercial
record-keeping practice; exact retention is a Phase 6 legal check, not an MVP
decision). The collection is write-heavy and read-rarely — no text index, no
aggregation pipeline depends on it.

---

## 24. PilotFeedback (Phase 6 §6.7)

Pilot-merchant feedback, stored per workspace. Rows exist only when a
pilot merchant (or a team member on their behalf) actually submits the
in-app form on the Billing page — nothing is seeded or invented.

| Field | Type | Required / Default | Notes |
|---|---|---|---|
| `workspaceId` | ObjectId → `Workspace` | required | |
| `submittedBy` | ObjectId → `User` | optional | |
| `submittedByName` | String | optional | Denormalised for the triage list |
| `category` | String, enum `['bug','feature','usability','pricing','other']` | required, default `'other'` | |
| `rating` | Number, 1–5 | optional, default `null` | Null = no rating given |
| `message` | String, maxlength 5000 | required | The feedback text |
| `page` | String | optional | Which page the feedback is about (e.g. `/finance`) |
| `status` | String, enum `['new','reviewed','resolved']` | required, default `'new'` | Triaged by Owner/Admin |
| `reviewedBy` / `reviewedAt` | ObjectId → `User` / Date | default `null` | Set when triaged |

**Indexes:** `{ workspaceId: 1, createdAt: -1 }`;
`{ workspaceId: 1, status: 1, createdAt: -1 }`.

---

## 25. Cross-cutting index & data summary

### 25.1 Index checklist (verify in Atlas after Phase 1 migration)

| Collection | Must-have indexes (from the sections above) |
|---|---|
| Users | `{ email: 1 }` unique |
| Workspaces | `{ slug: 1 }` unique |
| WorkspaceMembers | `{ workspaceId: 1, userId: 1 }` unique |
| Stores | `{ workspaceId: 1, slug: 1 }` unique |
| Products | `{ workspaceId: 1, slug: 1 }` unique |
| ProductVariants | `{ workspaceId: 1, sku: 1 }` unique |
| Customers | `{ workspaceId: 1, phone: 1 }` unique |
| Orders | `{ workspaceId: 1, orderNumber: 1 }` unique; `{ workspaceId: 1, externalOrderId: 1 }` unique sparse; `{ workspaceId: 1, duplicateKey: 1 }`; `{ workspaceId: 1, createdAt: -1 }`; `{ workspaceId: 1, status: 1, createdAt: -1 }`; `{ workspaceId: 1, paymentStatus: 1, createdAt: -1 }` |
| OrderItems | `{ workspaceId: 1, orderId: 1 }` |
| OrderEvents | `{ workspaceId: 1, orderId: 1, createdAt: 1 }` |
| Shipments | `{ workspaceId: 1, shipmentNumber: 1 }` unique; `{ workspaceId: 1, trackingNumber: 1 }` sparse |
| Carriers | `{ workspaceId: 1, code: 1 }` unique |
| Returns | `{ workspaceId: 1, returnNumber: 1 }` unique |
| Conversations | `{ workspaceId: 1, customerId: 1, createdAt: -1 }` |
| Messages | `{ workspaceId: 1, conversationId: 1, createdAt: 1 }`; `{ workspaceId: 1, providerMessageId: 1 }` unique sparse |
| AutomationRules | `{ workspaceId: 1, trigger: 1, enabled: 1 }` |
| AutomationRuns | `{ workspaceId: 1, ruleId: 1, createdAt: -1 }` |
| Expenses | `{ workspaceId: 1, date: -1 }` |
| CarrierPayouts | `{ workspaceId: 1, payoutNumber: 1 }` unique |
| Subscriptions | `{ workspaceId: 1, createdAt: -1 }` |
| Integrations | `{ workspaceId: 1, provider: 1 }` unique |
| AIUsage | `{ workspaceId: 1, createdAt: -1 }` |
| AuditLogs | `{ workspaceId: 1, createdAt: -1 }` |
| PilotFeedback | `{ workspaceId: 1, createdAt: -1 }`; `{ workspaceId: 1, status: 1, createdAt: -1 }` |
| *Supporting:* StockMovements, LedgerEntries, ImportJobs | See §6.1, §18.1, §8.4 |

### 25.2 What is deliberately NOT in the schema (yet)

| Deferred | Why it waits | When it arrives |
|---|---|---|
| `Warehouses` collection | One logical warehouse in MVP; movements are already warehouse-ready (§6.1) | Phase 5, on merchant demand |
| `Categories` collection | Free-text `category` is enough for MVP catalogues | Phase 5, if filtering by category is requested |
| `Tasks` collection (follow-up tasks) | Automation `create_task` action can write to `AuditLogs`/notes in MVP; a real task list is a feature, not a schema afterthought | Phase 5 |
| `Notifications` collection | KDP has one; COD uses Socket.IO + `Messages` in MVP. A persistent notification inbox is Phase 5 | Phase 5 |
| Atlas Search indexes | MongoDB text indexes cover MVP search | Phase 5, if search quality demands it |
| Multi-currency `ExchangeRates` | KDP has this model; COD is MAD-only in MVP. The `currency` field on every money value is the preparation | When the second currency ships |

---

## 26. Schema decisions & risks (the register)

| # | Decision | Risk if wrong | Mitigation |
|---|---|---|---|
| D1 | Money as integer minor units (§0.2) | A float/Decimal128 leak corrupts the ledger | Zod + Mongoose integer validation at every boundary; `money.js` is the only conversion point; unit tests on every money path |
| D2 | `Orders` carry frozen money snapshots + separate `LedgerEntries` | Snapshots and ledger drift apart | Ledger entries are written by the same service call that changes money state, in the same transaction where possible; nightly reconciliation job reports drift |
| D3 | Three separate statuses on Orders (§8.2) | Developers conflate them and mark money collected on delivery | The rule is in this doc, in code comments, and in a dedicated test ("delivered ≠ settled") |
| D4 | `OrderItems` / `OrderEvents` / `Messages` as separate collections | Extra joins / slower single-order fetch | Indexed `orderId` lookups; order detail fetches items + events in parallel. The alternative (unbounded embedding) fails at COD volume |
| D5 | Customer metrics denormalised (§7) | Cache drifts from order history | Recompute on every transition + nightly reconciliation job; `metricsUpdatedAt` makes staleness visible |
| D6 | `duplicateKey` hash includes the calendar day | A genuine repeat order next day is not flagged; a duplicate within the same day with a different total is not flagged | The hash is one signal, not the verdict: `externalOrderId` uniqueness + operator warning + import error report are the other three layers |
| D7 | Encrypted credentials in `Integrations` (AES-256-GCM, env key) | Key rotation is painful; a leaked env key exposes all credentials | Key ID stored alongside the ciphertext (`keyId` field on the row — add at implementation); rotation is a documented Phase 6 procedure, not an afterthought |
| D8 | Soft delete everywhere history matters | Queries forget the `deletedAt` filter | The Mongoose plugin (§0.1) excludes soft-deleted rows by default; tests assert a deleted order is invisible |
| D9 | No MongoDB multi-document transactions in MVP unless needed | Partial writes (order created, stock not reserved) | Order creation uses a transaction (Atlas replica set required — Cluster0 already is one). Single-document atomicity is the fallback, documented per service |
| D10 | `Subscriptions.limits` as data, not code | A plan change ships without a code deploy — or a wrong limit ships silently | Limit changes are audited; the billing webhook handler validates the plan against a server-side allow-list |

---

## 27. Migration & seeding plan (Phase 1)

1. **Migration script** (`apps/server/scripts/migrate.js`, idempotent, runnable
   repeatedly): creates all collections and indexes from §25.1, with explicit
   index names; fails loudly on a duplicate-key conflict so a bad index is
   caught before deploy, not after.
2. **Seed (development only):** one workspace (`BaloBali` demo), one store,
   one product (Ruffle Abaya, 24900 minor = 249.00 MAD, 4 colours × 4 sizes =
   16 variants, 160 units — the real BaloBali catalogue from
   `~/workspace/balobali-apk/abaya-app/database/`), a handful of orders across
   every lifecycle state, one carrier, one payout (partially reconciled, so the
   outstanding balance is non-zero and visible). Seed data is **clearly marked**
   and never ships to production.
3. **BaloBali import path (Phase 2):** the existing BaloBali SQLite/MongoDB
   data (1 product, 16 variants, orders) maps to this schema as: product →
   `Products` + `ProductVariants`; order → `Orders` + `OrderItems` +
   `OrderEvents[{ type: 'imported' }]`; `total` (float, MAD) → `totalMinor =
   round(total × 100)`. The float→integer conversion is done once, in the
   importer, and logged per row — never silently.

---

## Appendix A — Entity checklist (master prompt §6)

All 23 required entities are defined: Users (§1), Workspaces (§2),
WorkspaceMembers (§3), Stores (§4), Products (§5), ProductVariants (§6),
Customers (§7), Orders (§8), OrderItems (§9), OrderEvents (§10), Shipments (§11),
Carriers (§12), Returns (§13), Conversations (§14), Messages (§15),
AutomationRules (§16), AutomationRuns (§17), Expenses (§18), CarrierPayouts (§19),
Subscriptions (§20), Integrations (§21), AIUsage (§22), AuditLogs (§23).
Supporting collections required by other master-prompt sections: StockMovements
(§6.1), LedgerEntries (§18.1), ImportJobs (§8.4).

## Appendix B — Document control

- Companion document: `SYSTEM_ARCHITECTURE.md`.
- Change log: any change to §0.2 (money), §8.1 (lifecycle), §8.2 (three statuses),
  or §18.1 (ledger sign convention) after Phase 0 approval requires a dated
  amendment note here — these are the decisions that are expensive to reverse.
- Next step: `API_DOCUMENTATION.md` (contracts for every route in
  `SYSTEM_ARCHITECTURE.md` §8.3) and `DEVELOPMENT_ROADMAP.md` (Phase 1 checklist).

---

## Appendix C — Phase 1 implementation notes (2026-12-09)

What Phase 1 actually built, where it differs from the Phase 0 draft above.

- **New collection: `WorkspaceInvitation`** (§3.1). SHA-256-hashed token,
  7-day expiry, statuses `pending`/`accepted`/`expired`/`revoked`. The raw
  token is returned to the inviter at creation because no email provider is
  configured in Phase 1.
- **Users `status` is `active` on registration.** The schema default
  `pending_verification` is reserved for a future email-verification flow;
  Phase 1 has none, so `register` sets `active` explicitly (§1).
- **Stores `type` is the channel enum** (`website`/`youcan`/`shopify`/
  `instagram`/`whatsapp`/`manual`/`other`, default `website`). The API
  docs' draft `source` field (`web`, `phone`, …) does not exist — clients
  send `type`. Store `currency` is `MAD` only in Phase 1; the first store
  in a workspace becomes the default.
- **Members list is paginated.** `listMembers` honours `page`/`limit` and
  returns `meta.total`, like the stores and audit-log lists.
- **AuditLogs are read by Owner/Admin only** (§23 already states this;
  the API docs' draft "Manager+" was corrected to match).
- **Test infra.** Server tests run against `mongodb-memory-server` with
  one database per Vitest worker under `apps/server/.test-dbs/` (created
  and removed per run). The system temp dir is a 512 MB tmpfs on this VM,
  so test data lives under the repo instead (150 GB disk). No test touches
  Atlas, a shared database, or another test's data; every test file gets a
  fresh database.
- **Collections actually exercised in Phase 1:** Users, Workspaces,
  WorkspaceMembers, WorkspaceInvitations, Stores, AuditLogs. The remaining
  collections (§§5–22) are schema-only until their phases land.

---

## Appendix D — Phase 2 implementation notes (2026-12-10)

What Phase 2 actually built, where it differs from the draft above. The
schema stays normative; these are recorded deviations, not silent edits.

- **Collections actually exercised in Phase 2:** Products,
  ProductVariants, StockMovements, Customers, Orders (incl. OrderEvents),
  ImportJobs — plus the Phase 1 collections. Shipments, Carriers, Returns,
  Expenses, LedgerEntries, CarrierPayouts stay schema-only until later
  phases.
- **ImportJob errors are capped at 50 rows, not 500** (§8.4). The cap is
  `ERROR_CAP = 50` in `importService.js`; the per-row report lives on the
  ImportJob document (`errors: [{ rowNumber, field, message, raw }]`) —
  there is no downloadable full-report CSV in S3 in Phase 2.
- **Imports run synchronously in-process** (§8.4). `POST /orders/import`
  returns `202` with the job, but the file is already processed by then;
  the job status on return is `completed` or `failed`, not `queued`. A
  background worker is a later-phase change.
- **Import duplicate rows count twice** (§8.3/§8.4). A duplicate row
  increments both `duplicateCount` and `errorCount` and is listed in
  `errors`, so the adding-up invariant is
  `createdCount + errorCount = totalRows`, with `duplicateCount` a subset
  of `errorCount` — not `created + duplicate + error = total`.
- **`allowDuplicate` does not override an `externalOrderId` clash** (§8.3).
  The flag is accepted by validation, but in Phase 2 a duplicate
  `externalOrderId` is always rejected with `409 DUPLICATE_ORDER`; only
  the similar-order (duplicate-key) hit warns and still creates.
- **No max-3 confirmation-attempt enforcement** (§8.1). `no_answer`
  increments `confirmationAttempts` on every transition, but there is no
  `settings.maxConfirmationAttempts` enforcement in Phase 2.
- **No nightly metrics reconciliation job** (§7). Customer `metrics` are
  recomputed after order create/transition (`recomputeMetrics`); the
  nightly job that reports cached-vs-live mismatches does not exist yet.
- **Bulk/export audit rows are keyed to the workspace** (§23). A bulk
  action or a CSV export covers many orders, so there is no single
  `entityId`; the `order.bulk` / `order.exported` rows use the workspace
  id as `entityId` (the field is required — an empty string fails
  validation and the row is lost; fixed in QA, 2026-12-10).
- **ImportJob carries alias counters.** Alongside `createdCount` /
  `duplicateCount` / `errorCount` the public shape also returns
  `importedRows` (= `createdCount`), `duplicateRows` (= `duplicateCount`),
  `errorRows` (= `errorCount`) and `skippedRows` (= `duplicateCount`),
  plus `storeId` and `defaultSource`, which §8.4 does not list.

## Appendix E — Phase 3 implementation notes (2026-12-10)

What Phase 3 actually built, where it differs from the draft above and
from the API docs as written before this phase. The schema stays
normative; these are recorded deviations, not silent edits.

- **Collections actually exercised in Phase 3:** Expenses,
  LedgerEntries, CarrierPayouts — plus the Phase 1/2 collections.
  Shipments, Carriers and Returns stay schema-only until Phases 4/5.
- **Profit basis is DELIVERED, not realised/settled** (§18.1, API docs
  §10.6). `grossProfit = delivered revenue − product − packaging −
  outbound shipping − return shipping` (fees are NOT in gross);
  `netProfit = grossProfit − allocated ads − fees − other expenses`.
  Settled revenue is reported separately (`revenue.settled`,
  `breakdown.settledNetProfit`); the Dashboard's `realisedProfit` is
  the settled-basis net profit and `expectedProfit` is the
  delivered-but-unsettled profit.
- **Returned-order cost rule — the TESTING_STRATEGY fixture wins**
  (§18.1). A returned order contributes 0 revenue and its product,
  packaging, outbound shipping and return shipping costs are counted
  exactly once as sunk costs (fixture: product cost 27,000 includes
  returned #1003; net profit 6,300). This overrides the API docs §10.6
  note that returned orders appear only in `returnShippingCost`, and
  the Phase 0 §13 draft that product cost counts only for
  `damaged`/`lost`/`unrecoverable` dispositions — Phase 5 implemented
  no dispositions at all (see §13 and Appendix G).
- **Ad-allocation remainder goes to the LARGEST order** (§18.1). Ties:
  earliest `createdAt`, then smallest `_id`. This differs from
  SYSTEM_ARCHITECTURE §7.2 (remainder to the earliest order). The
  workspace default is `per_delivered_order`; `per_delivered` is
  accepted as an alias. The default and the half-up per-line rounding
  policy are documented defaults still awaiting Waha's explicit
  confirmation.
- **Per-order cost fallbacks.** A delivered/returned order with no
  cost snapshot (> 0) falls back to the workspace finance defaults
  (packaging 500, outbound shipping 2500, return shipping 2500);
  cancelled/in-flight orders use snapshots only.
- **No Carrier model; `carrierName` is the carrier identifier** (§19).
  `CarrierPayout.carrierId` is an optional free-form string, not an
  ObjectId → `Carrier`; `payoutReference` replaces `payoutNumber`;
  `periodStart`/`periodEnd` are optional; `status` ∈
  `['pending','received','disputed']` (a PATCH to `confirmed` is stored
  as `received`). `GET /carriers` returns the distinct carriers seen
  in payouts/orders — a carrier known only by name has
  `carrierId: null` and `id: "name:<carrierName>"`.
- **Payouts are Owner/Admin only** (§19, API docs §10.3). The §6.3
  matrix says Manager+ may reconcile payouts; the Phase 3 brief
  restricts payout create/import/dispute to Owner/Admin because
  settling money is the highest-risk finance action. Finance reads are
  `FINANCE_READ` (Owner/Admin/Manager/Viewer; Operator gets 403).
- **No `settlementStatus` field.** Settlement is derived from
  `paymentStatus` (`settled` only after a matched payout,
  `collected` while delivered COD waits). Reconciliation summaries use
  `*Minor` keys (`expectedCodMinor`, `deliveredCodMinor`,
  `settledMinor`, `outstandingMinor`, `overdueMinor`, 7-day overdue
  threshold). By-carrier profit rows carry `returnRate`, not
  `deliveryRate`.
- **Phase 3 return recording mutates the order's money snapshots**
  (§13). `POST /finance/returns/:orderId` sets the order `returned`
  and zeroes `deliveredCodMinor`/`settledMinor` (with reversal ledger
  entries preserving history), and does NOT restore stock — stock
  restoration belongs to the Phase 5 Returns module (at `receive`),
  which supersedes this endpoint. The bare order transition to
  `returned` stays rejected.
- **Expense `category`/`type` dual spelling** (§18). The API accepts
  either spelling for the expense type enum; the public expense shape
  carries both `amount` and `amountMinor`. `category` values include
  `return_shipping`, `software` and `tools`.
- **Dashboard/analytics are new in Phase 3 QA** (API docs §11).
  `GET /dashboard/overview`, `GET /analytics/orders|revenue|
  delivery-performance|customers` and `GET /carriers` did not exist
  when the frontend was built; they were added by the QA integrator
  with the shapes the frontend already consumed (Dashboard `kpis`
  field names kept as-is). Analytics series bucket orders by
  `createdAt`; revenue-series `netProfit` sums per-order net profit
  and excludes workspace-level fee/other expenses not attributable to
  one order (the aggregate profit report is authoritative).
- **Parallel order creation hit a transient 409 — diagnosed and fixed
  in Phase 3 QA** (see the Phase 3 QA report). The duplicate-key error
  handler logs `keyPattern` / `keyValue` server-side
  (`middleware/errorHandler.js`); the captured line was
  `Duplicate key error { path: '/api/v1/orders', keyPattern:
  { workspaceId: 1, phone: 1 }, keyValue: { …, phone:
  '+212612345678' } }` — the `customers_workspace_phone_unique`
  index. Cause: `upsertByPhone` did find-then-create, so simultaneous
  creates for the same phone raced (probe: 1 × 201, 11 × 409).
  `nextOrderNumber` itself is atomic (`$inc`) and was not the cause.
  Fix: a single atomic `findOneAndUpdate` upsert in
  `customersService.js`, with a regression test
  (`tests/order-creation-race.test.js`: 12 parallel same-phone creates
  all succeed, 1 customer). The handler now also names the LAST key of
  a compound `keyPattern` (`phone`, not `workspaceId`) in the 409
  message, which previously misled every reader.

---

## Appendix F — Phase 4 implementation notes (2026-12-10)

What Phase 4 actually built, where it differs from the draft above.

- **Collections actually exercised in Phase 4:** Integrations, Carriers,
  Shipments, Conversations, Messages, WhatsAppTemplates, WebhookEvents,
  JobRecords — plus the Phase 1–3 collections.
- **Integration status enum differs from §21.** The draft says
  `['connected','disconnected','error','pending']`; the Phase 4 brief
  fixes `['not_connected','pending_verification','connected','error']`
  and that is what is implemented. `connected` requires a passed health
  check. `credentialsCiphertext` is `select: false`; the key env var is
  `INTEGRATION_ENCRYPTION_KEY` (preferred) or `SECRETS_ENCRYPTION_KEY`
  (the §21 name, kept as an alias). `adapter` is a new field (`mock` by
  default, `meta_cloud` for the real WhatsApp adapter).
- **Customer WhatsApp consent already existed (§7).** `whatsappConsent` /
  `consentedAt` / `consentSource` needed no schema change; Phase 4 only
  enforces the gate (no send without `granted`, checked at enqueue and
  at delivery).
- **Messages carry `customerId` and `orderId` denormalised** (not in the
  §15 draft) so a failed send never loses its order context; `type` and
  `status` follow the draft enums.
- **WebhookEvent is a new supporting collection** (not in the master
  entity list): `{ provider, eventId, workspaceKey, workspaceId,
  entityType, entityId, status, payload }`, unique on
  `{ provider, workspaceKey, eventId }`. `workspaceKey` is the workspace
  id as a string or `'global'` for events resolved before a workspace is
  known — a plain `null` workspaceId cannot be part of a unique index.
- **JobRecord is a new supporting collection:** `{ workspaceId, name,
  payload, status: pending|running|completed|failed|dead, attempts,
  maxAttempts, backoffMs, nextRunAt, lastError, result, idempotencyKey,
  driver, startedAt, completedAt, deadAt }`, unique sparse on
  `{ workspaceId, idempotencyKey }`.
- **QA 2026-12-10 — sparse unique indexes replaced by partial
  indexes.** A sparse unique index treats an explicit `null` as a value,
  so a second row with a null key failed with `11000` (the Order
  `externalOrderId` case flaked the Phase 3 reconciliation test).
  All six null-defaulted unique sparse indexes are now partial
  (`{ field: { $type: 'string' } }`, names ending `_partial`):
  `orders_workspace_external_unique_partial`,
  `expenses_workspace_idem_unique_partial`,
  `ledger_workspace_idem_unique_partial`,
  `messages_workspace_provider_msg_partial`,
  `jobs_workspace_idem_partial`,
  `conversations_workspace_channel_thread_partial`. Drop the old
  `*_sparse` indexes in any database that already has them. The
  JobRecord note above still says "unique sparse" — read it as the
  partial index now.
- **QA 2026-12-10 — new audit action** `integration.sync_started`
  (written when a provider sync job is enqueued).
- **Carrier `credentialsRef` holds an Integration _id** (string) when the
  carrier's credentials live in an Integration row, per §12; the mock
  carrier needs none.
- **Shipment `orderNumber` / `carrierName` are NOT stored fields** — the
  public serializer joins them from Order/Carrier at read time.

---

## Appendix G — Phase 5 notes and deviations (2026-12-10)

Implemented Phase 5 modules and where they differ from the Phase 0
draft (the sections above are already reconciled; this appendix is the
change log).

- **New models:** `AutomationRule` (§16, with `templateKey`),
  `AutomationRun` (§17, with `idempotencyKey`/`depth`/`result`),
  `AutomationTask` (§17.1), `Return` (§13), `AIUsage` (§22).
  `Workspace.settings.ai` added (§2).
- **Automation (§16–§17.1):** triggers/actions are the implemented
  sets only (no `order_confirmed`/`order_shipped`,
  no `assign_member`/`change_status` actions); actions are flat
  objects; rules default `enabled: false`; loop guard depth 3;
  idempotency `ruleId:orderId:eventId`; 3 attempts then `dead`.
- **Returns (§13):** no `resolve`/disposition; restock at `receive`;
  finance applied exactly once via `recordReturn` +
  `financeApplied`; Phase 3 `POST /finance/returns/:orderId`
  superseded but kept working, sharing the same finance path.
- **AI Gateway (§22):** providers `deterministic`/`mock_llm` only;
  cost integer centimes; limits enforced before the call; `limited`
  rows recorded; prompts never stored; no retention roll-up job yet.
- **Analytics (§11 in API doc):** cohorts/cities/products/carriers
  are pure aggregations (no new model); NL analytics is a parser, not
  an LLM (no new model).
- **QA root-cause fix — index build + test harness (2026-12-10):**
  Mongoose builds each model's indexes exactly once via `Model.init()`
  after connect. The test helper `clearDb()` used `dropDatabase()`,
  which destroys the collection **and its indexes** while `$init`
  stays cached/resolved, so no test after the first `clearDb` ran with
  any unique index — the duplicate-Expense `11000` QA test
  (`qa-phase4-reconciliation.test.js:151`) failed (242/243 baseline,
  12/13 standalone). Fix: `clearDb()` now deletes documents
  (`deleteMany`) instead of dropping the database, and `startTestDb()`
  awaits every model's `$init`. A second latent bug surfaced: `User`
  (`email`) and `Workspace` (`slug`) declared `unique: true` on the
  field **and** a named unique index on the same keys, so the
  automatic index build rejected with "Index already exists with a
  different name: `email_1`" (previously swallowed by Mongoose's
  `.catch(() => {})`), silently dropping that model's remaining
  indexes; the redundant field-level flags were removed, keeping the
  named indexes. The same await was added to production boot
  (`src/config/db.js`, warn-and-continue on failure) so early
  requests cannot land before unique indexes exist. The test itself
  was not changed. Full suite after the fix: **243/243 (25 files)**.
- **Carried deviations (unchanged in Phase 5):** OrderItems-embedded
  deviation from Phase 3 (order line items are embedded subdocuments,
  not a separate `OrderItem` collection); no `Carrier` model yet
  (`carrierName` string); no live Redis in the suite (BullMQ uses the
  in-process fallback); webhooks are accepted unverified when no
  secret is configured (dev-only fallback — production must set
  secrets); `format:check` fails on 14 pre-existing Phase 2–3 files.

---

## Appendix H — Phase 6 notes (2026-12-10)

Tasks 6.5–6.8 (docs, billing, pilot, launch readiness). Security,
performance, Playwright E2E and PDPA work are other workers' scope.

- **§20 Subscriptions — implemented.** `provider: 'manual'` only; plan
  definitions in `services/billingService.js` (provisional, prices
  unset). Enforcement in `ordersService.createOrder`,
  `workspaceService.inviteMember`, `ai/gateway.complete`. The
  `SUBSCRIPTION_LIMIT_EXCEEDED` code in the old §20 text was corrected
  to `SUBSCRIPTION_LIMIT` (403, API docs §3). New audit action
  `billing.plan_changed` added to the AuditLog enum.
- **§24 PilotFeedback — new collection** (model
  `apps/server/src/models/PilotFeedback.js`, routes
  `/api/v1/pilot-feedback`). Old §24–§26 renumbered to §25–§27.
- **Sections renumbered:** old §24 (cross-cutting) → §25, old §25
  (decisions register) → §26, old §26 (migration) → §27. The only
  in-doc cross-reference (§27's "from §24.1") was updated to §25.1.
