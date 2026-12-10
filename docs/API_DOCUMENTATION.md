# COD Commerce OS — API Documentation

| Field | Value |
|---|---|
| Status | Phase 0 — API contract (not yet implemented) |
| Version | 0.1.0 — API `v1` |
| Date | 2026-12-09 |
| Base URL | `/api/v1` (production host to be set in `docs/DEPLOYMENT.md`, Phase 1) |
| Repo | `darifi23/COD-Commerce-OS` (public, created 2026-12-09; Phase 0 work in `~/workspace/cod-commerce-os/`, not yet pushed) |
| Companion doc | `docs/PRODUCT_REQUIREMENTS.md` — the product contract this API implements |

> **Contract status.** This document defines the API that Phase 1–5 will
> implement. An endpoint listed here is a *commitment to build it*, not a
> claim that it exists. Endpoints marked **adapter-defined** depend on a
> third-party provider and are specified only up to the adapter boundary
> until real credentials exist (§11). No provider credentials, sandbox
> responses, or live integration behaviour is invented in this document.

---

## 1. Conventions

### 1.1 Base and versioning

- All routes live under `/api/v1/`. A breaking change ships as `/api/v2/`;
  `v1` is supported until a documented deprecation notice.
- JSON only, except multipart CSV/file upload endpoints (marked below).
- All timestamps are ISO 8601 UTC (`2026-12-09T10:30:00.000Z`).
- All money is **integer minor units (centimes)** — `24900` means 249,00 MAD
  (see `PRODUCT_REQUIREMENTS.md` §4.1). Every money field is accompanied by
  `currency: "MAD"` (default) on its parent object. Clients must never send
  floats for money; a float money value is a `422 VALIDATION_ERROR`.
- All dates in filters are `YYYY-MM-DD` and interpreted in the workspace
  timezone (Africa/Casablanca by default), inclusive start / exclusive
  day-after-end.

### 1.2 Workspace scoping — how every request is scoped

Every tenant-owned resource belongs to a workspace. The client sends the
workspace **only** in the `x-workspace-id` header
(`X-Workspace-Id: <workspaceId>`). Query-string and body `workspaceId`
values are ignored — a client-supplied id in the body can never override
the verified header value.

The server **verifies** the authenticated user is an active member of that
workspace before any data access. A `workspaceId` the user is not a member
of returns `403 FORBIDDEN` — never data, never a `404` that leaks existence
of another workspace's record. A tenant-scoped request without the header
returns `400` (`WORKSPACE_REQUIRED`). There is **no silent default
workspace**: a user with exactly one workspace must still send the header.

### 1.3 Authentication

- **Mechanism:** JWT in an HTTP-only, `Secure`, `SameSite=Lax` cookie
  named `cco_token`. The token is never readable by frontend JavaScript
  and never appears in a URL.
- **Bearer fallback:** `Authorization: Bearer <token>` is accepted for
  non-browser clients (scripts, mobile) only. Browser clients must use
  the cookie.
- **Refresh / revocation:** the JWT is short-lived (15 min). A rotating
  refresh token lives in a second HTTP-only cookie (`cco_refresh`,
  7 days, single-use rotation). Logout, password change, and "revoke all
  sessions" invalidate refresh tokens server-side (stored as SHA-256
  hashes with expiry). A revoked token returns `401`.
- **CSRF:** cookie-authenticated state-changing requests are checked
  against the `Origin`/`Referer` header, which must match `CLIENT_URL`
  (see `SECURITY.md`). There is **no double-submit CSRF token** in Phase 1
  — no `cco_csrf` cookie is set and no `X-CSRF-Token` header is required.
  Requests with no `Origin`/`Referer` (curl, mobile, server-to-server)
  are allowed; a *mismatched* origin returns `403 CSRF_ERROR`.
  Bearer-authenticated calls are exempt (no ambient credentials).
- **Public routes (no auth):** `POST /auth/register`, `POST /auth/login`,
  `POST /auth/forgot-password`, `POST /auth/reset-password`,
  `POST /webhooks/*` (signature-verified instead — §12), `GET /health`.
  Everything else requires auth.

### 1.4 Standard envelopes

Success (HTTP 2xx):

```json
{
  "success": true,
  "data": {},
  "meta": {},
  "error": null
}
```

Error (HTTP 4xx/5xx):

```json
{
  "success": false,
  "data": null,
  "meta": {},
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Invalid request",
    "details": [
      { "field": "customer.phone", "message": "Invalid Moroccan phone number" }
    ]
  }
}
```

Rules:

- `meta` is present on list responses (`page`, `limit`, `total`,
  `totalPages`) and may carry extra info (e.g. `hasData`, `basis`) elsewhere.
- Error `message` is human-readable and safe to display; `details` is an
  array (possibly empty). Production errors never include stack traces,
  internal paths, or secrets.
- `code` is a stable machine-readable string (§3).

### 1.5 Pagination, filtering, sorting

List endpoints accept:

| Param | Default | Rule |
|---|---|---|
| `page` | `1` | Integer ≥ 1 |
| `limit` | `20` | Integer 1–100; above 100 is clamped to 100, not an error |
| `sort` | `-createdAt` | Field name, `-` prefix = descending. Only allow-listed fields per endpoint; anything else → `400` |
| `search` / `q` | — | Free-text search on the fields documented per endpoint |
| `startDate`, `endDate` | — | `YYYY-MM-DD`, workspace timezone (§1.1) |
| Filters | — | Per-endpoint query params, listed in each table |

List response shape:

```json
{
  "success": true,
  "data": [ { "...": "one resource" } ],
  "meta": { "page": 1, "limit": 20, "total": 137, "totalPages": 7 },
  "error": null
}
```

### 1.6 Idempotency

- **Client idempotency:** `POST` endpoints that create resources accept
  an optional `Idempotency-Key` header. Replaying the same key within
  24 h returns the original response (same status + body) without
  creating a second resource. Keys are scoped per workspace + user.
- **Webhook idempotency:** §12. Provider event IDs are stored and
  checked before processing; a duplicate delivery returns `200`
  with `{ "success": true, "data": { "duplicate": true } }` and creates
  nothing.
- **Import idempotency:** `externalOrderId` (per workspace + store) is
  the order-import idempotency key (§8, `PRODUCT_REQUIREMENTS.md` §6.7).

### 1.7 Rate limiting

| Scope | Limit | Response |
|---|---|---|
| Auth (`/auth/login`, `/auth/register`, `/auth/forgot-password`) | 5 failed attempts / email+IP / 15 min; 20 requests / IP / 15 min overall | `429 RATE_LIMITED`, `Retry-After` header |
| Authenticated API (per user + workspace) | 300 requests / min | `429 RATE_LIMITED` |
| Webhooks (per provider) | 600 requests / min | `429 RATE_LIMITED` |
| CSV import / export | 5 concurrent jobs / workspace | `429` with `code: "IMPORT_LIMIT_REACHED"` |

A `429` body uses the standard error envelope with
`code: "RATE_LIMITED"` and a `Retry-After` header (seconds).

---

## 2. Auth endpoints

Base: `/api/v1/auth`. No workspace header required for register/login/
forgot-password (the workspace is created / resolved by the call).

| Method | Path | Auth / Role | Request body / query | Response `data` | Notes |
|---|---|---|---|---|---|
| POST | `/auth/register` | Public | `{ name, email, password, workspaceName, currency?, timezone?, locale? }` | `{ user, workspace, membership }`, sets `cco_token` + `cco_refresh` cookies | Creates user + workspace + Owner membership in a single call (sequential creates, not a DB transaction). `password` min 8 chars, 1 letter + 1 digit. `workspaceName` required. `currency` defaults `MAD`, `timezone` defaults `Africa/Casablanca`, `locale` defaults `fr`. Phase 1 has no email verification: the user is created with `status: "active"` (see §15). |
| POST | `/auth/login` | Public | `{ email, password }` | `{ user, workspaces: [{ workspaceId, name, role }] }`, sets cookies | Generic error on failure — never reveals whether the email exists. Rate-limited (§1.7). |
| POST | `/auth/logout` | Auth | — | `{ "revoked": true }`, clears cookies | Revokes the refresh token server-side. |
| POST | `/auth/refresh` | Refresh cookie | — (cookie `cco_refresh`) | `{ "refreshed": true }`, rotates both cookies | Single-use rotation; reuse of an old refresh token revokes the whole session family. |
| GET | `/auth/me` | Auth | — | `{ user, workspaces, currentWorkspaceId }` | `user` never includes `passwordHash`. |
| POST | `/auth/forgot-password` | Public | `{ email }` | `{ "message": "If an account exists, a reset link was sent." }` | Always the same message. Token is crypto-random, stored as SHA-256 hash, 1 h expiry, single-use. In production the link only reaches the user via a configured email provider; without one the endpoint returns this same message but no email is sent and the limitation is documented, not faked (see PRD §5.2). |
| POST | `/auth/reset-password` | Public | `{ token, newPassword }` | `{ "reset": true }` | Verifies hash + expiry, sets password, clears token, revokes all sessions for the user. |
| POST | `/auth/change-password` | Auth | `{ currentPassword, newPassword }` | `{ "changed": true }` | Revokes all other sessions; current session is kept. |
| GET | `/auth/sessions` | Auth | — | `{ sessions: [{ id, device, ip, createdAt, lastUsedAt, current }] }` | Lists the user's active sessions. |
| DELETE | `/auth/sessions/:sessionId` | Auth | — | `{ "revoked": true }` | Revokes one session. |
| DELETE | `/auth/sessions` | Auth | — | `{ "revokedCount": n }` | Revokes all sessions except the current one. |

