# COD Commerce OS — Security

> Security is a Phase 1 deliverable and a Phase 6 gate — not an afterthought.
> This document states what the system **must** do, what it **assumes**, and what it
> **does not yet do**. Anything in the "not yet" column is a limitation, not a secret.

## Authentication

- **Passwords:** hashed with bcryptjs (cost factor 12). Plaintext passwords are never
  stored, logged, or returned. Password rules: minimum 8 characters; no maximum
  complexity theatre, but breached/common passwords rejected where a list is available.
- **Sessions:** JWT access token in an **HTTP-only, SameSite=Lax, Secure-in-production**
  cookie. No token in `localStorage`, no token in URLs. `COOKIE_SECURE=true` in production.
- **CSRF:** SameSite cookies are the first line; state-changing requests additionally
  require the `Origin`/`Referer` to match `CLIENT_URL` (Phase 1), and a CSRF token is
  added if a same-site bypass is ever demonstrated.
- **Expiry & revocation:** short-lived access tokens (`JWT_EXPIRES_IN`, default 7d in
  Phase 0 config — to be shortened with refresh tokens if Phase 6 review requires it);
  logout and password change revoke the session server-side (token denylist / session
  record); password-reset tokens are single-use, expire in 1 hour, and are hashed in storage.
- **Account recovery:** reset via email link only; the response never reveals whether
  an email address is registered (same message either way).
- **Brute force:** login and password-reset endpoints rate-limited (see below); accounts
  are never locked out in a way that lets an attacker lock out a victim (no lockout-on-failure).

## Authorisation & multi-tenancy

- Roles: **Owner / Admin / Manager / Operator / Viewer**. Permissions enforced in
  backend middleware **and** in services — the UI hiding a button is never the control.
- Every tenant-owned record carries `workspaceId`. Every tenant-scoped query enforces
  workspace isolation on the server. A `workspaceId` supplied by the frontend is never
  trusted: the server verifies the authenticated user is a member of that workspace
  (via `WorkspaceMember`) before any read or write.
- Cross-workspace access attempts return 403/404 and are audit-logged. Tests proving
  this exist for every resource type (see TESTING_STRATEGY.md).

## Input validation & injection

- All input validated server-side with Zod — client-side validation is UX only.
- Mongoose schemas enforce types, required fields and ranges; NoSQL injection is
  prevented by never building queries from raw user objects (no `$where`, no
  unsanitised operators in query input).
- File uploads (CSV import): size-limited, type-checked, parsed in a worker/stream —
  never executed, never stored in a web-accessible path.

## Rate limiting, CORS, headers

- `express-rate-limit`: global limit + stricter limits on auth endpoints
  (login, reset) and webhook endpoints. Limits are per-IP and per-account where
  applicable; exceeding them returns 429 with `Retry-After`.
- CORS: allow-list containing only `CLIENT_URL` (and staging/production origins),
  `credentials: true`, no wildcard origin with credentials — ever.
- `helmet` for security headers (HSTS in production, `X-Content-Type-Options`,
  `X-Frame-Options`, CSP when the frontend is served — CSP is tuned in Phase 1,
  not copy-pasted blindly).
- Request bodies limited (`1mb` JSON in the Phase 0 stub; revisited per endpoint).
- Errors: centralised handler returns the documented `{success:false, error:{code,
  message, details}}` envelope. **No stack traces, no internal paths, no database
  errors leak to clients in production.** Safe, generic messages for auth failures.

## Audit logging

Append-only `AuditLog` records for sensitive operations: logins, logouts, password
changes/resets, role changes, workspace membership changes, manual order-status
overrides (especially manual "Delivered"), payout records, data export/deletion.
Each entry: actor, workspace, action, target, timestamp, source (UI/API/webhook).
Audit logs are never editable through the API.

## Secrets & credentials

- Secrets live **only** in environment variables / the hosting provider's secret store.
  Never in git, never in `.env.example`, never in frontend code, never in logs.
