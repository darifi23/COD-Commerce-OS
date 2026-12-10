# COD Commerce OS — API Documentation

| Field | Value |
|---|---|
| Status | Phases 1–6 implemented (see §15–§18 for per-phase implementation notes); §12.5 billing is Phase 6, manual provider only |
| Version | 0.1.0 — API `v1` |
| Date | 2026-12-10 |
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

- **Client idempotency:** **Not implemented in Phases 1–6.** The Phase 0
  draft said `POST` endpoints accept an `Idempotency-Key` header; no
  route or middleware reads it, so sending one is silently ignored and
  replaying a create still creates a second resource. Do not rely on it
  until it is built (it is not in any phase's scope yet).
- **Webhook idempotency:** §12. Provider event IDs are stored and
  checked before processing; a duplicate delivery returns `200`
  with `{ "success": true, "data": { "duplicate": true } }` and creates
  nothing.
- **Import idempotency:** `externalOrderId` (per workspace + store) is
  the order-import idempotency key (§8, `PRODUCT_REQUIREMENTS.md` §6.7).

### 1.7 Rate limiting

Implemented in `apps/server/src/middleware/rateLimit.js`; limits are
env-tunable (`RATE_LIMIT_*` in `.env.example`). The defaults below are
the implemented values — the Phase 0 draft's "300/min" and "5 failed
attempts" were never the code.

| Scope | Limit (default) | Response |
|---|---|---|
| Auth (`/auth/login`, `/auth/register`, `/auth/forgot-password`, `/auth/reset-password`) | 20 requests / IP+email / 15 min (`RATE_LIMIT_AUTH_MAX=20`, window 15 min; keyed by IP + login/reset email, so one attacker's failures do not lock out others sharing an IP) | `429 RATE_LIMITED`, `Retry-After` header |
| Authenticated API (per IP) | 300 requests / 15 min (`RATE_LIMIT_API_MAX=300`, window 15 min) — **not** per minute | `429 RATE_LIMITED` |
| Webhooks (per IP) | 600 requests / 1 min (`RATE_LIMIT_WEBHOOK_MAX=600`) | `429 RATE_LIMITED` |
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
| POST | `/auth/revoke-all` | Auth | — | `{ "revokedCount": n }`, clears cookies | Revokes **all** sessions **including** the current one (task 1.4) — the caller is logged out everywhere. |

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
| 429 | `AI_LIMIT_EXCEEDED` | AI monthly call or cost cap reached (§12.4) or the plan's AI call limit reached (§12.5); a `limited` usage row is recorded |
| 422 | `AI_DISABLED` | AI features are disabled for this workspace (§12.4) |
| 422 | `CONSENT_REQUIRED` | WhatsApp send attempted without `granted` consent (§12.2) |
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
| GET | `/carriers` | FINANCE_READ | — | `{ carriers: [{ id, name, carrierId, carrierName, code, adapter, status, source, orderCount, payoutCount }] }` | **Phase 3 + Phase 4:** merges Carrier config rows (source `carrier`) with the Phase 3 payout/order-derived carriers (sources `payout` / `order`). A carrier known only by name has `carrierId: null` and `id: 'name:<name>'`. The labelled Mock Carrier appears once a mock Carrier row exists; an empty workspace returns `[]`. |
| GET | `/carriers/:id` | FINANCE_READ | — | `{ carrier }` | **Phase 4:** the Carrier model exists now (the Phase 3 "no Carrier model" note is superseded). |
| POST | `/carriers` | Owner, Admin | `{ name, code, status?, config?, settlementDelayDays?, codFeeMinor?, returnFeeMinor?, integrationId? }` | `{ carrier }` (`201`) | **Phase 4.** `code` is lowercase (`mock` for the test carrier). |
| PATCH | `/carriers/:id` | Owner, Admin | `{ name?, status?, config?, settlementDelayDays?, codFeeMinor?, returnFeeMinor? }` | `{ carrier }` | **Phase 4.** |
| POST | `/shipments` | Operator+ | `{ orderId, carrierId? }` | `{ shipment, order }` (`201`) | Creates the shipment via the carrier adapter; moves order `ready_to_ship → shipped` in the same operation; writes an OrderEvent. `carrierId` is optional — with no carrier the server uses the mock carrier (auto-created). If the carrier call fails, no shipment and no status change (`502 PROVIDER_ERROR`). |
| GET | `/shipments` | Member | `?page&limit&status&carrierId&startDate&endDate&search` | `{ shipments: [...] }` | `search` matches tracking / shipment / order number server-side; `startDate`/`endDate` filter `createdAt` (end day inclusive). |
| GET | `/shipments/:id` | Member | — | `{ shipment, events: [...] }` | `events` is the shipment's tracking timeline from its OrderEvents (`shipment_created` / `shipment_updated`). |
| GET | `/shipments/track/:trackingNumber` | Member | — | `{ shipment, events }` | **Implemented as an authenticated, workspace-scoped Member route** — the public link-token variant in the draft is not built (§16). |
| POST | `/shipments/:id/cancel` | Manager+ | `{ reason }` | `{ shipment, order }` | Cancels via the carrier adapter; order returns to `ready_to_ship` only if the carrier confirms cancellation. |
| POST | `/shipments/:id/sync` | Operator+ | — | `{ shipment }` | Pulls the latest tracking state from the carrier adapter (manual refresh). |

**Shipment resource shape:**

```json
{ "id": "shp_01…", "orderId": "ord_01…", "orderNumber": "CCO-000123",
  "carrierId": "car_01…", "carrierName": "Mock Carrier",
  "trackingNumber": "MOCK-000123", "status": "in_transit",
  "codAmountMinor": 24900, "currency": "MAD", "labelUrl": null,
  "events": [ { "status": "picked_up", "label": "Picked up", "at": "2026-12-09T12:00:00.000Z" } ],
  "createdAt": "2026-12-09T11:00:00.000Z" }
```

### 9.2 Returns

**Phase 5 — implemented.** Base: `/api/v1/returns`. Roles: Manager+
(`RETURNS_MANAGE` / `RETURNS_READ`). Full return/exchange workflow;
this module **supersedes** the Phase 3 finance-only endpoint `POST
/finance/returns/:orderId` (§10.3, kept working for backwards
compatibility). Both share `financeService.recordReturn`, so the finance
effect is applied exactly once per order however the return was
recorded. There is **no `resolve` endpoint and no
disposition/resolution concept** — the draft §9.2 `resolve` flow was
never implemented.

Flow: `requested → approved → received / restocked → exchanged /
refunded` (or `requested`/`approved` → `rejected`). Restock is
requested at creation (`restock`, default `true`) and applied at
**receive** — only when approved and `restock=true` — via
`StockMovement` reason `return_restock`. Refund/exchange apply the
finance effect exactly once (`Return.financeApplied` + ledger
idempotency keys); the order becomes `returned` only then. The order
stays `delivered` while the return is requested/approved/received.

| Method | Path | Auth / Role | Request body / query | Response `data` | Notes |
|---|---|---|---|---|---|
| GET | `/returns` | Manager+ | `?page&limit&status&reason&orderId` | `{ returns: [...] }` | `status` ∈ `requested, approved, received, restocked, exchanged, refunded, rejected`. |
| POST | `/returns` | Manager+ | `{ orderId, reason, items?: [{ variantId, productId?, quantity }], restock?, returnShippingMinor?, notes? }` | `{ return: {...} }` (`201`) | Order must be `delivered` — or already `returned` with no active Return; otherwise `422`. One active Return per order (`409` on a second). Items default to every not-yet-returned line. `reason` ∈ `damaged, wrong_item, size_fit, customer_refused, other`. |
| GET | `/returns/:id` | Manager+ | — | `{ return: {...} }` | Includes `history`, `financeApplied`, `replacementOrderId`. |
| POST | `/returns/:id/approve` | Manager+ | — | `{ return: {...} }` | `requested` → `approved`. |
| POST | `/returns/:id/reject` | Manager+ | `{ notes? }` | `{ return: {...} }` | `requested`/`approved` → `rejected`. Terminal. |
| POST | `/returns/:id/receive` | Manager+ | `{ notes? }` | `{ return: {...} }` | `approved` → `restocked` (restock=true) or `received` (restock=false). Restores variant stock. |
| POST | `/returns/:id/refund` | Manager+ | — | `{ return: {...} }` | `received`/`restocked` → `refunded`. Applies the finance effect exactly once; order → `returned`. A second call is `422`. |
| POST | `/returns/:id/exchange` | Manager+ | — | `{ return: {...}, replacementOrder }` | `received`/`restocked` → `exchanged`. Same finance effect as a refund, then creates the replacement order from the return items (no body). |

**Return resource shape:**

```json
{ "id": "ret_01…", "workspaceId": "ws_01…", "orderId": "ord_01…",
  "reason": "damaged", "status": "restocked",
  "items": [{ "variantId": "var_01…", "productId": "prd_01…", "quantity": 1 }],
  "restock": true, "returnShippingMinor": 1500, "notes": "",
  "financeApplied": false, "replacementOrderId": null,
  "history": [{ "status": "requested", "at": "2026-12-10T10:00:00.000Z" }],
  "createdAt": "2026-12-10T10:00:00.000Z" }
```

---

## 10. Finance

Base: `/api/v1/finance`. All money in centimes. All reports state their
`basis` (`delivered` — profit is computed on delivered revenue; settled
revenue is reported separately and never mixed into profit) and their
period — a profit figure without a basis is not returned by these
endpoints.

**Roles (implemented):** finance reads use `FINANCE_READ`
(Owner/Admin/Manager/Viewer; Operator gets `403`) — not "Manager+" as
the tables below originally said. Expense creation uses
`FINANCE_MANAGE` (Owner/Admin/Manager). Payout creation, payout
import and payout updates are **Owner/Admin only** (settling money is
the highest-risk finance action). Finance settings PATCH is Owner/Admin
only. The UI gates match: a Manager is never offered payout creation.

**Money keys:** summary fields are `*Minor` (`expectedCodMinor`,
`deliveredCodMinor`, `settledMinor`, `outstandingMinor`,
`overdueMinor`), never the bare names in the old §10.5 example.
There is no `settlementStatus` field anywhere: settlement is derived
from an order's `paymentStatus` (`settled` only after a matched
payout, `collected` while delivered COD waits for the carrier).

### 10.1 Expenses

| Method | Path | Auth / Role | Request body / query | Response `data` | Notes |
|---|---|---|---|---|---|
| GET | `/finance/expenses` | FINANCE_READ | `?page&limit&category&startDate&endDate` | `{ expenses: [...] }` | `category` ∈ `advertising, packaging, shipping, return_shipping, fees, rent, salaries, software, tools, other`. `category` and `type` are the same enum; either spelling is accepted on write. |
| POST | `/finance/expenses` | FINANCE_MANAGE | `{ date, category, amount, note?, campaignRef?, receiptFileId?, orderId? }` | `{ expense }` (`201`) | `amount` in centimes (or `amountMinor`). Advertising expenses feed the allocation in §10.4. Non-MAD `currency` is rejected, never silently treated as MAD. |
| GET | `/finance/expenses/:id` | FINANCE_READ | — | `{ expense }` | Expense carries both `amount` and `amountMinor` (same value). |
| PATCH | `/finance/expenses/:id` | Owner, Admin | `{ date?, category?, amount?, note? }` | `{ expense }` | Edits are logged; the original is preserved via a reversal ledger entry, not overwritten. A voided expense cannot be edited. |
| DELETE | `/finance/expenses/:id` | Owner, Admin | — | `{ "deleted": true }` | Creates a reversal ledger entry; the expense is voided, not erased. |

### 10.1b Finance settings

| Method | Path | Auth / Role | Request body / query | Response `data` | Notes |
|---|---|---|---|---|---|
| GET | `/finance/settings` | FINANCE_READ | — | `{ settings }` | Workspace finance defaults: `adsAllocation` (default `per_delivered_order`), `packagingMinor` (500), `outboundShippingMinor` (2500), `returnShippingMinor` (2500), `feeFlatMinor` (0), `feePercentageBps` (0). |
| PATCH | `/finance/settings` | Owner, Admin | `{ adsAllocation?, packagingMinor?, outboundShippingMinor?, returnShippingMinor?, feeFlatMinor?, feePercentageBps? }` | `{ settings }` | Change is audited (`finance.settings_changed`). |

### 10.2 Ledger

| Method | Path | Auth / Role | Request body / query | Response `data` | Notes |
|---|---|---|---|---|---|
| GET | `/finance/ledger` | FINANCE_READ | `?page&limit&type&orderId&startDate&endDate` | `{ entries: [...] }` | Append-only; no PATCH/DELETE endpoints exist by design. |
| GET | `/finance/ledger/export` | FINANCE_READ | Same filters + `format=csv` | CSV file download | For the accountant (PRD §9.7 F5). Logged. |

**Ledger entry shape (implemented):**

```json
{ "id": "led_01…", "orderId": "ord_01…", "payoutId": null,
  "type": "settled_cod", "amountMinor": 24900, "amount": 24900,
  "direction": "credit", "status": "posted", "currency": "MAD",
  "source": "carrier_payout", "reference": "PAY-2026-12-09-01",
  "createdAt": "2026-12-09T16:00:00.000Z" }
```

`type` ∈ `expected_cod, delivered_cod, settled_cod, product_cost,
shipping_cost, packaging_cost, return_shipping_cost, advertising_cost,
fee, other_expense, refund, adjustment`. Cost entries are negative,
revenue/settlement entries positive (DATABASE_SCHEMA §18.1).

### 10.3 COD reconciliation and carrier payouts

| Method | Path | Auth / Role | Request body / query | Response `data` | Notes |
|---|---|---|---|---|---|
| GET | `/finance/reconciliation` | FINANCE_READ | `?startDate&endDate&carrierId&carrierName&status` | See example §10.5 | Summary + outstanding + exceptions. Also available as `GET /reconciliation` (same summary) and `GET /reconciliation/exceptions`. Keys are `*Minor`. `overdueMinor` = delivered COD unsettled more than 7 days after `deliveredAt`. |
| GET | `/finance/carrier-payouts` | FINANCE_READ | `?page&limit&carrierId&carrierName&status&startDate&endDate` | `{ payouts: [...] }` | `status` ∈ `pending, received, disputed`. |
| POST | `/finance/carrier-payouts` | **Owner, Admin** | `{ carrierName, carrierId?, payoutReference, payoutDate, totalAmount, allocations: [{ orderId, amount }] }` | `{ payout }` (`201`) | `carrierName` (string) is required — there is no Carrier model in Phase 3; `carrierId` is an optional free-form string. Creates `settled_cod` entries; updates each order's `paymentStatus` (`collected → settled` when fully settled). Only delivered orders with `paymentStatus: collected` (or partially settled) can be allocated, never more than the outstanding balance. Sum of allocations must equal `totalAmount` or the call is rejected (`422`). `payoutReference` is unique per workspace (`409` on reuse). |
| GET | `/finance/carrier-payouts/:id` | FINANCE_READ | — | `{ payout, allocations: [{ orderId, orderNumber, amount, amountMinor, status }] }` | Payout also carries `totalAmount` (= `amountMinor`) and `lines`. |
| POST | `/finance/carrier-payouts/import` | **Owner, Admin** | Multipart `file` (CSV: payout reference, order number/tracking, amount) + `?carrierName&payoutDate` | `{ payouts, exceptions, matched, unmatched }` (`202`) | **Fallback reconciliation path** when a carrier has no API: a payout is imported from a file and matched the same way (PRD §15.1). Unmatched lines become exceptions. Lines for non-delivered orders or amounts above the outstanding balance are rejected per line, not silently settled. |
| PATCH | `/finance/carrier-payouts/:id` | Owner, Admin | `{ status: "received" \| "confirmed" \| "disputed", note? }` | `{ payout }` | `confirmed` is stored as `received`. Disputing a payout reverses the settlement (orders back to `collected`, reversal ledger entries); the payout record itself is never edited. |
| GET | `/finance/reconciliation/exceptions` | FINANCE_READ | `?page&limit` | `{ exceptions: [{ type, orderId, orderNumber, expected, settled, reason }] }` | Types: `unmatched_payout_line`, `short_paid`, `over_paid`, `overdue_unsettled`. Never auto-written off. |
| POST | `/finance/returns/:orderId` | FINANCE_MANAGE | `{ returnShippingCostMinor?, note? }` | `{ order }` | **Phase 3 return recording** (the full Returns module is Phase 5, §9.2; the bare order transition to `returned` is rejected). Sets the order `returned`, zeroes collected revenue, costs return shipping exactly once, and — if the order was already settled — reverses the settlement with explicit ledger entries; the original payout record is never edited. Already-returned orders are rejected. **Superseded in Phase 5 by `/api/v1/returns` (§9.2)** — kept working for backwards compatibility; both share `recordReturn`, so the finance effect is applied exactly once. |

### 10.4 Profit report

| Method | Path | Auth / Role | Request body / query | Response `data` | Notes |
|---|---|---|---|---|---|
| GET | `/finance/profit` | FINANCE_READ | `?startDate&endDate&storeId&city&carrierId&productId&adAllocationMode` | See example §10.6 | `adAllocationMode` overrides the workspace default for this report only; the mode used is returned in `meta`. `per_delivered` is accepted as an alias for `per_delivered_order`. Per-order rows are in `data.orders` and are never hidden: returned/cancelled rows show with 0 revenue and their cost breakdown. |
| GET | `/finance/profit/by-product` | FINANCE_READ | `?startDate&endDate` | `{ rows: [{ productId, name, deliveredOrders, returnedOrders, deliveredRevenue, returnRate, grossProfit, netProfit }] }` | Grouped by the order's first product. |
| GET | `/finance/profit/by-city` | FINANCE_READ | `?startDate&endDate` | `{ rows: [{ city, deliveredOrders, returnedOrders, deliveredRevenue, returnRate, grossProfit, netProfit }] }` | |
| GET | `/finance/profit/by-carrier` | FINANCE_READ | `?startDate&endDate` | `{ rows: [{ carrierId, name, deliveredOrders, returnedOrders, deliveredRevenue, returnRate, grossProfit, netProfit }] }` | No `deliveryRate` — rows carry `returnRate`. `name` is the payout's `carrierName` when one exists, else the raw `carrierId` (null for unassigned). |

### 10.5 Example — reconciliation summary

```json
// GET /api/v1/finance/reconciliation?startDate=2026-12-01&endDate=2026-12-09
{ "success": true,
  "data": {
    "period": { "startDate": "2026-12-01", "endDate": "2026-12-09", "timezone": "Africa/Casablanca" },
    "currency": "MAD",
    "expectedCodMinor": 1245000,
    "deliveredCodMinor": 1245000,
    "settledMinor": 996000,
    "outstandingMinor": 249000,
    "overdueMinor": 49800,
    "overdueThresholdDays": 7,
    "byCarrier": [
      { "carrierId": "car_01…", "carrierName": "Mock Carrier",
        "expectedCodMinor": 1245000, "deliveredCodMinor": 1245000,
        "settledMinor": 996000, "outstandingMinor": 249000 }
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
    "basis": "delivered",
    "deliveredOrders": 40, "returnedOrders": 6, "cancelledOrders": 8,
    "returnRate": 0.15,
    "revenue": { "delivered": 1245000, "settled": 996000, "expected": 249000, "totalDelivered": 1245000 },
    "costs": {
      "productCost": 360000, "packagingCost": 20000, "shippingCost": 120000,
      "returnShippingCost": 9000, "fees": 15000, "otherExpenses": 30000
    },
    "advertising": { "totalSpend": 100000, "allocationMode": "per_delivered_order",
      "allocated": 100000, "unallocated": 0 },
    "profit": { "grossProfit": 736000, "netProfit": 591000, "netMargin": 0.4747 },
    "perOrder": { "costPerDelivered": 12725, "avgNetProfitPerDelivered": 14775 },
    "breakdown": {
      "note": "Profit is computed on DELIVERED revenue (deliveredCodMinor). Settled revenue is reported separately; settled-basis net profit is breakdown.settledNetProfit.",
      "settledNetProfit": 342000,
      "expectedProfit": 249000,
      "rounding": "Integer centimes; half-up per line, then summed; ad-allocation remainder assigned to the largest order in the set.",
      "returnedRule": "Returned orders contribute 0 revenue; their product, packaging, outbound shipping and return shipping costs are counted exactly once as sunk costs (TESTING_STRATEGY fixture). Cancelled orders contribute 0 revenue and 0 cost except an ad share under per_order mode."
    },
    "orders": [ { "orderId": "…", "orderNumber": "CCO-000118", "status": "delivered",
      "revenue": 24900, "productCost": 9000, "packagingCost": 500,
      "outboundShippingCost": 2500, "returnShippingCost": 0, "fees": 0,
      "allocatedAds": 2500, "grossProfit": 12900, "netProfit": 10400 } ] },
  "meta": { "adAllocationMode": "per_delivered_order", "computedAt": "2026-12-09T16:00:00.000Z" },
  "error": null }
```

Formulas: PRD §9.4, as implemented. `grossProfit = delivered
revenue − product − packaging − outbound shipping − return shipping`
(fees are **not** in gross). `netProfit = grossProfit − allocated ad
spend − fees − other expenses`. `netMargin` is `null` (not `0`) when
delivered revenue is `0`. **Returned orders contribute `0` revenue and
their product, packaging, outbound shipping and return shipping costs
are counted exactly once as sunk costs** — this is the
TESTING_STRATEGY hand-computed fixture (net 6,300 centimes), which is
normative and overrides the earlier §10.6 note that returned orders
appear only in `returnShippingCost`. Cancelled orders contribute `0`
revenue and `0` product/shipping cost; their ad cost is included in
`advertising.allocated` only under the `per_order` mode. **Ad-allocation
remainder centimes go to the LARGEST order** in the set (largest
`totalMinor`; ties: earliest `createdAt`, then smallest `_id`), so
allocated sums exactly equal total spend — this differs from
SYSTEM_ARCHITECTURE §7.2 (remainder to the earliest order); see
DATABASE_SCHEMA Appendix E. Per-order costs use the order's snapshots
when set (> 0); delivered/returned orders fall back to the workspace
finance defaults (packaging 500, outbound 2500, return 2500) — a parcel
that was shipped definitely incurred packaging + outbound shipping.

---

## 11. Dashboard and analytics

Base: `/api/v1/analytics`, `/api/v1/dashboard`, `/api/v1/carriers`. All figures are computed
from real backend data (PRD §11.1); an empty workspace returns
`hasData: false` and empty series, never invented numbers. Periods
default to the last 30 days when no dates are given; the maximum range
is 366 days (`400` otherwise). All periods filter orders by `createdAt`,
so dashboard, analytics and profit-report figures reconcile. Roles are
`FINANCE_READ` (Owner/Admin/Manager/Viewer; Operator gets `403`) —
the table's original "Member"/"Manager+" labels are superseded; see
the Phase 3 note in §10.

| Method | Path | Auth / Role | Request body / query | Response `data` | Notes |
|---|---|---|---|---|---|
| GET | `/dashboard/overview` | FINANCE_READ | `?startDate&endDate` (default: last 30 days) | `{ period, currency, hasData, kpis, funnel, series, topProducts, byCity, byCarrier, queues }` | Single call for the dashboard. `kpis` uses exactly the field names the Dashboard page reads: `realisedProfit` (settled-basis net profit = profit-report `breakdown.settledNetProfit`), `expectedProfit` (delivered-but-unsettled profit = `breakdown.expectedProfit`), `outstandingCod`, `overdueCod` — plus aliases `deliveredProfit`/`netProfit` (delivered-basis net profit), `deliveredRevenue`, `settledRevenue`, `expectedRevenue`, `deliveredOrders`, `returnRate`, `collectionRate`, `netMargin`, `costPerDelivered`, `avgNetProfitPerDelivered`. `funnel`: counts per order status in the period. `series`: daily revenue series (same shape as `/analytics/revenue`). `queues`: confirmation queue size + oldest age, reconciliation exceptions count, low-stock count. |
| GET | `/analytics/orders` | FINANCE_READ | `?startDate&endDate&groupBy=day\|week\|month&storeId&city&carrierId` | `{ period, groupBy, series: [{ date, created, new, pendingConfirmation, confirmed, shipped, delivered, returned, cancelled, noAnswer }], totals }` | Buckets are by order `createdAt`; counts are by **current** status within the creation bucket. `shipped` counts shipped + in_transit + delivery_problem (in flight). Empty buckets are returned with zeros. |
| GET | `/analytics/revenue` | FINANCE_READ | Same + `basis=realised\|expected\|delivered` | `{ period, groupBy, basis, series: [{ date, deliveredRevenue, settledRevenue, expectedRevenue, netProfit }], totals, reportNetProfit }` | `basis` is accepted and echoed; the series always carries both settled and expected revenue plus delivered-basis net profit. Series `netProfit` sums per-order net profit in the bucket — workspace-level fee/other expenses not attributable to one order are excluded from the series (they are included in the aggregate profit report's `reportNetProfit`, which is authoritative). |
| GET | `/analytics/delivery-performance` | FINANCE_READ | `?startDate&endDate` | `{ period, avgDaysToDeliver, deliveredOrders, totalOrders, deliveryRate, returnRate, byCity: [...], byCarrier: [...] }` | `avgDaysToDeliver` = mean `deliveredAt − createdAt` in days (1 decimal, `null` when nothing delivered). Per-dimension rows carry `totalOrders`, `deliveryRate`, `avgDaysToDeliver`, `returnRate`, `deliveredRevenue`, `grossProfit`, `netProfit`. Carrier `name` is the payout's `carrierName` when one exists. |
| GET | `/analytics/customers` | FINANCE_READ | `?startDate&endDate` | `{ period, totalCustomers, repeatCustomers, repeatRate, topCustomers: [{ customerId, name, phone, city, totalOrders, deliveredOrders, deliveredRevenue, returnRate, firstOrderAt, lastOrderAt }] }` | Repeat = ≥ 2 orders in the period. Top 10 by delivered revenue. |
| GET | `/analytics/cohorts` | FINANCE_READ | `?startDate&endDate` | `{ period, currency, cohorts: [{ cohortMonth, customers, orders, deliveredOrders, returnedOrders, deliveredRevenueMinor, returnRate }] }` | **Phase 5 (§5.6).** Cohort month = month of the customer's first order ever. |
| GET | `/analytics/cities` | FINANCE_READ | `?startDate&endDate` | `{ period, currency, cities: [{ city, orders, deliveredOrders, returnedOrders, cancelledOrders, deliveredRevenueMinor, grossProfitMinor, netProfitMinor, returnRate }] }` | **Phase 5 (§5.6).** |
| GET | `/analytics/products` | FINANCE_READ | `?startDate&endDate` | `{ period, currency, products: [{ productId, name, orders, quantity, deliveredOrders, returnedOrders, deliveredRevenueMinor, deliveredQuantity }] }` | **Phase 5 (§5.6).** No profit split per product (shared costs are not split across lines) — deliberately no `netProfit`. |
| GET | `/analytics/carriers` | FINANCE_READ | `?startDate&endDate` | `{ period, currency, carriers: [{ carrierId, name, orders, deliveredOrders, returnedOrders, deliveredRevenueMinor, settledMinor, outstandingMinor, grossProfitMinor, netProfitMinor, returnRate }] }` | **Phase 5 (§5.6).** `name` is the payout's `carrierName` when one exists; unassigned orders group under `carrierId: null`. Distinct from `GET /carriers` (§9.1), which lists carrier configs. |
| POST | `/analytics/natural-language` | FINANCE_READ | `{ query }` | `{ query, understood: { intent, range, city?, status? }, answer, data }` | **Phase 5 (§5.6). Read-only.** Deterministic parser over real aggregates (not an LLM). Unparseable → `422 NL_QUERY_UNPARSEABLE`; any write/action request → `422 NL_QUERY_READ_ONLY`. |
| GET | `/carriers` | FINANCE_READ | — | `{ carriers: [{ id, name, carrierId, carrierName, source, orderCount, payoutCount }] }` | **Phase 3 shape — there is no Carrier model.** Carriers are the distinct carriers actually seen in this workspace's payouts and orders. A carrier known only by name has `carrierId: null` and `id: "name:<carrierName>"`; a carrier known only by an order `carrierId` has `name: null`. Never send `id` back as a payout `carrierId` — send `carrierId` only when it is set, and always send `carrierName`. Empty list (not an error) when none exist. |

---

## 12. Automation, integrations, webhooks, AI

### 12.1 Automation rules and runs

**Phase 5 — implemented.** Base: `/api/v1/automation`. Rules are
deterministic only: trigger + conditions (AND) + actions. **No action
changes order status or money** — `assign_member` and `change_status`
from the draft §12.1 were never implemented and are not offered.
Actions are flat objects (`{ type, templateName, templateLanguage,
params: [strings], title, note, dueHours, tag }`), not a nested
`params` object. Loop guard: depth > 3 stops the chain. Idempotency:
one run per rule + order + trigger event
(`ruleId:orderId:eventId`, unique index). Retries: `automation.run`
job, 3 attempts, then `dead`. See `docs/AUTOMATION_AND_AI.md` §1.

| Method | Path | Auth / Role | Request body / query | Response `data` | Notes |
|---|---|---|---|---|---|
| GET | `/automation/rules` | Manager+ | `?page&limit&enabled&trigger` | `{ rules: [...] }` | |
| POST | `/automation/rules` | Manager+ | `{ name, trigger, conditions: [{ field, operator, value }], actions: [{ type, templateName?, templateLanguage?, params?, title?, note?, dueHours?, tag? }], enabled? }` | `{ rule }` (`201`) | `trigger` ∈ `order_created, order_status_changed, order_delivered, order_no_answer, order_returned, order_high_value`. `order_high_value` also fires when `order_created`/`order_status_changed` and `totalMinor >= 50000` (500 MAD). Condition fields: `totalMinor, status, city, source, paymentStatus, shippingStatus, customerReturnRate, customerTotalOrders, customerDeliveredOrders, customerCancelledOrders, customerReturnedOrders, confirmationAttempts`. Operators: `eq, ne, gt, gte, lt, lte, contains, in, not_in`. `actions[].type` ∈ `send_whatsapp_template, create_task, send_internal_note, add_order_note, set_order_tag`. |
| POST | `/automation/rules/templates/seed` | Manager+ | — | `{ created: [rules], skipped: [{ templateKey, ruleId }], seeded }` (`201`) | Idempotent on `templateKey`; 3 starter templates, all disabled by default. See `AUTOMATION_AND_AI.md` §1.5. |
| GET | `/automation/rules/:id` | Manager+ | — | `{ rule }` | |
| PATCH | `/automation/rules/:id` | Manager+ | `{ name?, trigger?, conditions?, actions?, enabled? }` | `{ rule }` | |
| DELETE | `/automation/rules/:id` | Manager+ | — | `{ "deleted": true }` | Runs are kept for audit. |
| POST | `/automation/rules/:id/enable` | Manager+ | — | `{ rule }` | |
| POST | `/automation/rules/:id/disable` | Manager+ | — | `{ rule }` | |
| GET | `/automation/runs` | Manager+ | `?page&limit&ruleId&status&orderId` | `{ runs: [...] }` | `run`: `{ id, ruleId, triggerEvent, orderId, eventId, status, attempts, maxAttempts, depth, error, result: { actions: [{ type, status, ... }] }, idempotencyKey, createdAt }`. `status` ∈ `queued, running, succeeded, failed, dead`. |
| GET | `/automation/runs/:id` | Manager+ | — | `{ run }` | |
| GET | `/automation/tasks` | Operator+ | `?page&limit&status&orderId&ruleId` | `{ tasks: [...] }` | Follow-up tasks created by rules (or manually). `status` ∈ `open, done`. |
| POST | `/automation/tasks` | Operator+ | `{ orderId?, ruleId?, title, note?, dueAt?, dueHours? }` | `{ task }` (`201`) | |
| GET | `/automation/tasks/:id` | Operator+ | — | `{ task }` | |
| PATCH | `/automation/tasks/:id` | Operator+ | `{ status: "open"\|"done", title?, note?, dueAt? }` | `{ task }` | |

### 12.2 Integrations

Base: `/api/v1/integrations`. **Adapter-defined** (§11 intro): the
provider-specific `config` shape and the exact capabilities are defined
per adapter in `docs/SYSTEM_ARCHITECTURE.md` (Phase 1) once the provider
is chosen. No endpoint here claims a live provider connection until a
health check has succeeded against the real provider (or the labelled
mock). Setup, the webhook contract and the adapter authoring guide
live in `docs/INTEGRATION_SETUP.md`.

**Status enum (implemented, §16):** `not_connected /
pending_verification / connected / error` — the Phase 0 draft's
`not_configured / mock / connected / error` is superseded. A mock
integration is labelled by its `adapter: "mock"` field, not by status.
An integration is `connected` only after a health check passes.

**Provider keys:** `whatsapp`, `carrier:<code>` (e.g. `carrier:mock`),
`youcan`, `shopify`, `meta_capi`, `email`. One integration row per
workspace + provider (unique index); `carrier:<code>` resolves to the
workspace's single carrier integration and stores the code in
`config.carrierCode`.

| Method | Path | Auth / Role | Request body / query | Response `data` | Notes |
|---|---|---|---|---|---|
| GET | `/integrations` | Manager+ | — | `{ integrations: [{ id, provider, status, adapter, config, lastSyncAt, lastHealthCheckAt, lastError }] }` | Credentials are never returned. `adapter: "mock"` is always labelled. |
| POST | `/integrations` | Owner, Admin | `{ provider, name, adapter?, config?, credentials?, externalAccountId?, scopes? }` | `{ integration }` (`201`) | Creates in `pending_verification`; credentials encrypted at rest. `provider` ∈ `whatsapp, carrier, youcan, shopify, meta_capi, email, other`. |
| GET | `/integrations/:id` | Manager+ | — | `{ integration }` | |
| PATCH | `/integrations/:id` | Owner, Admin | `{ name?, adapter?, config?, credentials?, externalAccountId? }` | `{ integration }` | Replacing credentials resets status to `pending_verification`. |
| POST | `/integrations/:id/health-check` | Owner, Admin | — | `{ integration, health: { status, detail, error } }` | Runs the adapter health check now; `connected` only on pass. |
| POST | `/integrations/:id/disconnect` | Owner, Admin | — | `{ integration }` | Credentials are deleted, not just hidden. Status → `not_connected`. |
| POST | `/integrations/:provider/connect` | Owner, Admin | `{ config }` (**adapter-defined**, secrets encrypted at rest) | `{ integration, health }` | Upserts the provider's integration, then runs a health check; on failure returns `502 PROVIDER_ERROR` and stores `lastError` — the integration is *not* marked connected. `youcan` / `shopify` / `meta_capi` / `email` → `501 NOT_IMPLEMENTED` (interfaces/stub only, Phase 4). |
| POST | `/integrations/:provider/disconnect` | Owner, Admin | — | `{ integration }` | As `:id/disconnect`, addressed by provider key. |
| GET | `/integrations/:provider/health` | Manager+ | — | `{ status, lastSyncAt, lastError, detail }` | Honest health: the stored last-check result, never a cached "connected". A missing integration reports `status: "not_connected"`. |
| POST | `/integrations/:provider/sync` | Owner, Admin | `{ kind? }` | `{ job }` (`202`) | Requires a connected integration (otherwise `422`); enqueues an `integration.sync` job. Carrier sync refreshes every open shipment's tracking; WhatsApp sync counts local templates (the mock has no provider-side state to pull). |
| GET | `/integrations/:provider/logs` | Manager+ | `?page&limit` | `{ logs: [{ id, event, status, message, actorName, createdAt }], meta }` | Audit-derived per-provider log (integration lifecycle, WhatsApp sends/templates, carrier shipment events). No secrets, no full message bodies. |

**Connect `config` fields by provider** (secret fields are encrypted at
rest; the rest is non-secret config):

| Provider | `config` fields | Notes |
|---|---|---|
| `whatsapp` | `accessToken` (secret), `phoneNumberId`, `businessAccountId`, `appSecret` (secret, webhook verification) | Mock adapter by default; `meta_cloud` is selected only via the id-keyed create/update `adapter` field and has never been exercised against Meta (blocker). |
| `carrier:mock` | — (no credentials) | Connecting just runs the mock health check. |
| `carrier:sendit` | `publicKey` (secret), `secretKey` (secret), `webhookSecret` (secret, optional HMAC), `pickupCity`, `pickupDistrict`, `testMode` (boolean) | Sendit is the first live carrier (chosen 2026-12-10). `pickupCity`/`pickupDistrict` are non-secret config (the merchant's pickup address; the adapter does not consume them — Sendit collects from the pickup address registered in the merchant's Sendit account). Connect runs login + districts fetch; on success the districts sync job runs and the response includes `webhookUrl` (`/api/v1/webhooks/carriers/sendit?token=…`) — save that URL in the Sendit dashboard. The per-workspace webhook token is generated server-side and stored encrypted in credentials (never a connect field). The adapter has never been exercised against live Sendit (no merchant keys exist yet); all tests use mocked HTTP. See `docs/INTEGRATION_SETUP.md` for the Sendit contract. |
| `youcan` | `apiKey` (secret), `storeUrl` | Connect returns `501` — the adapter is an interface only. |
| `shopify` | `shopDomain`, `accessToken` (secret) | Connect returns `501` — the adapter is an interface only. |
| `meta_capi` | — | Connect returns `501` — prepared only. |

**Jobs observability** — base `/api/v1/jobs` (Owner/Admin/Manager,
`JOB_READ`):

| Method | Path | Auth / Role | Request body / query | Response `data` | Notes |
|---|---|---|---|---|---|
| GET | `/jobs` | Owner, Admin, Manager | `?page&limit&status&name` | `{ jobs: [{ id, name, status, attempts, maxAttempts, nextRunAt, lastError, result, idempotencyKey, driver, startedAt, completedAt, deadAt }], meta, driver }` | `status` ∈ `pending, running, completed, failed, dead`. `driver` is `in_process` (default) or `bullmq`. |
| GET | `/jobs/:id` | Owner, Admin, Manager | — | `{ job }` | Workspace-scoped; another workspace's job is `404`. |

Job names in Phase 4: `whatsapp.send`, `carrier.sync`,
`integration.sync`. Sendit adds `sendit.districts_sync` (refresh the
district/rate list; runs on connect and weekly, plus a manual trigger).
Retry policy: max 3 attempts, exponential
backoff, then `dead` (dead-letter, stays listable). There is NO
`POST /jobs/:id/retry` in Phase 4 — a failed send is re-run by
sending again, not by reviving the dead job.

**Sendit (provider `carrier:sendit`) — adapter-defined endpoints:**

| Method | Path | Auth / Role | Request body / query | Response `data` | Notes |
|---|---|---|---|---|---|
| GET | `/carriers/sendit/districts` | Operator+ | `?page&limit&city&search` | `{ districts: [{ districtId, name, nameAr, city, rateMinor, deliveryDaysMin, deliveryDaysMax, isNeighbourhood, syncedAt }], meta }` | The synced district/rate list — the source of truth for rates. No hardcoded tariff exists anywhere. |
| GET | `/carriers/sendit/rates` | Operator+ | `?districtId` \\| `?districtName` \\| `?city` | `{ rate: { districtId, name, city, rateMinor, deliveryDaysMin, deliveryDaysMax, syncedAt } }` | Used by shipping pricing. A city resolves only when it matches exactly one district. |
| POST | `/carriers/sendit/districts/sync` | Owner, Admin | — | `{ job }` (`202`) | Enqueues `sendit.districts_sync`. Also runs automatically on a passing health check when the list is missing or older than 7 days, and via `POST /integrations/carrier:sendit/sync` with `{ kind: "districts" }`. |
| POST | `/carriers/sendit/test-parcel` | Owner, Admin | `{ districtId \\| districtName \\| city, neighbourhood?, phone, address? }` | `{ testParcel: { code, trackingNumber, status, amountMinor: 100, isTest: true } }` (`201`) | The 1 MAD test parcel ("TEST — NE PAS RAMASSER", not for pickup — the recipient name is fixed server-side, there is no `name` field). Creates NO shipment, NO order change and NO ledger entry. |
| GET | `/carriers/sendit/webhook-url` | Owner, Admin | — | `{ webhookUrl }` | Absolute webhook URL with the per-workspace `?token=…` — save it in the Sendit dashboard. The token is stored encrypted and never appears in integration responses. |
| POST | `/shipments` | Operator+ | `{ orderId, carrierId?, districtId?, districtName?, neighbourhood? }` | `{ shipment, order }` (`201`) | For Sendit the district is required per parcel (explicit `districtId`/`districtName`, else a unique city match); a neighbourhood is required in Casablanca/Mohammedia. COD above 5,000 MAD → `422 SENDIT_COD_CAP_EXCEEDED` (never split). A retry after a lost response returns the existing parcel (same code, no duplicate). `shipment.isTest` is `true` when the integration has `testMode` on — test parcels never enter finance. `shipment.shippingCostMinor` is `null` when Sendit reported no cost and no synced rate exists (distinct from a real `0`). |
| GET | `/shipments/:id/label` | Operator+ | — | PDF bytes (`application/pdf`) or `{ label: { labelUrl } }` | Sendit label (`GET /deliveries/getlabels`). Other carriers → `501`. |
| POST | `/finance/carrier-payouts/import/sendit` | Owner, Admin | multipart `file` (CSV) + `?payoutDate=` | `{ payouts, exceptions, matched, unmatched }` (`202`) | Remittance-statement import. Sendit has NO settlement API — this CSV is the settlement source. Lines match by delivery code or order reference and settle exactly like a manual CarrierPayout: partial/full/double-settle lines are rejected as exceptions. Test-parcel lines are rejected (`test_parcel`) and never settled. Columns: `deliveryCode|code|trackingNumber`, `orderReference|orderNumber`, `amountMinor|amount_mad`, `payoutReference`. |

**WhatsApp (provider `whatsapp`) — adapter-defined endpoints:**

| Method | Path | Auth / Role | Request body / query | Response `data` | Notes |
|---|---|---|---|---|---|
| GET | `/integrations/whatsapp/templates` | Manager+ | — | `{ templates: [{ name, language, status, category }] }` | Templates are provider-approved; the list comes from the provider (or the mock's documented set). |
| POST | `/integrations/whatsapp/templates` | Manager+ | `{ name, language, category, body, variables? }` | `{ template }` (`201`) | Submits a template for approval; status `pending` until the provider approves. |
| POST | `/integrations/whatsapp/send` | Operator+ | `{ customerId \| phone, template, language, params: [] }` | `{ message, jobId }` (`202`) | Checks consent first: `optedOut` → `422` with `code: "CONSENT_REQUIRED"` and no send. Requires a `connected` WhatsApp integration (otherwise `422`). Queued as a background job (`whatsapp.send`); the message keeps its `customerId`/`orderId` so a failed send never loses its order context. |
| GET | `/integrations/whatsapp/messages` | Manager+ | `?page&limit&customerId&status` | `{ messages: [{ id, customerId, template, status, cost?, sentAt }] }` | `status` ∈ `queued, sent, delivered, read, failed`. `cost` only when the provider reports it (PRD §12.3). |

### 12.3 Webhooks (inbound)

Base: `/api/v1/webhooks`. **No cookie/Bearer auth** — authentication is
the provider's signature, verified before any processing. Rate-limited
(§1.7). Every webhook handler is idempotent (§1.6).

| Method | Path | Auth | Request body | Response | Notes |
|---|---|---|---|---|---|
| POST | `/webhooks/carriers/:carrierCode` | Carrier signature (provider-defined header) | Provider payload (**adapter-defined** — parsed by the carrier adapter) | `200 { "success": true, "data": { "processed": true, "duplicate": false } }` | Verifies signature where the carrier supports it; unverifiable → `401`, logged, not processed. Updates `shippingStatus`/order `status` through the transition table; duplicate delivery (same carrier event id) → `duplicate: true`, no second OrderEvent. Unknown tracking number → `200` with `data.processed: false` + a logged warning (carriers retry on non-2xx; a `404` would cause a retry storm). Sendit authenticates by the token in the webhook URL (`?token=…`, per-workspace, stored encrypted) instead of an HMAC signature; the French statuses it reports (`Livré`, `Annulé`, `Non joignable`, `Refusé`, …) are mapped by the adapter. |
| POST | `/webhooks/whatsapp` | WhatsApp signature (`X-Hub-Signature-256`) | Meta webhook payload (**adapter-defined**) | `200` | Verifies signature; updates `Message.status` (`sent/delivered/read/failed`); handles opt-out replies by setting `whatsappOptIn: opted_out`. `GET /webhooks/whatsapp` handles the Meta verification challenge (`hub.mode=subscribe`, `hub.verify_token`) — the verify token is env-configured, never in code. |
| POST | `/webhooks/stores/:storeId` | — | — | — | **Not implemented in Phases 1–6.** YouCan/Shopify order webhooks have no route (the draft's "adapter-defined" row described an intention, not code). A POST here is `404`. |
| POST | `/webhooks/meta-capi` | — | — | `501 NOT_IMPLEMENTED` | Reserved. Returns honest `501` until the Meta Conversions API integration is built (PRD §12.2). |

**Webhook security rules (all providers):**

- Raw body is preserved for signature verification (JSON parsing happens
  after verification).
- A webhook that fails signature verification is never retried internally
  and never processed; the rejection is logged with provider + timestamp,
  without the payload's secrets.
- **No-secret fallback (dev only):** if no webhook secret is configured
  anywhere — no `WHATSAPP_APP_SECRET` / `CARRIER_WEBHOOK_SECRET` env var
  and no stored app secret — the webhook is accepted WITHOUT verification
  and a warning is logged. This exists so the mock adapters work in
  development with no setup. In production a secret MUST be configured:
  without one, anyone can forge deliveries. The forged-signature tests
  (Phase 4) only pass with a secret configured.
- Processing failures (e.g. DB unavailable) return `500` so the provider
  retries; successful-but-duplicate deliveries return `200`.

### 12.4 AI Gateway

**Phase 5 — implemented.** Base: `/api/v1/ai`. All calls go through
the gateway (`services/ai/gateway.js`); no business code calls an LLM
provider directly. Every response carries `mode` (`deterministic` |
`mock`) and `provider` (`deterministic` | `mock_llm`). **Providers in
this phase are `deterministic` (rule-based, cost 0) and `mock_llm`
(canned `[MOCK]` templates, fixed mock rates) only — no real LLM is
configured.** Limits are enforced *before* the provider is called;
exceeding one is `429 AI_LIMIT_EXCEEDED` (and a `limited` usage row is
recorded) — the limit blocks, it does not fall back to deterministic.
AI output never executes a financial or operational action. Cost is
integer centimes. See `docs/AUTOMATION_AND_AI.md` §3/§5. There is no
`GET /ai/insights`, no `POST /ai/ask`, and no `GET /ai/recommendations`
— those draft §12.4 names were never implemented.

| Method | Path | Auth / Role | Request body / query | Response `data` | Notes |
|---|---|---|---|---|---|
| GET | `/ai/settings` | Manager+ (read) | — | `{ settings: { provider, enabled, monthlyLimitMinor, monthlyCallLimit } }` | Limits in centimes / calls; `null` = no cap. |
| PATCH | `/ai/settings` | Owner, Admin, Manager | `{ provider?, enabled?, monthlyLimitMinor?, monthlyCallLimit? }` | `{ settings }` | `provider` ∈ `deterministic, mock_llm`. Audited. |
| GET | `/ai/usage` | Owner, Admin | `?page&limit&feature&provider&status` | `{ usage: [{ id, provider, model, feature, tokensIn, tokensOut, costMinor, status, createdAt }], month: { month, calls, costMinor } }` | `status` ∈ `completed, failed, limited`. `costMinor` is integer centimes. |
| POST | `/ai/suggest-message` | Manager+ (AI_READ) | `{ orderId, tone? }` | `{ message, tone, orderId, orderNumber, provider, mode, model, usage, feature }` | A **draft** for the agent to edit/send; `tone` ∈ `friendly, formal, brief`. Sending still requires the WhatsApp send endpoint + consent check. AI never sends a message itself. |
| POST | `/ai/order-risk` | Manager+ (AI_READ) | `{ orderId }` | `{ orderId, orderNumber, riskScore, level, reasons, provider, mode, model, usage, feature }` | Rule-based 0–100 score from real customer/order history; mock returns a canned 50/medium. |
| POST | `/ai/summary` | Manager+ (AI_READ) | `{ startDate?, endDate? }` | `{ period, summary, data, provider, mode, model, usage, feature }` | Operational summary from real aggregates for the period. |
| POST | `/ai/explain-performance` | Manager+ (AI_READ) | `{ startDate?, endDate? }` | `{ period, explanation, data, provider, mode, model, usage, feature }` | Performance explanation from real aggregates for the period. |

Natural-language analytics is **not** an AI endpoint: it is `POST
/analytics/natural-language` (§11).

### 12.5 Subscriptions and billing

**Phase 6 §6.6 — implemented, manual provider only.** Base:
`/api/v1/billing`. There is **no billing/payment provider**: no Stripe
(or Moroccan provider) account, no keys, no checkout, no billing
webhook, no card is ever charged. `provider` is the placeholder value
`'manual'` — the workspace Owner changes the plan in the app (or asks
an admin to), and no payment is collected. Every plan response carries
`priceMinor: null` and `paymentConfigured: false`, and every plan is
labelled `paymentStatus: 'payment_not_configured'`. **Do not present
any plan as paid until a real provider is connected and prices are set
by Waha.** Plan names and limits are **provisional**
(`DATABASE_SCHEMA.md` §20); the free-plan numbers below come from
that schema, the paid tiers are the same shape scaled up.

**Roles:** billing reads are Owner/Admin (`billing:read`); plan
changes are Owner-only (`billing:manage`) — changing the plan is a
money decision. Plan changes are audited (`billing.plan_changed`) and
create a NEW subscription row, cancelling the previous one (history is
kept). A downgrade never deletes data: existing orders, members and
stores stay readable; only new creates past the new plan's limits are
blocked.

**Limits are enforced in the services, never only in the UI** — a
direct API call past a limit fails with the documented envelope:
- Orders: `ordersService.createOrder` → `403 SUBSCRIPTION_LIMIT`
  (covers direct creates, CSV imports and exchange replacement orders,
  which all create through the same function).
- Seats: `workspaceService.inviteMember` → `403 SUBSCRIPTION_LIMIT`
  (seats in use = active members + pending invitations).
- AI: `ai/gateway.complete` → `429 AI_LIMIT_EXCEEDED` (the plan's
  monthly AI call limit is the outer bound, checked before the
  workspace's own AI-settings caps; a `limited` usage row is recorded).
- WhatsApp / stores: `billingService.checkWhatsappLimit` /
  `checkStoreLimit` are implemented and unit-tested but **not yet wired**
  into the send / store-create paths (see §18) — a known pre-launch gap.

Usage is computed from the real collections for the current UTC
calendar month (orders, members + pending invitations, stores, AIUsage
rows, outbound Messages) — no counter collection that can drift.

| Method | Path | Auth / Role | Request body / query | Response `data` | Notes |
|---|---|---|---|---|---|
| GET | `/billing/subscription` | Owner, Admin | — | `{ subscription: { id, workspaceId, plan, status, trialEndsAt, currentPeriodStart, currentPeriodEnd, limits, provider: "manual", paymentConfigured: false, priceMinor: null, usage } }` | Auto-creates the free plan on first read. `usage`: `{ month, orders, seats, members, pendingInvites, stores, aiCalls, whatsappMessages }` for the current month. `currentPeriodStart/End` are the current UTC calendar month. |
| GET | `/billing/plans` | Owner, Admin | — | `{ plans: [{ id, name, priceMinor: null, currency: "MAD", paymentConfigured: false, paymentStatus: "payment_not_configured", limits }] }` | Provisional limits: free 100 orders / 3 seats / 1 store / 0 AI / 0 WhatsApp per month; starter 500 / 5 / 3 / 100 / 500; growth 2000 / 10 / 5 / 500 / 2000; scale 10000 / 25 / 10 / 2000 / 10000. |
| POST | `/billing/subscription/change-plan` | **Owner** | `{ planId }` (`free, starter, growth, scale`) | `{ subscription }` | Manual plan change, no payment collected. Same-plan call is a no-op (200, no duplicate row). Downgrade never deletes data. |
| GET | `/billing/usage` | Owner, Admin | `?startDate&endDate` (YYYY-MM-DD, optional) | `{ usage: { orders, seats, stores, whatsappMessages, aiCalls, period }, limits, plan }` | Without dates: the current month. With dates: orders/AI/WhatsApp counted inside the range; seats/stores are always the current point-in-time counts. |
| GET | `/billing/invoices` | Owner, Admin | `?page&limit` | `{ invoices: [] }` | Empty until a billing provider is connected; returns `[]` honestly, not fake invoices. |

**Subscription resource shape:**

```json
{ "id": "sub_01…", "workspaceId": "ws_01…", "plan": "free",
  "status": "trialing", "trialEndsAt": null,
  "currentPeriodStart": "2026-12-01T00:00:00.000Z",
  "currentPeriodEnd": "2027-01-01T00:00:00.000Z",
  "limits": { "maxOrdersPerMonth": 100, "maxTeamMembers": 3,
    "maxStores": 1, "maxAiCallsPerMonth": 0,
    "maxWhatsappMessagesPerMonth": 0 },
  "provider": "manual", "paymentConfigured": false, "priceMinor": null,
  "usage": { "month": "2026-12", "orders": 12, "seats": 2,
    "members": 2, "pendingInvites": 0, "stores": 1, "aiCalls": 0,
    "whatsappMessages": 0 },
  "createdAt": "2026-12-10T10:00:00.000Z" }
```

**Pilot feedback** (Phase 6 §6.7) — base `/api/v1/pilot-feedback`.
Real submissions only; nothing is seeded or invented.

| Method | Path | Auth / Role | Request body / query | Response `data` | Notes |
|---|---|---|---|---|---|
| POST | `/pilot-feedback` | Member (any role) | `{ category?, rating?, message, page? }` — `category` ∈ `bug, feature, usability, pricing, other`; `rating` 1–5 or null | `{ feedback }` (`201`) | `message` required (max 5000 chars). Stored per workspace with the submitter. |
| GET | `/pilot-feedback` | Owner, Admin | `?page&limit&status&category` | `{ feedback: [...] }`, `meta` | `status` ∈ `new, reviewed, resolved`. |
| GET | `/pilot-feedback/:id` | Owner, Admin | — | `{ feedback }` | Workspace-scoped; another workspace's row is `404`. |
| PATCH | `/pilot-feedback/:id` | Owner, Admin | `{ status }` | `{ feedback }` | Triage; sets `reviewedBy`/`reviewedAt`. |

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
| POST | `/files/upload` | — | — | — | **Not implemented in Phases 1–6.** No file-upload route exists (no S3-compatible storage is configured); a POST here is `404`. Receipt/label uploads are not in any phase's scope yet. |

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

---

## 16. Phase 4 implementation notes (2026-12-10)

What Phase 4 actually built (backend only; no frontend in this phase).
The schema stays normative; these are recorded deviations, not silent edits.

- **New endpoints (all under `/api/v1`, standard envelope, Zod-validated,
  workspace-scoped, roles enforced):**
  - Integrations: `GET /integrations`, `POST /integrations`,
    `GET/PATCH /integrations/:id`, `POST /integrations/:id/health-check`,
    `POST /integrations/:id/disconnect`.
  - WhatsApp: `GET/POST /integrations/whatsapp/templates`,
    `POST /integrations/whatsapp/send` (202, queued as a job),
    `GET /integrations/whatsapp/messages`.
  - Shipments: `POST /shipments`, `GET /shipments`, `GET /shipments/:id`,
    `GET /shipments/track/:trackingNumber` (auth-required, workspace-scoped —
    the public link-token variant from §9.1 is not built),
    `POST /shipments/:id/cancel` (Manager+), `POST /shipments/:id/sync`.
  - Carriers: `POST /carriers`, `GET /carriers/:id`, `PATCH /carriers/:id`
    (Owner/Admin for writes); `GET /carriers` now merges Carrier config
    rows + the Phase 3 payout/order-derived carriers; the labelled Mock
    Carrier appears once a mock Carrier row exists (an empty workspace
    still returns `[]`, per the Phase 3 contract).
  - Jobs: `GET /jobs`, `GET /jobs/:id` (Owner/Admin/Manager).
  - Webhooks (public, signature-verified): `GET/POST /webhooks/whatsapp`,
    `POST /webhooks/carriers/:provider` (only `mock` is accepted in
    Phase 4; any other provider → 401).
- **Integration status enum is `not_connected / pending_verification /
  connected / error`** (Phase 4 brief), not the Phase 0 draft's
  `connected/disconnected/error/pending` (§12.2's `not_configured/mock/
  connected/error` is likewise superseded). An integration is `connected`
  only after its health check passes.
- **Credentials:** AES-256-GCM, key from `INTEGRATION_ENCRYPTION_KEY`
  (or the Phase 0 alias `SECRETS_ENCRYPTION_KEY`); ciphertext is
  `select: false` and never serialised. The encryption key is optional
  in test (an ephemeral process key is used if unset) and required in
  production before any credential can be saved.
- **WhatsApp:** docs verified 2026-12-10 via web search — send is
  `POST https://graph.facebook.com/v27.0/<PHONE_NUMBER_ID>/messages`
  (Graph API v27.0, latest per Meta's changelog of 4 Nov 2026), template
  body `{ messaging_product, to, type: 'template', template: { name,
  language: { code }, components } }`; webhook signature is
  `X-Hub-Signature-256` (HMAC-SHA256 over the raw body, app secret) and
  the GET handshake echoes `hub.challenge` for a matching
  `hub.verify_token`. The mock adapter is the default (simulated cost
  50 centimes per template); the real `meta_cloud` adapter is implemented
  against those docs but has NEVER been exercised against Meta — no
  WhatsApp Business app, phone number, or token exists yet (blocker).
  Consent is checked before enqueue AND again by the job handler;
  a send without `granted` consent → `422 CONSENT_REQUIRED`.
- **First carrier:** mock only. Deterministic tracking
  `MOCK-<orderNumber>`, flat mock shipping cost 2500 centimes, webhook
  payload `{ eventId, trackingNumber, status, occurredAt?,
  codAmountMinor? }`. No live carrier was added: a search on 2026-12-10
  found no verifiable public sandbox/docs for Amana (Barid Al-Maghrib).
  Carrier choice remains an explicit blocker.
- **Jobs:** in-process queue is the default (JobRecord rows in MongoDB,
  exponential backoff, max 3 attempts, dead-letter status `dead`);
  BullMQ + Redis only when `QUEUE_DRIVER=bullmq` AND `REDIS_URL` are set
  (`bullmq` + `ioredis` added to `apps/server/package.json`).
- **Webhooks:** raw body preserved via the `express.json` `verify`
  callback; HMAC verified before parsing. Duplicate delivery →
  `200 { duplicate: true }`, no second OrderEvent/status change
  (WebhookEvent unique index on provider + workspace + eventId).
  A carrier delivery moves the order to `delivered`
  (`paymentStatus: 'collected'`) — it NEVER settles money; only an
  explicit CarrierPayout does. Unknown tracking → `200 processed: false`.
- **Documented deviation — shipment cancellation:** the lifecycle map has
  no `shipped/in_transit → ready_to_ship` transition, so cancelling a
  shipment restores the order to `ready_to_ship` with a direct status set
  + a `shipment_updated` OrderEvent (a reversal, not a forward
  transition). Carrier `cancelled` / `returned_to_sender` webhooks update
  `shippingStatus` + event only, never `order.status` (returns go through
  the Phase 5 Returns module).
- **New shared error:** `ApiError.notImplemented()` (501 NOT_IMPLEMENTED)
  added to `packages/shared/src/errors.js`; YouCan/Shopify adapters and
  the Meta Conversions API stub all throw it — no fake connected states.
- **New permissions:** `integrations:manage/read`, `shipments:manage/read`,
  `jobs:read`, `whatsapp:send` (see `packages/shared/src/permissions.js`).

### 16.1 QA reconciliation (2026-12-10)

What the QA/DOCS pass changed after the parallel backend + frontend
builds, and why. No live provider was involved; all verification used
mongodb-memory-server.

- **Provider-keyed routes added (the §12.2 contract the frontend was
  built against):** `POST /integrations/:provider/connect`,
  `POST /integrations/:provider/disconnect`, `GET
  /integrations/:provider/health`, `POST /integrations/:provider/sync`,
  `GET /integrations/:provider/logs` — alongside the id-keyed CRUD.
  Connect upserts the provider's integration and runs the health check
  (failure → `502 PROVIDER_ERROR`, never connected). Sync requires a
  connected integration (`422` otherwise) and enqueues an
  `integration.sync` job (`202 { job }`). Logs are audit-derived.
  `POST /:provider/disconnect` falls through to the id-keyed route
  when the key is a 24-hex ObjectId (same path shape).
- **Jobs are a real API:** `GET /jobs`, `GET /jobs/:id` (documented in
  §12.2 now) and wired into the Integrations page Jobs panel. No
  `POST /jobs/:id/retry` in Phase 4.
- **Shipments contract completed:** `GET /shipments/:id` and
  `GET /shipments/track/:trackingNumber` return `{ shipment, events }`
  (the timeline was missing); the list honours `?search` and
  `?startDate&endDate` (both were silently ignored); `POST /shipments`
  takes an optional `carrierId` (mock default). The frontend's
  `codAmount` rendering bug is fixed (`codAmountMinor`); the carrier
  filter and create form no longer send a `name:<name>` id.
- **Sparse-unique index bug (real, pre-existing):** a sparse unique
  index treats an explicit `null` as a value, so the second order
  without an `externalOrderId` in a workspace failed with `11000` —
  this flaked the Phase 3 reconciliation test in the QA baseline run
  (196/197). Fixed by converting the six null-defaulted unique sparse
  indexes to partial indexes (`{ field: { $type: 'string' } }`):
  Order.externalOrderId, Expense/LedgerEntry/JobRecord.idempotencyKey,
  Message.providerMessageId, Conversation.externalThreadId. Duplicate
  real values are still rejected. Old index names end `_sparse`; new
  ones end `_partial` — drop the old ones in any database that already
  has them (no production database exists yet).
- **Sync role:** §12.2's draft said Manager+ for sync; the implemented
  gate is Owner/Admin (`integrations:manage`), matching the §6.3 matrix
  ("Manage … integrations"). The doc table now says so.
- **Webhook no-secret fallback documented (§12.3):** with no secret
  configured anywhere, webhooks are accepted unverified (dev only).
  Production MUST configure `WHATSAPP_APP_SECRET` /
  `CARRIER_WEBHOOK_SECRET`.

---

## 17. Phase 5 implementation notes (2026-12-10)

What Phase 5 actually built, where it differs from the Phase 0 draft above.
- **Automation (§12.1):** implemented triggers are `order_created,
  order_status_changed, order_delivered, order_no_answer,
  order_returned, order_high_value` (the draft's `order_confirmed,
  order_shipped, payout_received` do not exist). Implemented actions
  are `send_whatsapp_template, create_task, send_internal_note,
  add_order_note, set_order_tag` (the draft's `assign_member,
  change_status, add_tag` do not exist — nothing here changes order
  status or money). Actions are flat objects, not `{ type, params }`.
  Runs carry `result: { actions: [...] }`, `attempts`/`maxAttempts`,
  `depth`, `eventId`, `idempotencyKey`; statuses are
  `queued/running/succeeded/failed/dead` (not `completed/success`).
  New: `POST /automation/rules/templates/seed` (idempotent, disabled
  by default), `POST /rules/:id/enable|disable`,
  `GET /automation/runs/:id`, `GET /automation/tasks/:id`.
- **Returns (§9.2):** implemented flow is `requested → approved →
  received/restocked → exchanged/refunded` (or rejected). There is no
  `resolve` endpoint, no disposition/resolution, no `returnNumber`,
  no `shipmentId`, no `exchangeOrderId` (it is `replacementOrderId`),
  no `currency`/`refundAmountMinor` on the Return. Only `delivered`
  orders (or already-`returned` with no active Return) can be
  returned — `in_transit`/`delivery_problem` are rejected with `422`,
  not `409`. Restock happens at `receive`, not at resolve.
  `POST /finance/returns/:orderId` is superseded but kept working;
  both share `recordReturn`.
- **AI Gateway (§12.4):** implemented endpoints are `POST
  /ai/suggest-message`, `POST /ai/order-risk`, `POST /ai/summary`,
  `POST /ai/explain-performance`, `GET/PATCH /ai/settings`, `GET
  /ai/usage`. There is no `GET /ai/insights`, `POST /ai/ask`, or `GET
  /ai/recommendations`. Providers are `deterministic` and `mock_llm`
  only. A limit breach is `429 AI_LIMIT_EXCEEDED` (the draft's
  "deterministic fallback on limit" was never implemented). Cost is
  integer centimes (`costMinor`); the draft's `totalCostEstimate` /
  `limit` / `remaining` usage shape does not exist — usage is
  `{ usage: [...], month: { month, calls, costMinor } }` plus
  `GET /ai/settings` for the limits.
- **Advanced analytics (§11):** new `GET /analytics/cohorts|cities|
  products|carriers` and `POST /analytics/natural-language`
  (read-only, `422` on unparseable/write requests). Products carry no
  profit split. NL is not an AI endpoint.
- **QA reconciliation (2026-12-10):** the frontend initially followed
  the draft doc while the backend followed the Phase 5 brief; QA
  reconciled to the single implemented contract above (backend wins
  where tested). Frontend fixes: trigger/action/condition enums and
  flat action objects; Returns page now uses
  approve/receive/reject/refund/exchange; AI services call the real
  endpoints; analytics use the real `/analytics/*` endpoints; AI
  usage reads `costMinor` (centimes) + settings. i18n parity: 1,091
  keys EN/FR/AR, 0 missing.
- **QA root-cause fix (2026-12-10):** the Phase 4 QA test
  `qa-phase4-reconciliation.test.js:151` (duplicate Expense
  idempotency key → `11000`) failed 242/243 in the baseline full run
  and 12/13 standalone — not a load flake. Root cause, proven by
  probe: Mongoose builds indexes once via `Model.init()` after
  connect, and `tests/helpers.js` `clearDb()` used `dropDatabase()`,
  which destroys the indexes while `$init` stays cached, so no test
  after the first `clearDb` ran with any unique index. Fix:
  `clearDb()` now deletes documents instead of dropping the database
  (indexes survive), and `startTestDb()` awaits every model's
  `$init`. A second latent bug surfaced by the fix: `User.email` and
  `Workspace.slug` declared `unique: true` on the field **and** a
  named unique index on the same keys, so the automatic index build
  rejected with "Index already exists with a different name:
  `email_1`" (previously swallowed); the redundant field-level flags
  were removed, keeping the named indexes. The same await was added
  to production boot (`src/config/db.js`, warn-and-continue on
  failure) so early requests cannot land before unique indexes exist.
  The test itself was not changed. Full suite after the fix: **243/243
  (25 files)**.

---

## 18. Phase 6 implementation notes — docs, billing, pilot (2026-12-10)

Tasks 6.5–6.8 only (security review, performance, Playwright E2E and
PDPA export/deletion are other workers' scope in Phase 6).

### 18.1 Reconciliation drift fixed in this pass (docs were wrong, code was right)

- **§1.6 — client `Idempotency-Key` does not exist.** No route or
  middleware reads it; replaying a create still creates a second
  resource. Only webhook idempotency (provider event IDs) and import
  idempotency (`externalOrderId`) are real.
- **§1.7 — rate limits were the draft's numbers, not the code's.**
  Implemented defaults: auth 20 requests / IP+email / 15 min (not "5
  failed attempts"); authenticated API 300 requests / **15 min** (not
  per minute); webhooks 600 / 1 min. All env-tunable (`RATE_LIMIT_*`).
- **§2 — `POST /auth/revoke-all` was missing from the table.** It
  exists (task 1.4): revokes ALL sessions including the current one,
  returns `{ revokedCount }`, clears cookies.
- **§3 — error codes missing from the table:** `AI_LIMIT_EXCEEDED`
  (429), `AI_DISABLED` (422), `CONSENT_REQUIRED` (422) are now listed.
- **§12.3 — `POST /webhooks/stores/:storeId` does not exist.** The
  draft row described an intention; a POST there is `404`. YouCan /
  Shopify order webhooks are not built.
- **§13 — `POST /files/upload` does not exist.** No route, no
  S3-compatible storage configured; a POST there is `404`.

### 18.2 Billing (§12.5)

Implemented per the rewritten §12.5: `Subscription` model
(`DATABASE_SCHEMA.md` §20), `services/billingService.js` (plan
definitions, usage, enforcement), `routes/v1/billing.js`, Billing page
(`apps/client/src/pages/Billing.jsx`, route `/billing`, Owner/Admin
nav). Limits enforced in services for orders, seats and AI — proven
by `tests/billing.test.js` (over-limit order create / member invite /
AI call). **WhatsApp and store limit checks exist as tested service
functions but are NOT wired into the send / store-create paths** —
a disclosed pre-launch gap (see `docs/LAUNCH_READINESS.md`).

### 18.3 Pilot feedback (§12.5, §6.7)

`POST/GET/PATCH /api/v1/pilot-feedback` + `PilotFeedback` model +
in-app form on the Billing page. Real submissions only; nothing is
seeded. Pilot recruitment itself is a blocker, not a deliverable —
see `docs/PILOT_ONBOARDING.md`.

### 18.4 What this pass did NOT change

No security-audit code, performance scripts, or Playwright tests were
touched (other Phase 6 workers own 6.1–6.4). No live deployment, no
billing provider, no carrier/WhatsApp/AI credentials were added.