**Example — register:**

```json
// POST /api/v1/auth/register
{ "name": "Abdelwahab Darifi", "email": "owner@example.ma",
  "password": "••••••••", "workspaceName": "BaloBali",
  "currency": "MAD", "timezone": "Africa/Casablanca", "locale": "fr" }

// 201
{ "success": true,
  "data": {
    "user": { "id": "u_01…", "name": "Abdelwahab Darifi", "email": "owner@example.ma" },
    "workspace": { "id": "ws_01…", "name": "BaloBali", "defaultCurrency": "MAD", "timezone": "Africa/Casablanca" },
    "membership": { "role": "owner" } },
  "meta": {}, "error": null }
```

---

## 3. Error codes

| HTTP | `code` | Meaning / when returned |
|---|---|---|
| 400 | `VALIDATION_ERROR` | Body/query fails Zod validation; `details[]` names each field |
| 400 | `WORKSPACE_REQUIRED` | A workspace-scoped call supplied no workspace and none could be resolved |
| 401 | `UNAUTHENTICATED` | No / expired / revoked token; or webhook signature missing/invalid (§12) |
| 403 | `FORBIDDEN` | Authenticated but not a member of the workspace, or role lacks the permission |
| 403 | `CSRF_ERROR` | `Origin`/`Referer` mismatch on a cookie-authenticated mutation (§1.3) |
| 403 | `SUBSCRIPTION_LIMIT` | Workspace plan limit reached (orders, seats, messages, AI) — body names the limit and the plan |
| 404 | `NOT_FOUND` | Resource does not exist in the caller's workspace |
| 409 | `CONFLICT` | Duplicate unique value (e.g. `externalOrderId`, SKU, email); body names the field |
| 410 | `CONFLICT` | Invitation expired (accept-invite only); the invite is marked `expired` |
| 409 | `INVALID_TRANSITION` | Order status transition is not allowed (§6.3 of PRD); body includes `from`, `to`, `allowed[]` |
| 409 | `INSUFFICIENT_STOCK` | Order qty exceeds available stock when stock enforcement is on |
| 422 | `UNPROCESSABLE` | Semantically invalid but well-formed (e.g. client `codAmount` disagrees with server computation; cost missing on a variant being sold) |
| 429 | `RATE_LIMITED` | §1.7; includes `Retry-After` |
| 429 | `IMPORT_LIMIT_REACHED` | Too many concurrent import/export jobs for the workspace |
| 501 | `NOT_IMPLEMENTED` | A documented-but-not-yet-built capability (honest placeholder, never fake data) |
| 502 | `PROVIDER_ERROR` | A third-party provider failed; body includes `provider` and a safe provider message, never credentials |
| 500 | `INTERNAL_ERROR` | Unexpected server error; no stack trace in production |

---

## 4. Workspaces and members

Base: `/api/v1/workspaces`. All routes require auth; membership is verified
per workspace.

| Method | Path | Auth / Role | Request body / query | Response `data` | Notes |
|---|---|---|---|---|---|
| GET | `/workspaces` | Auth | — | `{ workspaces: [{ id, name, slug, status, defaultCurrency, locale, timezone, role, ... }] }` | Only workspaces the user belongs to. `POST /auth/login` and `GET /auth/me` return the slim shape `[{ workspaceId, name, role }]` instead. |
| POST | `/workspaces` | Auth | `{ name, currency?, timezone?, locale? }` | `{ workspace, membership: { role: "owner" } }` | Creates a second workspace for the same user. |
| GET | `/workspaces/:id` | Member | — | `{ workspace }` | Includes settings summary. A non-member gets `403 FORBIDDEN`, never `404`; the `:id` must also match the `x-workspace-id` header or the call is `403`. |
| PATCH | `/workspaces/:id` | Owner | `{ name?, locale?, timezone?, contactEmail?, contactPhone?, settings? }` | `{ workspace }` | **Owner only** in Phase 1 — the §6.3 matrix in `SYSTEM_ARCHITECTURE.md` (Manage workspace = Owner) takes precedence over earlier drafts of this table that said Owner/Admin. Money-affecting changes are written to AuditLogs. `currency` is not updatable in Phase 1 (set at creation). |
| DELETE | `/workspaces/:id` | Owner | `{ confirmation: "<workspace name>" }` | `{ "deleted": true }` | **Not implemented in Phase 1** — starts the data-deletion workflow (PRD §13.3): anonymises/exports first, deletes after the stated period; the call itself only schedules it and returns the scheduled date. |
| GET | `/workspaces/:id/members` | Manager+ | `?page&limit` | `{ members: [{ userId, name, email, role, joinedAt, invitedBy }] }`, `meta: { page, limit, total, totalPages, hasNext, hasPrev }` | Paginated; `meta.total` is the member count. |
| POST | `/workspaces/:id/members` | Owner, Admin | `{ email, role }` (`role` ∈ admin/manager/operator/viewer) | `{ invitation: { id, email, role, expiresAt, token } }` | Canonical invite endpoint; the alias `POST /workspaces/:id/members/invite` serves the same handler. Invitation is single-workspace, expires in 7 days. **Phase 1 has no email provider, so the raw `token` is returned to the inviter**, who shares the invite link (`/invite/:token`); in production it must be emailed instead. |
| POST | `/workspaces/:id/members/invite` | Owner, Admin | `{ email, role }` | `{ invitation: { id, email, role, expiresAt, token } }` | Alias for `POST /workspaces/:id/members` (same handler). |
| POST | `/workspaces/:id/members/accept` | Auth (invited email) | `{ token }` | `{ membership }` | Creates the membership; an expired invitation → `410` (code `CONFLICT`), an already-accepted one → `409`, an invite for another email → `403`. |
| POST | `/invites/:token/accept` | Auth (invited email) | — (token in path) | `{ membership }` | Same handler as the workspace-scoped accept; for emailed links. |
| PATCH | `/workspaces/:id/members/:userId` | Owner, Admin | `{ role }` | `{ membership }` | Cannot demote the last Owner; cannot change own role to a lower one if last Owner. |
| DELETE | `/workspaces/:id/members/:userId` | Owner, Admin | — | `{ "removed": true }` | Immediate loss of access; logged. Cannot remove the last Owner. |
| GET | `/workspaces/:id/export` | Owner, Admin | `?format=json` | File download (JSON) | **Not implemented in Phase 1.** Full workspace data export (PRD §13.3). Logged. |
| POST | `/workspaces/:id/settings` | Owner, Admin | Settings object (same fields as PATCH, plus notification prefs) | `{ workspace }` | **Not implemented in Phase 1.** Alias for PATCH where a full settings object is easier for the client. |

---

## 5. Stores

Base: `/api/v1/stores`. A store is a sales channel inside a workspace
(website, YouCan, Instagram…). `externalOrderId` uniqueness is per
workspace + store.

| Method | Path | Auth / Role | Request body / query | Response `data` | Notes |
|---|---|---|---|---|---|
| GET | `/stores` | Member | `?page&limit` | `{ stores: [{ id, name, slug, type, url, currency, isDefault, status }] }`, `meta` | Workspace-scoped; paginated. Every role can read. |
| POST | `/stores` | Owner, Admin | `{ name, type?, url?, currency?, isDefault? }` | `{ store }` | **Owner/Admin only** (Manager → `403`, per the §6.3 matrix — not Manager+). `type` ∈ `website, youcan, shopify, instagram, whatsapp, manual, other` (default `website`); `currency` is `MAD` only in Phase 1. The first store in a workspace becomes the default. |
| GET | `/stores/:id` | Member | — | `{ store }` | |
| PATCH | `/stores/:id` | Owner, Admin | `{ name?, type?, url?, isDefault?, status? }` | `{ store }` | `status` ∈ `active, archived`. |
| DELETE | `/stores/:id` | Owner, Admin | — | `{ "deleted": true }` | Soft delete (sets `deletedAt`, archives the store). No order-reference check in Phase 1 — orders do not exist yet. |

---

## 6. Products and variants

Base: `/api/v1/products`. Money in centimes; `costPriceMinor` is required
before a variant can be sold (PRD §8.2). Cost fields (`costPriceMinor`,
`productCostMinor`, `unitCostMinor`) are only returned to Owner/Admin/
Manager, or to Operator/Viewer when the workspace enables
`settings.showCostsToOperators` — otherwise they are omitted from the
response, never zeroed.

