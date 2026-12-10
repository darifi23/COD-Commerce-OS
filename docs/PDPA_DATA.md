# PDPA — Data Export & Deletion (Morocco Law 09-08)

> **Not legal advice.** Morocco's Law 09-08 on the protection of personal
> data applies to COD Commerce OS and its merchants (see SECURITY.md
> "Privacy — Morocco PDPA"). A CNDP declaration/notification may be
> required depending on the processing — **that needs a Moroccan legal
> check before beta**. This document describes what the software does,
> not what the law requires of any particular merchant.
>
> Roles in Law 09-08 terms: the **merchant is the data controller** for
> their customers (they decide what customer data is collected and why);
> the **platform is a processor** (it stores and processes that data on
> the merchant's behalf). The workflows below are the processor's tools
> for the merchant's export/deletion duties.

## Endpoints (all backend-enforced)

Base: `/api/v1/pdpa`. Tenant scope comes from the `x-workspace-id`
header, verified by the same `workspaceScope` middleware as every other
tenant route — a member of workspace B gets `403` for workspace A, never
data. Roles are enforced server-side; UI hiding is not enforcement.

| Endpoint | Role | What it does |
|---|---|---|
| `GET /pdpa/export` | Owner / Admin | Full workspace export as a JSON download |
| `GET /pdpa/export/orders.csv` | Owner / Admin | Orders as CSV |
| `GET /pdpa/export/customers.csv` | Owner / Admin | Customers as CSV |
| `POST /pdpa/workspace/delete` `{ workspaceName }` | Owner only | Delete the whole workspace (see below) |
| `POST /pdpa/account/delete` `{ email }` | Authenticated user (own account) | Delete the user's account (see below) |

Every export writes an audit entry (`pdpa.export`, actor + counts).
Deletion is confirmed by re-typing an exact identifier (the workspace
name, or the account email) — a mistyped value is `400` and nothing is
deleted. There is no "delete" link that works on a single click.

## What is exported

`GET /pdpa/export` returns one JSON bundle (`format:
"cod-commerce-os-workspace-export/1"`):

- **Workspace**: id, name, slug, owner, status, currency, locale,
  timezone, settings (finance defaults, ads allocation, AI settings).
- **Members**: membership rows (role, status, joined date) with the
  member's user profile joined in (name, email, locale, timezone).
- **Customers**: full records incl. phones, addresses, consent status,
  notes, tags, and the denormalised metrics.
- **Products + variants**: names, SKUs, prices, costs, stock.
- **Orders + order events**: full order records (customer snapshot,
  items, money in integer centimes) and the append-only event history.
- **Finance**: expenses, ledger entries, carrier payouts, reconciliation
  state carried on the orders themselves.
- **Returns, shipments, carriers, stores, stock movements, import jobs.**
- **Messaging/logs**: conversations, messages, WhatsApp templates,
  webhook events, background job records.
- **Automation + AI**: rules, runs, tasks, AI usage/cost records.
- **Audit logs**: the workspace's own audit trail (without IP addresses).

**Never exported (secrets, even for the owner):** integration credential
ciphertexts/references, invite token hashes, user password hashes,
refresh tokens. If a future collection gains a secret field, it must be
stripped in `pdpaService.buildWorkspaceExport` before it can appear in
an export — exports are allow-listed by that stripping, not by accident.

The CSV exports reuse the existing order-export columns
(`ordersService.EXPORT_COLUMNS`) and a customer column set
(`id, firstName, lastName, phone, phoneSecondary, email, city, address,
whatsappConsent, tags, totalOrders, deliveredOrders,
totalDeliveredRevenueMinor, createdAt`).

## What is deleted — workspace deletion

`POST /pdpa/workspace/delete` (Owner only, exact workspace name
required) deletes, for that workspace only:

- Workspace record itself, all memberships, all pending invitations.
- Stores, products, variants, stock movements.
- Customers (all personal data: names, phones, addresses, notes).
- Orders and their events, returns, shipments.
- Expenses, ledger entries, carrier payouts.
- Messages, conversations, WhatsApp templates, integrations (including
  encrypted credentials), carriers.
- Automation rules/runs/tasks, AI usage records, job records, webhook
  events, import jobs.

**What is retained, and why:**

| Retained | Why | Form |
|---|---|---|
| Audit logs (`pdpa.deletion_requested`, `pdpa.deletion_completed`, and all earlier rows for the workspace) | Proof that the data existed and was deleted, and by whom — the deletion audit trail. Law 09-08 accountability; also the only way to answer "was this workspace deleted, and when?" afterwards. | **Anonymised at deletion time**: actor name/email → `[deleted]`, IP and user-agent → empty, before/after payloads → `{}`. The `pdpa.deletion_completed` row keeps only the deletion counts (collection names + numbers, no personal data). |
| Nothing else | — | — |

**Retention window:** anonymised audit logs are retained for **90 days**
after the deletion, then purged. The purge is an operational job
(`AuditLog.deleteMany({ workspaceId, createdAt: { $lt: <90 days> } })`
for workspaces that no longer exist); it is documented here and must be
scheduled before beta — it is not yet an automated job. Until it runs,
anonymised rows older than 90 days remain; they contain no personal data.

**User accounts are NOT deleted by a workspace deletion.** A user may
own other workspaces; deleting their account because one workspace was
deleted would destroy their other businesses. Account deletion is the
separate flow below.

**After deletion:** the membership is gone, so any further request with
that workspace id is `403` from `workspaceScope` (never data). The
owner's other workspaces are untouched.

## What is deleted — account deletion

`POST /pdpa/account/delete` (exact account email required) deletes the
requesting user's **own** account only:

1. Every workspace the user **owns** is deleted with the workspace
   routine above (same guarantees, same anonymised audit trail).
2. Their memberships in workspaces owned by others are removed; those
   workspaces and their data survive untouched.
3. Pending invitations addressed to their email are deleted.
4. All their sessions are revoked (refresh tokens marked revoked) and
   the auth cookies are cleared — the old cookies immediately return
   `401` (the auth middleware loads the user from the database).
5. The user record itself is deleted.
6. One platform-level audit row (`account.deleted`, no workspace) is
   written **anonymised** (`[deleted]` actor, no IP) as proof of the
   deletion.

Invitations the user *sent* to others are not deleted — they contain the
*invitees'* email addresses, not the deleter's data, and deleting them
would silently revoke other people's pending invites.

## Customer-level anonymisation (already existed, Phase 2)

Deleting a whole workspace is not the only erasure path. A single
customer can be anonymised without touching their orders (financial
records must stay reconcilable): `POST
/api/v1/customers/:id/anonymise` scrubs the customer record and every
order snapshot for that customer, and writes `customer.anonymised`.
See `customersService.anonymiseCustomer`.

## Retention policy (summary)

| Data | Retained until |
|---|---|
| Order / customer / finance data | As long as the merchant's workspace exists; deleted with it (above). Merchants should export before deleting — deletion is irreversible and there is no recovery path. |
| Anonymised audit logs of a deleted workspace | 90 days after deletion, then purged (ops job — see above). |
| Audit logs of a live workspace | Indefinitely while the workspace exists (append-only; no delete API). |
| Backups | Deletion removes personal data from the live database immediately. Backup copies age out with the backup retention window (hosting/Atlas policy — confirm the window before beta; it is not a code setting). |
| Deleted user accounts | No personal data retained; only the anonymised `account.deleted` audit row. |

## Tests

`apps/server/tests/pdpa.test.js` (8 tests): export contains only the
requesting workspace's data and no secrets, with an audit entry; B-member
and viewer get `403`; CSV exports are workspace-scoped; wrong
confirmation name/email is `400` and deletes nothing; owner deletion
removes personal data, anonymises the audit trail, and blocks further
access; non-owner cannot delete; account deletion removes the account,
its owned workspaces and sessions, and leaves other owners' workspaces
intact.

## What this does NOT do (honest limits)

- No self-service UI yet: the flows are API-only in Phase 6. A Settings
  page section (export button, delete confirmation) is a follow-up, not
  a hidden gap — the backend is the enforcement point either way.
- No automated 90-day audit purge job yet (see above).
- No backup-window enforcement in code — that is a hosting/Atlas
  setting to confirm before beta.
- No CNDP filing — legal, not software.