- Third-party credentials (WhatsApp, carriers, AI providers) are stored encrypted
  server-side (encryption at rest; key via env var, rotated per environment) and are
  never returned by any API.
- `.env` files are gitignored; a pre-commit secret scan is added in Phase 6.
- JWT secret: ≥ 32 random characters, unique per environment, generated with
  `crypto.randomBytes`. The placeholder in `.env.example` must never be used in production.

## Webhooks & integrations

- Verify webhook signatures where the provider supports them; reject unsigned/forged
  payloads with 401 and log the attempt.
- Idempotency keys on every inbound external event — duplicate deliveries create no
  duplicate state changes (see TESTING_STRATEGY.md).
- Outbound calls use timeouts, retries with backoff, and never include secrets in
  URLs or logs. Provider responses are validated, never trusted blindly.

## Privacy — Morocco PDPA (Law 09-08)

Morocco's Law 09-08 on the protection of individuals with regard to the processing
of personal data applies to COD Commerce OS and its merchants:

- **Lawful basis & minimisation:** collect only what the business needs (customer name,
  phone, address for delivery). No unnecessary personal data; AI features use data
  minimisation (see AI Gateway, Phase 5).
- **Consent:** WhatsApp messaging requires recorded customer consent; consent status
  is stored per customer and checked before sending.
- **Merchant responsibility:** merchants are data controllers for their customers;
  the platform is a processor. Terms must state this clearly before beta.
- **CNDP:** a data-processing declaration/notification to the CNDP (Commission Nationale
  de Contrôle de la Protection des Données à Caractère Personnel) may be required
  depending on the processing — **this needs a Moroccan legal check before beta**;
  this document does not give legal advice.
- **Data subject rights:** data export and deletion workflows (Phase 6) let a merchant
  export their workspace data and request deletion; deletion must remove personal data
  from the database and backups within the documented retention window.
- **Retention:** order/customer data retained only as long as the merchant needs it for
  business/legal purposes; a retention policy is documented in Phase 6.
- **Breach handling:** suspected breach → contain, assess, notify affected merchants
  and, where Law 09-08 requires it, the CNDP — procedure documented in Phase 6.

## Logging hygiene

- Never log passwords, tokens, API keys, full card/payment credentials, or complete
  webhook secrets. Log IDs and statuses, not payloads containing personal data.
- Logs are not a second database: no customer phone numbers or addresses in routine
  logs.

## Assumptions & limitations (honest)

| # | Assumption / limitation | Consequence |
|---|---|---|
| 1 | Phase 0 has no auth at all — the stub server has no protected routes | Nothing sensitive exists yet; Phase 1 closes this |
| 2 | No penetration test has been run | Phase 6 security review + checklist; a professional test is recommended before handling real merchant money at scale |
| 3 | JWT secret strength depends on the deployer setting a real secret | Deployment checklist requires verifying `JWT_SECRET` is not the placeholder |
| 4 | Law 09-08 / CNDP obligations need a Moroccan legal check | Flagged for Phase 6; do not launch to paying merchants before it |
| 5 | Carrier/WhatsApp security depends on providers' own controls | Signature verification + encrypted credential storage mitigate, not eliminate, provider risk |
| 6 | Backups/encryption-at-rest depend on the hosting + Atlas configuration | Verified as part of the Phase 6 review, not assumed |
| 7 | No dedicated security team; security is the engineering team's job | Checklists in this doc + tests are the enforcement mechanism |

## Security checklist (run at every phase gate, and in full at Phase 6)

- [ ] No secrets in git history (`git log --all -p | grep` spot-check + secret scan in Phase 6)
- [ ] `JWT_SECRET` is a real random value in every deployed environment
- [ ] Tenant-isolation test suite green
- [ ] Permission matrix tested for every endpoint
- [ ] Rate limits verified on auth endpoints
- [ ] CORS allow-list contains only known origins
- [ ] Error responses contain no stack traces in production
- [ ] Dependencies audited (`npm audit`; known criticals fixed or documented)
- [ ] Webhook signature verification tested with a forged payload
- [ ] Audit log covers all sensitive actions in the phase