List endpoints return the items as a **bare array in `data`** with
pagination `meta` (§1.4); single-resource endpoints return `{ product }`,
`{ variant }`, etc. There is no `{ products: [...] }` wrapper anywhere.

| Method | Path | Auth / Role | Request body / query | Response `data` | Notes |
|---|---|---|---|---|---|
| GET | `/products` | Member | `?page&limit&search&status&storeId` (`status` ∈ `active, draft, archived`) | `[...]` (bare array) + `meta` | Each product embeds its variants. No `sort` and no `includeStats` parameter; use `GET /products/:id/performance` for stats. |
| POST | `/products` | Manager+ | `{ name, description?, category?, images?, tags?, status?, storeId?, variants: [{ sku, name?, attributes: { colour?, size?, ... }, sellingPriceMinor, costPriceMinor, stockQuantity?, lowStockThreshold?, barcode?, weightGrams?, status? }] }` | `{ product }` | `sku` unique per workspace (`409` on clash). `sellingPriceMinor`/`costPriceMinor` in centimes, both required per variant. |
| GET | `/products/:id` | Member | — | `{ product }` | |
| PATCH | `/products/:id` | Manager+ | `{ name?, description?, category?, images?, tags?, status?, storeId? }` | `{ product }` | Price changes go through the variant endpoints; never rewrites past orders. |
| DELETE | `/products/:id` | Owner, Admin | — | `{ "deleted": true }` | Refused (`409`) while orders reference it; deactivate instead. Soft delete. |
| POST | `/products/:id/variants` | Manager+ | `{ sku, name?, attributes, sellingPriceMinor, costPriceMinor, stockQuantity?, lowStockThreshold?, barcode?, weightGrams?, status? }` | `{ variant }` | |
| PATCH | `/products/:id/variants/:variantId` | Manager+ | `{ sku?, name?, attributes?, sellingPriceMinor?, costPriceMinor?, stockQuantity?, stockNote?, lowStockThreshold?, barcode?, weightGrams?, status? }` | `{ variant }` | `stockQuantity` here is a *correction* that goes through `adjustStock` (`reason: "correction"`) and writes a StockMovement — there is no silent set. |
| DELETE | `/products/:id/variants/:variantId` | Owner, Admin | — | `{ "deleted": true }` | Refused (`409`) while orders reference it. |
| GET | `/products/:id/variants/:variantId/stock` | Member | `?page&limit` | `{ variantId, stockQuantity, movements: [...] }` + `meta` | Paginated movements. There are no `reservedQty`/`availableQty` fields — stock on hand is `stockQuantity`, and every change is a StockMovement row. |
| POST | `/products/:id/variants/:variantId/stock` | Manager+ | `{ type: "restock"\|"adjustment"\|"damage"\|"loss", qtyDelta, reason, note? }` | `{ movement, stockQuantity }` (`201`) | Stock only moves through this endpoint (PRD §8.3). `qtyDelta` signed, non-zero. `type: "loss"` is recorded with reason `correction`. `sale`/`return` types are system-only and are not in the enum, so sending one is a `400` validation error. |
| GET | `/products/low-stock` | Manager+ | `?page&limit` | `[...]` (bare array) + `meta` | Items: `{ variantId, productId, productName, sku, stockQuantity, lowStockThreshold }`. `stockQuantity ≤ lowStockThreshold` (per-variant override, else the workspace default, `5`). |
| GET | `/products/:id/performance` | Manager+ | `?startDate&endDate` | `{ performance }` | Delivered basis only; created-order counts shown separately. See shape below. |

**Product resource shape:**

```json
{ "id": "prod_01…", "workspaceId": "ws_01…", "storeId": "sto_01…" | null,
  "name": "Ruffle Abaya", "slug": "ruffle-abaya",
  "description": "", "category": null, "images": [],
  "status": "active", "tags": [],
  "variants": [ { "id": "var_01…", "...": "see variant shape" } ],
  "createdAt": "2026-12-09T10:00:00.000Z", "updatedAt": "2026-12-09T10:00:00.000Z" }
```

**Variant resource shape** (`status` ∈ `active, archived`; there is no
`isActive` field — the old doc's `price` / `costPrice` / `stockQty` /
`isActive` names do not exist):

```json
{ "id": "var_01…", "workspaceId": "ws_01…", "productId": "prod_01…",
  "sku": "RUFFLE-BORD-S", "name": "Ruffle Abaya — Bordeaux — S",
  "attributes": { "colour": "Bordeaux", "size": "S" },
  "sellingPriceMinor": 24900, "costPriceMinor": 9000, "currency": "MAD",
  "stockQuantity": 40, "lowStockThreshold": 5, "barcode": null,
  "weightGrams": null, "status": "active",
  "createdAt": "2026-12-09T10:00:00.000Z", "updatedAt": "2026-12-09T10:00:00.000Z" }
```

**Performance shape** (`{ performance }`; `deliveredCostMinor` /
`grossProfitMinor` only when the caller can view costs — there is no
`netProfit` field):

```json
{ "productId": "prod_01…", "productName": "Ruffle Abaya",
  "deliveredOrders": 4, "deliveredRevenueMinor": 99600,
  "deliveredQuantity": 4, "returnedOrders": 1, "returnRate": 0.2,
  "createdOrders": 6, "deliveredCostMinor": 36000, "grossProfitMinor": 63600 }
```

---

## 7. Customers

Base: `/api/v1/customers`. Keyed by `workspaceId + normalised phone`
(PRD §7.2). Metrics are computed from order history, never stored as
hand-entered facts. Lists return a **bare array in `data`** with pagination
`meta`; there is no `{ customers: [...] }` wrapper.

| Method | Path | Auth / Role | Request body / query | Response `data` | Notes |
|---|---|---|---|---|---|
| GET | `/customers` | Member | `?page&limit&search&tag&returnRateBand` (`returnRateBand` ∈ `low, medium, high`) | `[...]` (bare array) + `meta` | `search` matches first/last name or phone. No `sort` parameter. |
| POST | `/customers` | Operator+ | `{ firstName, lastName?, phone, phoneRaw?, phoneSecondary?, email?, city?, address?, notes?, tags?, whatsappConsent? }` — a single `name` is also accepted and split into first/last | `{ customer }` | Phone normalised (§1, PRD §4.4); duplicate phone → `409` with the existing customer id. `whatsappConsent` ∈ `granted, denied, unknown`. |
| GET | `/customers/:id` | Member | — | `{ customer }` | Metrics are embedded in `customer.metrics` (see shape below). There is no separate `metrics` object and no embedded `orders` array in this response — use `GET /customers/:id/orders` for history. |
| GET | `/customers/:id/orders` | Member | `?page&limit&status` | `[...]` (bare array) + `meta` | Full order history. |
| PATCH | `/customers/:id` | Operator+ | `{ firstName?, lastName?, name?, phone?, phoneSecondary?, email?, city?, address?, notes?, tags?, whatsappConsent? }` | `{ customer }` | Consent is `whatsappConsent` (`granted`/`denied`/`unknown`); there is no `whatsappOptIn` field. Consent changes are logged (consent trail). |
| POST | `/customers/:id/notes` | Operator+ | `{ text }` | `{ customer }` (`201`) | Append-only notes; notes are never edited in place. |
| POST | `/customers/:id/tags` | Operator+ | `{ tag }` / `{ tags: [] }` | `{ customer }` | Adds tags; duplicates ignored. |
| DELETE | `/customers/:id/tags/:tag` | Operator+ | — | `{ customer }` | |
| POST | `/customers/merge` | — | — | — | **Not implemented in Phase 2.** |
| GET | `/customers/:id/export` | — | — | — | **Not implemented in Phase 2.** |
| DELETE | `/customers/:id` | Owner, Admin | `{ reason }` | `{ "anonymised": true }` | Anonymises the customer; orders keep their financial records with an anonymised snapshot (PRD §7.2). |

**Customer resource shape** (names are `firstName`/`lastName` plus a
derived `fullName`; there is no single stored `name` field):

```json
{ "id": "cus_01…", "workspaceId": "ws_01…",
  "firstName": "Fatima", "lastName": "Zahra", "fullName": "Fatima Zahra",
  "phone": "+212612345678", "phoneRaw": "0612345678",
  "phoneSecondary": null, "email": null,
  "city": "Casablanca", "address": "12 Rue Moussa Bnou Noussair",
  "notes": "", "tags": ["vip"],
  "whatsappConsent": "unknown", "consentedAt": null, "consentSource": null,
  "metrics": { "totalOrders": 5, "deliveredOrders": 4, "cancelledOrders": 0,
    "returnedOrders": 1, "noAnswerOrders": 0, "returnRate": 0.2,
    "totalDeliveredRevenueMinor": 99600, "totalSpentMinor": 124500,
    "firstOrderAt": "2026-11-02T10:00:00.000Z", "lastOrderAt": "2026-12-08T18:00:00.000Z" },
  "metricsUpdatedAt": "2026-12-08T18:00:00.000Z", "anonymisedAt": null,
  "createdAt": "2026-12-09T09:00:00.000Z", "updatedAt": "2026-12-09T09:00:00.000Z" }
```

Notes: `metrics` has no `totalDeliveredRevenueSettled` field.
`totalDeliveredRevenueMinor` is Σ `totalMinor` of delivered orders;
`totalSpentMinor` is Σ `totalMinor` of all non-cancelled orders.

---

## 8. Orders

Base: `/api/v1/orders`. The operational core. All money in centimes.
Order numbers are generated server-side, sequential per workspace.
Lists return a **bare array in `data`** with pagination `meta`.

### 8.1 Order resource shape

All money fields end in `Minor` (integer centimes). Items carry
`quantity`, not `qty`. The duplicate link is `duplicateOfOrderId`, not
`possibleDuplicateOf`. There is **no `settlementStatus` field** on the
order (settlement is Phase 3 finance) and no `settlementStatus` filter.

```json
{ "id": "ord_01…", "workspaceId": "ws_01…", "storeId": "sto_01…",
  "customerId": "cus_01…", "orderNumber": "CCO-000123",
  "externalOrderId": "YC-88412",
  "source": "youcan",
  "status": "confirmed", "paymentStatus": "cod_pending",
  "shippingStatus": "not_shipped",
  "customerSnapshot": { "firstName": "Fatima", "lastName": "Zahra",
    "phone": "+212612345678", "phoneRaw": "0612345678",
    "email": null, "city": "Casablanca",
    "address": "12 Rue Moussa Bnou Noussair", "notes": "" },
  "city": "Casablanca", "address": "12 Rue Moussa Bnou Noussair",
  "notes": "Called, confirmed 10:30", "customerNotes": "",
  "items": [
    { "productId": "prod_01…", "variantId": "var_01…", "sku": "RUFFLE-BORD-S",
      "name": "Ruffle Abaya", "attributesSnapshot": { "colour": "Bordeaux", "size": "S" },
      "quantity": 1, "unitPriceMinor": 24900, "unitCostMinor": 9000,
      "discountMinor": 0, "lineTotalMinor": 24900, "currency": "MAD",
      "returnedQuantity": 0 }
  ],
  "subtotalMinor": 24900, "discountMinor": 0, "shippingFeeMinor": 0,
  "totalMinor": 24900, "currency": "MAD", "codAmountMinor": 24900,
  "packagingCostMinor": 0, "outboundShippingCostMinor": 0,
  "returnShippingCostMinor": 0, "expectedCodMinor": 24900,
  "deliveredCodMinor": 0, "settledMinor": 0,
  "productCostMinor": 9000,
  "duplicateKey": "…", "duplicateOfOrderId": null, "duplicateResolution": null,
  "importId": null, "importRowNumber": null, "tags": [],
  "carrierId": null, "confirmationAttempts": 1,
  "confirmedAt": null, "shippedAt": null, "deliveredAt": null,
  "cancelledAt": null, "returnedAt": null,
  "confirmedBy": null, "deliveredBy": null,
  "createdAt": "2026-12-09T10:30:00.000Z", "updatedAt": "2026-12-09T10:35:00.000Z" }
```

Notes: `unitCostMinor` (per item) and `productCostMinor` (order total) are
only returned to callers who can view costs (Owner/Admin/Manager, or
Operator/Viewer with `settings.showCostsToOperators`). A new order has
`paymentStatus: "cod_pending"` — not `"unpaid"`; `delivered` sets it to
`"collected"`, and only a matched CarrierPayout (Phase 3) sets `"settled"`.

### 8.2 Endpoints

| Method | Path | Auth / Role | Request body / query | Response `data` | Notes |
|---|---|---|---|---|---|
| GET | `/orders` | Member | `?page&limit&sort&search&status&paymentStatus&shippingStatus&city&storeId&source&customerId&startDate&endDate&tag` | `[...]` (bare array) + `meta` | `search` matches order number, customer name, phone (phone is normalised, so `0612345678` matches `+212612345678`). `sort` allow-list: `createdAt, totalMinor, status, updatedAt` — `codAmount` is not a valid sort field. There is no `settlementStatus` or `carrierId` filter. |
| POST | `/orders` | Operator+ | See example §8.3 | `{ order, warnings }` (`201`) | Server recomputes all money from the variants; client-supplied price fields → `422`. Creates the Customer if needed, reserves stock, writes an OrderEvent (`created`). Accepts `Idempotency-Key`. **Requires an active store**: `storeId` must name an active store, or the workspace's default active store is used; with no active store at all → `422 UNPROCESSABLE`. |
| GET | `/orders/:id` | Member | — | `{ order, events: [...] }` | `events` = latest 20 OrderEvents (append-only). |
| PATCH | `/orders/:id` | Operator+ | `{ customer?, address?, city?, notes?, customerNotes?, tags?, items? }` | `{ order }` | Items/prices editable only while status ∈ `new, pending_confirmation, confirmed`; otherwise `409 INVALID_TRANSITION`. Every change writes an OrderEvent. |
| POST | `/orders/:id/transition` | Operator+ (see notes) | See example §8.4 | `{ order, event }` | Validates the transition table (PRD §6.3); `delivered` manual transition requires Manager+; `returned` via this endpoint is rejected — use Returns (§10, Phase 5). |
| POST | `/orders/bulk` | Owner, Admin, Manager | `{ action, orderIds: [], params? }` — `action` ∈ `confirm, cancel, assign_carrier, add_tag, export` | `{ results: [{ orderId, success, error? }], summary: { succeeded, failed } }` | Atomic per order; each success writes an OrderEvent. `assign_carrier` takes `params: { carrierId }`; `add_tag` takes `params: { tag }`. With `action: "export"` the response also carries `csv` (the exported file contents). |
| GET | `/orders/:id/events` | Member | `?page&limit` | `[...]` (bare array) + `meta` | Events: `{ id, workspaceId, orderId, type, fromStatus, toStatus, actorId, actorName, source, note, metadata, createdAt }` — the fields are `fromStatus`/`toStatus`, not `previousStatus`/`newStatus`. |
| POST | `/orders/:id/notes` | Operator+ | `{ text }` | `{ note, order }` (`201`) | Internal note; also an OrderEvent. |
| GET | `/orders/export` | Owner, Admin, Manager | Same filters as `GET /orders` | CSV file download (streamed) | Honours filters; logged in AuditLogs (`order.exported`). |
| POST | `/orders/import` | Owner, Admin, Manager | Multipart `file` (CSV) + `{ storeId?, defaultSource? }` (query or body) | `{ importJob }` (`202`) — job id, status `pending` | Phase 2 processes the file **synchronously in-process**, so the job is already `completed`/`failed` when the `202` returns; poll `GET /imports/:id` (§8.5) anyway. Template: `GET /orders/import/template`. |
| GET | `/orders/import/template` | Owner, Admin, Manager | — | CSV template file | Documented columns (PRD §6.7): `external_order_id, customer_name, phone, city, address, sku, qty, unit_price, discount, shipping, source, notes`. Money in the file is MAD (major units). |
| GET | `/orders/duplicates` | Owner, Admin, Manager | `?page&limit` | `[...]` (bare array) + `meta` | Orders with `duplicateOfOrderId` set and `duplicateResolution: "pending"` awaiting review. |
| POST | `/orders/:id/duplicates/resolve` | Owner, Admin, Manager | `{ resolution: "not_duplicate" \| "duplicate_cancel", duplicateOfId? }` | `{ order }` | `duplicate_cancel` cancels this order with reason `duplicate`. |

### 8.3 Example — create order

```json
// POST /api/v1/orders   (header X-Workspace-Id: ws_01…)
// Idempotency-Key: 7f3a… (optional, recommended)

// Request — `source` ∈ manual, website, youcan, shopify, whatsapp,
// instagram, csv. "phone" is NOT a valid source (use "manual").
// Money is discountMinor/shippingFeeMinor in centimes; items carry
// quantity, not qty.
{ "storeId": "sto_01…", "source": "manual",
  "customer": { "name": "Fatima Zahra", "phone": "0612345678",
    "city": "Casablanca", "address": "12 Rue Moussa Bnou Noussair" },
  "items": [ { "variantId": "var_01…", "quantity": 1 } ],
  "discountMinor": 0, "shippingFeeMinor": 0, "notes": "Called, confirmed 10:30" }

// 201 — note: unitPriceMinor/unitCostMinor are snapshotted from the variant;
// the client sends only variantId + quantity, never prices.
{ "success": true,
  "data": {
    "order": {
      "id": "ord_01…", "orderNumber": "CCO-000123",
      "customerSnapshot": { "firstName": "Fatima", "lastName": "Zahra",
        "phone": "+212612345678", "city": "Casablanca",
        "address": "12 Rue Moussa Bnou Noussair" },
      "items": [
        { "variantId": "var_01…", "sku": "RUFFLE-BORD-S",
          "name": "Ruffle Abaya",
          "unitPriceMinor": 24900, "unitCostMinor": 9000,
          "quantity": 1, "lineTotalMinor": 24900 }
      ],
      "subtotalMinor": 24900, "discountMinor": 0, "shippingFeeMinor": 0,
      "totalMinor": 24900, "codAmountMinor": 24900, "currency": "MAD",
      "status": "new", "paymentStatus": "cod_pending",
      "shippingStatus": "not_shipped",
      "source": "manual", "duplicateOfOrderId": null,
      "createdAt": "2026-12-09T10:30:00.000Z" },
    "warnings": [] },
  "meta": null, "error": null }
```

Notes: `unitPriceMinor`/`unitCostMinor` are **never** accepted from the
client — they are read from the variant at creation time. Sending any
price field returns `422`. This prevents a caller from inventing a price
or a zero cost.

Duplicate handling: an order whose `externalOrderId` already exists is
rejected with `409 DUPLICATE_ORDER` (the `allowDuplicate` flag is accepted
but does not override this in Phase 2). A similar order (same phone +
items + total, same day) within 24 h is still created, but the response
carries `warnings: [{ code: "POSSIBLE_DUPLICATE", orderId, orderNumber }]`
and the order gets `duplicateOfOrderId` set with
`duplicateResolution: "pending"` for review at `GET /orders/duplicates`.

### 8.4 Example — status transition

```json
// POST /api/v1/orders/ord_01…/transition
{ "to": "confirmed", "note": "Customer confirmed by phone" }

// 200
{ "success": true,
  "data": {
    "order": { "id": "ord_01…", "orderNumber": "CCO-000123",
      "status": "confirmed", "updatedAt": "2026-12-09T10:35:00.000Z" },
    "event": { "id": "evt_01…", "orderId": "ord_01…",
      "type": "status_changed", "fromStatus": "new", "toStatus": "confirmed",
      "actorId": "u_01…", "actorName": "Operator",
      "source": "manual", "note": "Customer confirmed by phone",
      "createdAt": "2026-12-09T10:35:00.000Z" } },
  "meta": null, "error": null }

// Illegal transition → 409
{ "success": false, "data": null, "meta": null,
  "error": { "code": "INVALID_TRANSITION",
    "message": "Cannot move order from 'delivered' to 'confirmed'",
    "details": [ { "field": "to", "message": "Allowed from delivered: none (terminal)" } ] } }
```

### 8.5 Import jobs

| Method | Path | Auth / Role | Request body / query | Response `data` | Notes |
|---|---|---|---|---|---|
| GET | `/imports` | Owner, Admin, Manager | `?page&limit` | `[...]` (bare array) + `meta` | No `kind`/`status` query filters in Phase 2. |
| GET | `/imports/:id` | Owner, Admin, Manager | — | `{ importJob }` | `importJob`: `{ id, kind: "orders", fileName, status: "pending\|processing\|completed\|failed", totalRows, createdCount, importedRows, duplicateCount, duplicateRows, errorCount, errorRows, skippedRows, errors: [{ rowNumber, field, message, raw }] (capped at 50), storeId, defaultSource, createdAt, completedAt, updatedAt }`. `importedRows` = `createdCount`, `duplicateRows` = `duplicateCount`, `errorRows` = `errorCount`, `skippedRows` = `duplicateCount` (aliases kept for the doc's older names). Raw rows retained (cap 10,000/import). |
| POST | `/imports/:id/reprocess` | Owner, Admin, Manager | — | `{ importJob }` (`202`) | Re-runs normalisation/dedupe from stored raw rows — no re-upload. Creates nothing twice. |
| DELETE | `/imports/:id` | Owner, Admin | — | `{ "deleted": true }` | Deletes the job record + stored raw rows, not the imported orders. |

Import semantics: a row whose `external_order_id` already exists, or
that matches the duplicate key (same phone + items + total, same day),
creates no order — it is counted as a **duplicate row** (`duplicateCount`)
and is also listed in `errors` and counted in `errorCount`. Counts add up
as `createdCount + errorCount = totalRows`, with `duplicateCount` a subset
of `errorCount`. A garbage file returns a `failed` job with a validation
report, never a 500.

---

## 9. Shipments, carriers, returns

### 9.1 Shipments and carriers

Base: `/api/v1/shipments`, `/api/v1/carriers`.

| Method | Path | Auth / Role | Request body / query | Response `data` | Notes |
|---|---|---|---|---|---|
| GET | `/carriers` | Member | — | `{ carriers: [{ id, name, code, adapter, status, supportsTracking, supportsCodSettlement }] }` | `adapter: "mock"` is labelled as such until a real carrier is configured (PRD §10.1). |
| GET | `/carriers/:id` | Member | — | `{ carrier }` | |
| POST | `/carriers` | Owner, Admin | `{ name, code, adapter, config? }` | `{ carrier }` | `config` holds adapter settings; secrets are stored encrypted and never returned. **Adapter-defined:** the config shape depends on the carrier; see §11. |
| PATCH | `/carriers/:id` | Owner, Admin | `{ name?, isActive?, config? }` | `{ carrier }` | |
| POST | `/shipments` | Operator+ | `{ orderId, carrierId }` | `{ shipment, order }` (`201`) | Creates the shipment via the carrier adapter; moves order `ready_to_ship → shipped` in the same operation; writes an OrderEvent. If the carrier call fails, no shipment and no status change (`502 PROVIDER_ERROR`). |
| GET | `/shipments` | Member | `?page&limit&status&carrierId&startDate&endDate` | `{ shipments: [...] }` | |
| GET | `/shipments/:id` | Member | — | `{ shipment, events: [...] }` | |
| GET | `/shipments/track/:trackingNumber` | Public (link token) | `?token=` | `{ shipment, events }` | Shareable customer tracking link; token-scoped, no auth, no other order data exposed. |
| POST | `/shipments/:id/cancel` | Manager+ | `{ reason }` | `{ shipment, order }` | Cancels via the carrier adapter; order returns to `ready_to_ship` only if the carrier confirms cancellation. |
| POST | `/shipments/:id/sync` | Operator+ | — | `{ shipment }` | Pulls the latest tracking state from the carrier adapter (manual refresh). |

**Shipment resource shape:**

```json
{ "id": "shp_01…", "orderId": "ord_01…", "orderNumber": "CCO-000123",
  "carrierId": "car_01…", "carrierName": "Mock Carrier",
  "trackingNumber": "MOCK-000123", "status": "in_transit",
  "codAmount": 24900, "currency": "MAD", "labelUrl": null,
  "events": [ { "status": "picked_up", "label": "Picked up", "at": "2026-12-09T12:00:00.000Z" } ],
  "createdAt": "2026-12-09T11:00:00.000Z" }
```

### 9.2 Returns

Base: `/api/v1/returns`.

| Method | Path | Auth / Role | Request body / query | Response `data` | Notes |
|---|---|---|---|---|---|
| GET | `/returns` | Manager+ | `?page&limit&status&reason&disposition&startDate&endDate` | `{ returns: [...] }` | |
| POST | `/returns` | Manager+ | `{ orderId, reason, items: [{ variantId, qty }], note? }` | `{ return: {...} }` (`201`) | Order must be `delivered`, `in_transit`, or `delivery_problem`; otherwise `409`. |
| GET | `/returns/:id` | Manager+ | — | `{ return: {...}, order }` | |
| POST | `/returns/:id/resolve` | Manager+ | `{ disposition, returnShippingCost?, resolution?, note? }` | `{ return: {...}, order }` | `disposition` ∈ `resellable, damaged, lost, unrecoverable`. Resolving sets the order to `returned`, restores stock only if `resellable`, and creates return-cost ledger entries (PRD §9.4). |
| POST | `/returns/:id/exchange` | Manager+ | `{ items: [{ variantId, qty }], ...order fields }` | `{ return: {...}, newOrder }` (`201`) | Creates the replacement order linked by `exchangeOfOrderId`. |

**Return resource shape:**

```json
{ "id": "ret_01…", "orderId": "ord_01…", "orderNumber": "CCO-000123",
  "reason": "refused_at_door", "status": "received",
  "disposition": "resellable", "returnShippingCost": 1500,
  "resolution": "refunded_to_stock", "currency": "MAD",
  "createdAt": "2026-12-09T15:00:00.000Z" }
```

---

## 10. Finance

Base: `/api/v1/finance`. All money in centimes. All reports state their
`basis` (`realised` / `expected` / `both`) and their period — a profit
figure without a basis is not returned by these endpoints.

### 10.1 Expenses

| Method | Path | Auth / Role | Request body / query | Response `data` | Notes |
|---|---|---|---|---|---|
| GET | `/finance/expenses` | Manager+ | `?page&limit&category&startDate&endDate` | `{ expenses: [...] }` | `category` ∈ `advertising, packaging, shipping, rent, salaries, tools, fees, other`. |
| POST | `/finance/expenses` | Manager+ | `{ date, category, amount, note?, campaignRef?, receiptFileId? }` | `{ expense }` (`201`) | `amount` in centimes. Advertising expenses feed the allocation in §10.4. |
| GET | `/finance/expenses/:id` | Manager+ | — | `{ expense }` | |
| PATCH | `/finance/expenses/:id` | Owner, Admin | `{ date?, category?, amount?, note? }` | `{ expense }` | Edits are logged; the original is preserved via a reversal ledger entry, not overwritten. |
| DELETE | `/finance/expenses/:id` | Owner, Admin | — | `{ "deleted": true }` | Creates a reversal ledger entry; the expense is voided, not erased. |

### 10.2 Ledger

| Method | Path | Auth / Role | Request body / query | Response `data` | Notes |
|---|---|---|---|---|---|
| GET | `/finance/ledger` | Manager+ | `?page&limit&type&orderId&startDate&endDate` | `{ entries: [...] }` | Append-only; no PATCH/DELETE endpoints exist by design. |
| GET | `/finance/ledger/export` | Manager+ | Same filters + `format=csv` | CSV file download | For the accountant (PRD §9.7 F5). Logged. |

**Ledger entry shape:**

```json
{ "id": "led_01…", "orderId": "ord_01…", "carrierPayoutId": null,
  "type": "cod_settled", "amount": 24900, "direction": "credit",
  "status": "actual", "currency": "MAD",
  "source": "carrier_payout", "reference": "PAY-2026-12-09-01",
  "createdAt": "2026-12-09T16:00:00.000Z" }
```

### 10.3 COD reconciliation and carrier payouts

| Method | Path | Auth / Role | Request body / query | Response `data` | Notes |
|---|---|---|---|---|---|
| GET | `/finance/reconciliation` | Manager+ | `?startDate&endDate&carrierId&status` | See example §10.5 | Summary + outstanding + exceptions. |
| GET | `/finance/carrier-payouts` | Manager+ | `?page&limit&carrierId&status&startDate&endDate` | `{ payouts: [...] }` | |
| POST | `/finance/carrier-payouts` | Manager+ | `{ carrierId, payoutReference, payoutDate, totalAmount, allocations: [{ orderId, amount }] }` | `{ payout }` (`201`) | Creates `cod_settled` entries; updates each order's `settlementStatus` (`awaiting_settlement → partially_settled → settled`). Sum of allocations must equal `totalAmount` or the call is rejected (`422`). |
| GET | `/finance/carrier-payouts/:id` | Manager+ | — | `{ payout, allocations: [{ orderId, orderNumber, amount, status }] }` | |
| POST | `/finance/carrier-payouts/import` | Manager+ | Multipart `file` (CSV: payout reference, order number/tracking, amount) | `{ importJob }` (`202`) | **Fallback reconciliation path** when a carrier has no API: a payout is imported from a file and matched the same way (PRD §15.1). Unmatched lines become exceptions. |
| PATCH | `/finance/carrier-payouts/:id` | Owner, Admin | `{ status: "confirmed" \| "disputed", note? }` | `{ payout }` | Disputing a payout sets its orders back to `awaiting_settlement`/`disputed` with reversal ledger entries. |
| GET | `/finance/reconciliation/exceptions` | Manager+ | `?page&limit` | `{ exceptions: [{ type, orderId, orderNumber, expected, settled, reason }] }` | Types: `unmatched_payout_line`, `short_paid`, `over_paid`, `overdue_unsettled`. Never auto-written off. |

### 10.4 Profit report

| Method | Path | Auth / Role | Request body / query | Response `data` | Notes |
|---|---|---|---|---|---|
| GET | `/finance/profit` | Manager+ | `?startDate&endDate&storeId&city&carrierId&productId&adAllocationMode` | See example §10.6 | `adAllocationMode` overrides the workspace default for this report only; the mode used is returned in `meta`. |
| GET | `/finance/profit/by-product` | Manager+ | `?startDate&endDate` | `{ rows: [{ productId, name, deliveredOrders, deliveredRevenue, grossProfit, netProfit }] }` | |
| GET | `/finance/profit/by-city` | Manager+ | `?startDate&endDate` | `{ rows: [{ city, deliveredOrders, deliveredRevenue, returnRate, netProfit }] }` | |
| GET | `/finance/profit/by-carrier` | Manager+ | `?startDate&endDate` | `{ rows: [{ carrierId, name, deliveredOrders, deliveryRate, returnRate, netProfit }] }` | |

### 10.5 Example — reconciliation summary

```json
// GET /api/v1/finance/reconciliation?startDate=2026-12-01&endDate=2026-12-09
{ "success": true,
  "data": {
    "period": { "startDate": "2026-12-01", "endDate": "2026-12-09", "timezone": "Africa/Casablanca" },
    "currency": "MAD",
    "expectedCod": 1245000,
    "settledCod": 996000,
    "outstandingCod": 249000,
    "overdueCod": 49800,
    "overdueThresholdDays": 7,
    "byCarrier": [
      { "carrierId": "car_01…", "carrierName": "Mock Carrier",
        "expectedCod": 1245000, "settledCod": 996000, "outstandingCod": 249000 }
    ],
    "exceptions": [
      { "type": "short_paid", "orderId": "ord_02…", "orderNumber": "CCO-000118",
        "expected": 24900, "settled": 20000, "reason": "Settled 4,900 less than COD" }
    ] },
  "meta": { "basis": "settled_vs_expected" }, "error": null }
```

### 10.6 Example — profit report

```json
// GET /api/v1/finance/profit?startDate=2026-12-01&endDate=2026-12-09
{ "success": true,
  "data": {
    "period": { "startDate": "2026-12-01", "endDate": "2026-12-09", "timezone": "Africa/Casablanca" },
    "currency": "MAD",
    "basis": "realised",
    "deliveredOrders": 40, "returnedOrders": 6, "cancelledOrders": 8,
    "returnRate": 0.15,
    "revenue": { "settled": 996000, "expected": 249000, "totalDelivered": 1245000 },
    "costs": {
      "productCost": 360000, "packagingCost": 20000, "shippingCost": 120000,
      "returnShippingCost": 9000, "fees": 15000, "otherExpenses": 30000
    },
    "advertising": { "totalSpend": 100000, "allocationMode": "per_delivered",
      "allocated": 100000, "unallocated": 0 },
    "profit": { "grossProfit": 451000, "netProfit": 321000, "netMargin": 0.3221 },
    "perOrder": { "costPerDelivered": 2500, "avgRealisedProfit": 8025 },
    "breakdown": {
      "note": "Realised profit uses settled COD only. Expected profit (delivered, unsettled) is 178,500 and is reported separately, not added here.",
      "expectedProfit": 178500,
      "rounding": "Integer centimes; ad-allocation remainder assigned to the largest order in the set."
    } },
  "meta": { "adAllocationMode": "per_delivered", "computedAt": "2026-12-09T16:00:00.000Z" },
  "error": null }
```

Formulas: PRD §9.4. `netMargin` is `null` (not `0`) when settled
revenue is `0`. Returned orders contribute `0` revenue and appear only
in `costs.returnShippingCost` (plus product cost when disposition is
`damaged`/`lost`/`unrecoverable`). Cancelled orders contribute `0`
revenue and `0` product/shipping cost; their ad cost is included in
`advertising.allocated` only under the `per_order` mode.

---

## 11. Dashboard and analytics

Base: `/api/v1/analytics`, `/api/v1/dashboard`. All figures are computed
from real backend data (PRD §11.1); an empty workspace returns
`hasData: false` and empty series, never invented numbers.

| Method | Path | Auth / Role | Request body / query | Response `data` | Notes |
|---|---|---|---|---|---|
| GET | `/dashboard/overview` | Member | `?startDate&endDate` (default: last 30 days) | `{ kpis, funnel, series, topProducts, byCity, byCarrier, queues }` | Single call for the dashboard. `kpis`: realised/expected profit, outstanding + overdue COD, delivered orders, return rate, cost per delivered, net margin. `funnel`: counts new → confirmed → shipped → delivered → returned/cancelled. `queues`: confirmation queue size + oldest age, reconciliation exceptions count, low-stock count. |
| GET | `/analytics/orders` | Manager+ | `?startDate&endDate&groupBy=day\|week\|month&storeId&city&carrierId` | `{ series: [{ date, created, confirmed, shipped, delivered, returned, cancelled }] }` | |
| GET | `/analytics/revenue` | Manager+ | Same + `basis=realised\|expected` | `{ series: [{ date, settledRevenue, expectedRevenue, netProfit }] }` | |
| GET | `/analytics/delivery-performance` | Manager+ | `?startDate&endDate` | `{ byCity: [...], byCarrier: [...], avgDaysToDeliver }` | Delivery rate, avg days to deliver, return rate per dimension. |
| GET | `/analytics/customers` | Manager+ | `?startDate&endDate` | `{ repeatRate, topCustomers: [...] }` | |

---

## 12. Automation, integrations, webhooks, AI

### 12.1 Automation rules and runs

Base: `/api/v1/automation`.

| Method | Path | Auth / Role | Request body / query | Response `data` | Notes |
|---|---|---|---|---|---|
| GET | `/automation/rules` | Manager+ | `?page&limit&enabled&trigger` | `{ rules: [...] }` | |
| POST | `/automation/rules` | Manager+ | `{ name, trigger, conditions: [{ field, operator, value }], actions: [{ type, params }], enabled? }` | `{ rule }` (`201`) | `trigger` ∈ `order_created, order_confirmed, order_shipped, order_delivered, order_returned, order_no_answer, payout_received`. `actions[].type` ∈ `send_whatsapp_template, create_task, assign_member, add_tag, change_status`. `change_status` is validated against the transition table. No visual editor in MVP (PRD §12.1). |
| GET | `/automation/rules/:id` | Manager+ | — | `{ rule }` | |
| PATCH | `/automation/rules/:id` | Manager+ | `{ name?, conditions?, actions?, enabled? }` | `{ rule }` | |
| DELETE | `/automation/rules/:id` | Manager+ | — | `{ "deleted": true }` | Runs are kept for audit. |
| GET | `/automation/runs` | Manager+ | `?page&limit&ruleId&status&orderId` | `{ runs: [...] }` | `run`: `{ id, ruleId, orderId, actions: [{ type, status, error? }], status, retryCount, createdAt }`. |
| GET | `/automation/tasks` | Operator+ | `?page&limit&status&assigneeId` | `{ tasks: [...] }` | Follow-up tasks created by rules (or manually). |
| POST | `/automation/tasks` | Operator+ | `{ orderId?, title, assigneeId?, dueAt? }` | `{ task }` (`201`) | |
| PATCH | `/automation/tasks/:id` | Operator+ | `{ status: "open"\|"done"\|"cancelled", assigneeId? }` | `{ task }` | |

### 12.2 Integrations

Base: `/api/v1/integrations`. **Adapter-defined** (§11 intro): the
provider-specific `config` shape and the exact capabilities are defined
per adapter in `docs/SYSTEM_ARCHITECTURE.md` (Phase 1) once the provider
is chosen. No endpoint here claims a live provider connection until a
health check has succeeded against the real provider (or the labelled
mock).

| Method | Path | Auth / Role | Request body / query | Response `data` | Notes |
|---|---|---|---|---|---|
| GET | `/integrations` | Manager+ | — | `{ integrations: [{ id, provider, status, adapter, lastSyncAt, lastError, health }] }` | `provider` ∈ `whatsapp, carrier:<code>, youcan, shopify, meta_capi, email`. `status` ∈ `not_configured, mock, connected, error`. `adapter: "mock"` is always labelled. |
| POST | `/integrations/:provider/connect` | Owner, Admin | `{ config }` (**adapter-defined**, secrets encrypted at rest) | `{ integration, health }` | Runs a health check; on failure returns `502 PROVIDER_ERROR` and stores `lastError` — the integration is *not* marked connected. |
| POST | `/integrations/:provider/disconnect` | Owner, Admin | — | `{ integration }` | Credentials are deleted, not just hidden. Logged. |
| GET | `/integrations/:provider/health` | Manager+ | — | `{ status, lastSyncAt, lastError, detail }` | Honest health: a failed check returns `status: "error"` with the safe error, never a cached "connected". |
| POST | `/integrations/:provider/sync` | Manager+ | `{ kind? }` | `{ job }` (`202`) | Starts a background sync job (orders, tracking, payouts — provider-dependent). |
| GET | `/integrations/:provider/logs` | Manager+ | `?page&limit` | `{ logs: [...] }` | Per-provider request/response log (no secrets, no full message bodies with customer PII beyond what the merchant needs). |

**WhatsApp (provider `whatsapp`) — adapter-defined endpoints:**

| Method | Path | Auth / Role | Request body / query | Response `data` | Notes |
|---|---|---|---|---|---|
| GET | `/integrations/whatsapp/templates` | Manager+ | — | `{ templates: [{ name, language, status, category }] }` | Templates are provider-approved; the list comes from the provider (or the mock's documented set). |
| POST | `/integrations/whatsapp/templates` | Manager+ | `{ name, language, category, body, variables? }` | `{ template }` (`201`) | Submits a template for approval; status `pending` until the provider approves. |
| POST | `/integrations/whatsapp/send` | Operator+ | `{ customerId \| phone, template, language, params: [] }` | `{ message }` (`202`) | Checks consent first: `optedOut` → `422` with `code: "CONSENT_REQUIRED"` and no send. Queued as a background job. |
| GET | `/integrations/whatsapp/messages` | Manager+ | `?page&limit&customerId&status` | `{ messages: [{ id, customerId, template, status, cost?, sentAt }] }` | `status` ∈ `queued, sent, delivered, read, failed`. `cost` only when the provider reports it (PRD §12.3). |

### 12.3 Webhooks (inbound)

Base: `/api/v1/webhooks`. **No cookie/Bearer auth** — authentication is
the provider's signature, verified before any processing. Rate-limited
(§1.7). Every webhook handler is idempotent (§1.6).

| Method | Path | Auth | Request body | Response | Notes |
|---|---|---|---|---|---|
| POST | `/webhooks/carriers/:carrierCode` | Carrier signature (provider-defined header) | Provider payload (**adapter-defined** — parsed by the carrier adapter) | `200 { "success": true, "data": { "processed": true, "duplicate": false } }` | Verifies signature where the carrier supports it; unverifiable → `401`, logged, not processed. Updates `shippingStatus`/order `status` through the transition table; duplicate delivery (same carrier event id) → `duplicate: true`, no second OrderEvent. Unknown tracking number → `200` with `data.processed: false` + a logged warning (carriers retry on non-2xx; a `404` would cause a retry storm). |
| POST | `/webhooks/whatsapp` | WhatsApp signature (`X-Hub-Signature-256`) | Meta webhook payload (**adapter-defined**) | `200` | Verifies signature; updates `Message.status` (`sent/delivered/read/failed`); handles opt-out replies by setting `whatsappOptIn: opted_out`. `GET /webhooks/whatsapp` handles the Meta verification challenge (`hub.mode=subscribe`, `hub.verify_token`) — the verify token is env-configured, never in code. |
| POST | `/webhooks/stores/:storeId` | Store signature (provider-defined) | Provider payload (**adapter-defined**) | `200 { "success": true, "data": { "processed": true, "duplicate": false } }` | YouCan/Shopify order webhooks; `externalOrderId` is the idempotency key; a failed mapping creates no partial order. |
| POST | `/webhooks/meta-capi` | — | — | `501 NOT_IMPLEMENTED` | Reserved. Returns honest `501` until the Meta Conversions API integration is built (PRD §12.2). |

**Webhook security rules (all providers):**

- Raw body is preserved for signature verification (JSON parsing happens
  after verification).
- A webhook that fails signature verification is never retried internally
  and never processed; the rejection is logged with provider + timestamp,
  without the payload's secrets.
- Processing failures (e.g. DB unavailable) return `500` so the provider
  retries; successful-but-duplicate deliveries return `200`.

### 12.4 AI Gateway

Base: `/api/v1/ai`. All calls go through the gateway; no business code
calls an LLM provider directly (PRD §12.4). Every response carries
`mode` (`deterministic` | `llm`) and `provider`.

| Method | Path | Auth / Role | Request body / query | Response `data` | Notes |
|---|---|---|---|---|---|
| POST | `/ai/ask` | Manager+ | `{ question }` | `{ answer, mode, provider, sources, confidence? }` | Answered from real aggregates only. With no data → `{ answer: "Insufficient data…", mode: "deterministic", hasData: false }`. Never invents. |
| GET | `/ai/insights` | Manager+ | `?startDate&endDate` | `{ insights: [{ type, title, body, severity, supportingData, mode, provider }] }` | Deterministic insights first (e.g. return-rate outliers by city); LLM prose is an optional labelled layer. |
| GET | `/ai/recommendations` | Manager+ | — | `{ recommendations: [{ recommendation, reasoning, expectedImpact, confidence, mode, provider }], hasData }` | Automation recommendations, ranked; none are applied automatically. |
| POST | `/ai/message-suggestion` | Operator+ | `{ customerId, orderId?, intent }` (`intent` ∈ `confirm_order, delivery_follow_up, return_follow_up, win_back`) | `{ suggestion, mode, provider }` | A draft for the agent to edit/send; sending still requires the WhatsApp send endpoint + consent check. AI never sends a message itself. |
| GET | `/ai/usage` | Owner, Admin | `?startDate&endDate` | `{ usage: [{ task, provider, model, tokensIn, tokensOut, costEstimate }], totalCostEstimate, limit, remaining }` | Workspace-level usage + cost; limit reached → deterministic fallback, not an error. |

### 12.5 Subscriptions and billing

Base: `/api/v1/billing`. **Phase 6** for live payment; until then the
endpoints return the configured plan honestly and mark payment as
"not yet configured" (PRD §12.5).

| Method | Path | Auth / Role | Request body / query | Response `data` | Notes |
|---|---|---|---|---|---|
| GET | `/billing/subscription` | Owner, Admin | — | `{ subscription: { plan, status, currentPeriodEnd, limits, usage } }` | `limits`: `{ ordersPerMonth, seats, whatsappMessagesPerMonth, aiCallsPerMonth }`. |
| GET | `/billing/plans` | Owner, Admin | — | `{ plans: [{ id, name, limits, price }] }` | Prices in centimes; a plan with no payment provider configured is labelled `payment_not_configured`. |
| POST | `/billing/subscription/change-plan` | Owner | `{ planId }` | `{ subscription }` | Downgrade never deletes data; the workspace falls back to the new plan's limits. Payment collection is provider-dependent (Phase 6). |
| GET | `/billing/usage` | Owner, Admin | `?startDate&endDate` | `{ usage: { orders, seats, whatsappMessages, aiCalls } }` | Current-period usage vs limits. |
| GET | `/billing/invoices` | Owner, Admin | `?page&limit` | `{ invoices: [] }` | Empty until a billing provider is connected; returns `[]` honestly, not fake invoices. |

### 12.6 Audit logs and settings

| Method | Path | Auth / Role | Request body / query | Response `data` | Notes |
|---|---|---|---|---|---|
| GET | `/audit-logs` | Owner, Admin | `?page&limit&action&entityType` | `{ logs: [{ id, workspaceId, actorId, actorName, actorEmail, action, entityType, entityId, before, after, ip, createdAt }] }`, `meta` | **Owner/Admin only** — the §6.3 matrix (audit read = Owner/Admin) takes precedence over earlier drafts that said Manager+. Append-only; no update/delete API. Filters are `action` and `entityType` only in Phase 1. Actions include auth events, role changes, `delivered`/`returned`/`cancelled` transitions, financial config changes, expense/payout creation, exports, integration connect/disconnect, customer merges. |
| GET | `/settings` | Member | — | `{ settings }` | **Not implemented in Phase 1** — workspace settings are read via `GET /workspaces/:id` (§4). Workspace settings (currency, timezone, language, packaging cost, COD overdue days, ad-allocation mode, notification prefs). |
| PATCH | `/settings` | Owner, Admin | Settings object | `{ settings }` | **Not implemented in Phase 1** — use `PATCH /workspaces/:id` (§4, Owner only). Money-affecting changes are logged (same rule as §4). |

---

## 13. Health, version, and misc

| Method | Path | Auth | Response | Notes |
|---|---|---|---|---|
| GET | `/health` | Public | `{ "success": true, "data": { "status": "ok", "version": "0.1.0", "db": "connected" } }` | Liveness only; no internal detail. |
| GET | `/version` | Public | `{ "success": true, "data": { "apiVersion": "v1", "version": "0.1.0" } }` | |
| POST | `/files/upload` | Manager+ | Multipart `file` + `{ purpose: "receipt" \| "label" \| "csv" }` | `{ file: { id, url, purpose } }` | S3-compatible storage; files are workspace-scoped; `url` is a short-lived signed URL. Max 10 MB; allowed types per purpose. |

---

## 14. What is *not* in this API (and why)

| Not included | Reason |
|---|---|
| `DELETE /orders/:id` | Orders are never hard-deleted (PRD §6.6). Cancel them. |
| `PATCH /finance/ledger/:id` | The ledger is append-only (PRD §9.2). Correct with a reversal entry. |
| `POST /orders/:id/transition` with `to: "returned"` | Returns go through `/returns` (§9.2) so stock, costs, and disposition are recorded together. |
| Any endpoint that accepts a client-supplied `unitPrice`, `unitCost`, or `codAmount` on order create | Prices/costs are read from the variant; `codAmount` is recomputed (§8.3). Accepting them would let a caller invent profit. |
| Any endpoint that accepts a client-supplied `workspaceId` without membership verification | §1.2 — the server verifies membership on every call. |
| Live WhatsApp / carrier / YouCan / Shopify / Meta request or response examples | No credentials exist and no provider sandbox has been exercised. Provider payloads are **adapter-defined** (§12) and will be documented from the provider's real documentation at implementation time, not invented now. |
| Card-payment endpoints | COD-only MVP (PRD §3.2). |

---

## Appendix A — Endpoint checklist (for Phase 1–5 implementation)

| Area | Endpoints | Phase |
|---|---|---|
| Auth | §2 | 1 |
| Workspaces / members | §4 | 1 |
| Stores | §5 | 1–2 |
| Products / variants / stock | §6 | 2 |
| Customers | §7 | 2 |
| Orders (+ bulk, import/export, events) | §8 | 2 |
| Shipments / carriers | §9.1 | 4 |
| Returns | §9.2 | 5 |
| Finance (expenses, ledger, payouts, reconciliation, profit) | §10 | 3 |
| Dashboard / analytics | §11 | 3 |
| Automation | §12.1 | 5 |
| Integrations (WhatsApp, carriers, stores) | §12.2 | 4 |
| Webhooks | §12.3 | 4 |
| AI Gateway | §12.4 | 5 |
| Billing | §12.5 | 6 |
| Audit logs / settings / files / health | §12.6, §13 | 1 / 6 |

## Appendix B — Traceability

- Master prompt: `COD COMMERCE OS` (2026-12-09) — API standards (§18),
  phases (§20), working rules (§21).
- Companion document: `docs/PRODUCT_REQUIREMENTS.md` (same Phase 0) —
  the product contract; section references (`PRD §…`) point at it.
- Conventions reused from Waha's KDP Intelligence
  (`kdp-intelligence/docs/api.md`): `/api/v1` base, `{ success, data,
  meta, error }` envelope, HTTP-only cookie JWT, workspace resolution
  from header/query/body with membership verification, `page`/`limit`
  (default 20, max 100), error-code style. Deliberate differences:
  money is integer centimes, not `Decimal128` (PRD §4.1); order
  lifecycle, finance, and reconciliation are COD-specific and have no
  KDP equivalent.
- BaloBali order shape (`balobali-apk/abaya-app/server/src/models/Order.js`)
  is the migration baseline for §8: same customer/items/totals concepts,
  generalised to multi-tenant, cost-snapshotted, event-sourced orders.

---

## 15. Phase 1 implementation notes (2026-12-09)

What Phase 1 actually built, where it differs from the Phase 0 draft above.
The in-place corrections in §§1–5 and §12.6 are the normative contract;
this section is the summary of why they changed.

- **Field naming is `locale`, not `language`.** Register, create-workspace
  and update-workspace accept `locale` (`en`/`fr`/`ar`); the draft's
  `language` field is silently stripped by Zod validation, so a client
  sending `language` gets the default locale instead of an error.
  Workspace records expose `defaultCurrency` (not `currency`) and `locale`.
- **Workspace scoping is header-only.** Only `x-workspace-id` is honoured;
  query/body `workspaceId` values are ignored and there is no silent
  default workspace (missing header → `400 WORKSPACE_REQUIRED`).
- **CSRF is an Origin/Referer check, not a double-submit token.**
  No `cco_csrf` cookie is set; `X-CSRF-Token` is not required (§1.3).
- **Register creates the user `active`, in one call but not one
  transaction.** Phase 1 has no email verification, so `status` is
  `active` on registration (the schema default `pending_verification` is
  reserved for a future verification flow). The workspace + Owner
  membership are created sequentially after the user — a failure between
  the creates leaves a user without a workspace; there is no compensating
  rollback in Phase 1.
- **Permission-matrix precedence.** Where this document's draft tables
  disagreed with `SYSTEM_ARCHITECTURE.md` §6.3, the matrix wins:
  PATCH workspace is Owner-only; create/update store is Owner/Admin
  (Manager → 403); audit-log read is Owner/Admin (Manager → 403).
- **Members list is paginated with `meta`.** `GET /workspaces/:id/members`
  honours `?page&limit` and returns `meta.total` like the stores and
  audit-log lists.
- **Invites.** Canonical endpoint `POST /workspaces/:id/members`
  (alias `POST /workspaces/:id/members/invite`); accept is
  `POST /workspaces/:id/members/accept { token }` or
  `POST /invites/:token/accept`. Accept takes `{ token }` only — there is
  no `invitationId` variant. Expired invite → `410` with code `CONFLICT`;
  already accepted → `409`; invite for another email → `403`. Phase 1 has
  no email provider, so the raw invite `token` is returned to the inviter
  and the invitee accepts via the `/invite/:token` link.
- **Not implemented in Phase 1** (documented in §§4, 12.6, not built):
  `DELETE /workspaces/:id`, `GET /workspaces/:id/export`,
  `POST /workspaces/:id/settings`, `GET/PATCH /settings`.
- **Test infra.** Tests run against `mongodb-memory-server` with one
  database per Vitest worker under `apps/server/.test-dbs/` (created and
  removed per run); no test touches Atlas or a shared database.
