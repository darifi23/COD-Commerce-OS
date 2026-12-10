# Integration Setup Guide — COD Commerce OS, Phase 4

What Phase 4 ships, how to connect each provider, the webhook contract,
and how to write a new adapter. The API tables are the contract
(`docs/API_DOCUMENTATION.md` §12.2/§12.3); this guide is the operator
manual for them. Nothing here claims a live provider connection — see
[What is NOT live yet](#what-is-not-live-yet).

## What is NOT live yet

| Provider | Phase 4 state | Blocker |
|---|---|---|
| WhatsApp Business (mock) | Working end-to-end against the **labelled mock adapter** (no network calls) | — (test only) |
| WhatsApp Business (Meta Cloud API) | Adapter implemented against Meta docs (Graph API v27.0), **never exercised against Meta** | No WhatsApp Business app, phone number, or token exists yet |
| Sendit (first real carrier) | Adapter implemented against the documented API surface (official WooCommerce plugin), **never exercised against live Sendit** — all tests use mocked HTTP | No Sendit merchant account / API keys exist yet (Waha deferred creating the account) |
| YouCan / Shopify | Interfaces only — every method `501 NOT_IMPLEMENTED` | No store credentials; no adapter built |
| Meta Conversions API | Stub only — `sendEvent` throws `501` | Prepared only (Phase 4 task 4.7) |

A provider is shown as `connected` in the UI **only after its health
check passes**. The mock adapters pass their own documented health
checks; they are labelled `Test / Mock` everywhere (`adapter: "mock"`).

## Connecting WhatsApp (mock — works now)

In the UI: **Integrations → WhatsApp Business → Connect**. Or via API:

```http
POST /api/v1/integrations/whatsapp/connect
{ "config": {
    "accessToken": "<any token, 8+ characters>",
    "phoneNumberId": "123456789012345",
    "businessAccountId": "987654321098765",
    "appSecret": "<optional — used to verify inbound webhooks>"
} }
```

- The connect runs a health check. A short/garbage token (e.g. `bad`)
  fails it: the API answers `502 PROVIDER_ERROR` and the integration
  stays `error`, never `connected`.
- Credentials are encrypted at rest (AES-256-GCM, key from
  `INTEGRATION_ENCRYPTION_KEY`) and are never returned by any API.
- Mock behaviour, documented and deterministic:
  - Sends return a `wamid.mock_…` id and a **simulated** template cost
    of **50 centimes** (0.50 MAD) — not Meta's real pricing.
  - An `accessToken` starting with `fail` simulates a provider failure:
    the send job retries 3 times, then dead-letters; the Message row
    keeps its `customerId`/`orderId` and records `PROVIDER_ERROR`.
  - No network calls are made; no message leaves the server.
- Sending requires **granted consent** (`whatsappConsent: 'granted'`
  on the customer, PDPA Law 09-08). Without it the send answers `422
  CONSENT_REQUIRED` and nothing is queued. Consent is re-checked by
  the job handler at delivery time. A customer replying `STOP` /
  `unsubscribe` / `arrêt` to the webhook is set to `opted_out`.

## Connecting WhatsApp (real Meta Cloud API — not yet possible)

The `meta_cloud` adapter exists (`apps/server/src/adapters/whatsapp/
metaCloud.js`, Graph API v27.0, `POST
https://graph.facebook.com/v27.0/<PHONE_NUMBER_ID>/messages`) but has
never been exercised against Meta. To make it live, Waha must:

1. Create a WhatsApp Business app in Meta Business Manager, add a
   phone number, and create a permanent access token.
2. Set `WHATSAPP_APP_SECRET` (webhook signature verification) and
   `WHATSAPP_VERIFY_TOKEN` (the GET handshake) in the server env.
3. Point Meta's webhook at `POST /api/v1/webhooks/whatsapp` (and the
   GET verification handshake at the same URL).
4. Create/update the integration with `adapter: "meta_cloud"` via the
   id-keyed API (`POST /integrations` / `PATCH /integrations/:id`) and
   run the health check — only a pass marks it `connected`.

Until then, do not present the mock as a live WhatsApp connection.

## Connecting the mock carrier (works now)

In the UI: **Integrations → Mock Carrier → Connect** (no credentials —
connecting just runs the mock health check). Or via API:

```http
POST /api/v1/integrations/carrier:mock/connect
{ "config": {} }
```

The mock carrier is also the default when a shipment is created without
a `carrierId` (`POST /shipments { orderId }`). Its deterministic rules:

- Tracking number `MOCK-<orderNumber>`; flat mock shipping cost 2500
  centimes (a placeholder, not a real tariff).
- `trackShipment`: `created` → `in_transit`; a tracking number ending
  in `-DELIVERED` reports `delivered`.
- Cancellation always succeeds for a non-delivered shipment.

## Connecting Sendit (first live carrier — not yet exercised live)

Waha chose Sendit on 2026-12-10. The adapter
(`apps/server/src/adapters/carriers/sendit.js`) is built against the
documented Sendit API surface as evidenced by Sendit's official
WooCommerce plugin
(`https://wordpress.org/plugins/sendit-ma-integration/`, read
2026-12-10) and the Storeep/Dropify Sendit help pages. It has NEVER
been exercised against live Sendit — no merchant account or API keys
exist yet (Waha deferred creating the account) — so every live path
is tested with mocked HTTP only. Before going live, verify each
`[AMBIGUOUS]` field name flagged in the adapter source against a real
Sendit account: the public plugin page documents the endpoints and
the data that crosses them, but not every JSON field name.

In the UI: **Integrations → Sendit → Connect**. Or via API:

```http
POST /api/v1/integrations/carrier:sendit/connect
{ "config": {
    "publicKey": "SENDIT_PUBLIC_KEY_TEST",
    "secretKey": "SENDIT_SECRET_KEY_TEST",
    "pickupCity": "Casablanca",
    "pickupDistrict": "Maarif"
} }
```

`pickupCity` / `pickupDistrict` are the merchant's pickup address
(recorded in the workspace; the adapter does not consume them —
Sendit collects from the pickup address registered in the merchant's
Sendit account). `testMode` is not a connect field: it is toggled
later via `PATCH /integrations/:id { config: { testMode: true } }`
(Owner/Admin); the connect form never sends it.

- The connect runs a health check: `POST /login` (keys → session
  token) + `GET /districts`. A bad key fails it: the API answers
  `502 PROVIDER_ERROR` and the integration stays `error`, never
  `connected`.
- Credentials are encrypted at rest (AES-256-GCM) and are never
  returned by any API — including `publicKey`/`secretKey` and the
  webhook token (see the `SECRET_CONFIG_FIELDS` split in
  `services/integrationsService.js`).
- On a passing health check the districts sync job
  (`sendit.districts_sync`) runs automatically when the district
  list is missing or older than 7 days, and the connect response
  includes `webhookUrl`
  (`/api/v1/webhooks/carriers/sendit?token=…`). Save that URL in the
  Sendit dashboard (API → Webhook integration) — the token must
  match exactly, or the webhook is rejected with `401`. The full
  URL is also available at `GET /api/v1/carriers/sendit/webhook-url`
  (Owner/Admin) — that is the URL the Integrations page shows once
  connected; the bare base URL without `?token=…` is never shown,
  because webhooks sent to it are rejected.
- Districts/rates: `GET /api/v1/carriers/sendit/districts`,
  `GET /api/v1/carriers/sendit/rates?districtId=…` (or `?city=…`).
  Rates come from the synced list — the Casablanca tariff from
  research (19 DH Casa / 35 DH big cities / 39–45 DH remote) is
  reference only and is never hardcoded.
- Shipping a Sendit parcel: `POST /api/v1/shipments` with
  `districtId` (or `districtName`); a unique city match is the
  fallback, not the primary path. A neighbourhood is required in
  Casablanca/Mohammedia. COD above 5,000 MAD per parcel is rejected
  `422 SENDIT_COD_CAP_EXCEEDED` — never silently split. Moroccan
  phones only (`0XXXXXXXXX` / `+212`, normalised like everywhere
  else). A retry after a lost response returns the existing parcel
  (same code) instead of creating a duplicate.
- Test parcels: `POST /api/v1/carriers/sendit/test-parcel`
  (Owner/Admin) creates the 1 MAD test parcel ("TEST — NE PAS
  RAMASSER", not for pickup) with no local records. Setting
  `testMode: true` on the integration (Owner/Admin) makes shipments
  create test parcels instead (`Shipment.isTest: true`); a test
  parcel's delivery never moves its order to `delivered`, never
  writes ledger entries, and is rejected by payout matching.
- Labels: `GET /api/v1/shipments/:id/label` returns the PDF.
- Settlement: Sendit has NO settlement API. Import a remittance
  statement at `POST
  /api/v1/finance/carrier-payouts/import/sendit` (CSV, columns
  `deliveryCode`, `amountMinor`, `payoutReference`); lines match by
  delivery code or order reference and settle exactly like a manual
  CarrierPayout. A delivered order sets `paymentStatus: 'collected'`
  — it **never settles money**; only a matched CarrierPayout does.

### What is still blocked / open (QA 2026-12-10)

- **Live end-to-end is BLOCKED until Waha provides:** (1) a Sendit
  merchant account, (2) the API keys from the Sendit dashboard
  (`publicKey` + `secretKey` — never share them in chat; use the
  secure handover), (3) the pickup city/district registered in the
  Sendit account, (4) written confirmation of the remittance timing
  and the delivery fees (the 24h remittance + free refusals are
  secondary claims from research, not confirmed in writing). With
  those, the first live steps are: connect (health check: login +
  districts), districts sync, the 1 MAD test parcel, then one real
  parcel.
- **Field names marked `[AMBIGUOUS]` in the adapter** (login body,
  auth header, delivery body, districts response) must be verified
  against the real Sendit account before going live — the public
  plugin page documents the endpoints, not every JSON field name.
- **UI gaps (backend routes exist, UI does not call them yet):** the
  Shipping page has no district picker (so a Sendit parcel cannot
  be given a district from the UI — use the API with an explicit
  `districtId` until the picker lands) and no test-parcel button
  (`POST /carriers/sendit/test-parcel` is API-only today; test
  parcels are created from the UI only via the `testMode` toggle).

## Connecting another real carrier (not started)

Sendit is the first live carrier (see above). Adding another one
means: choose the carrier, get sandbox + production credentials and a webhook secret, then write an adapter (see [Authoring a new adapter](#authoring-a-new-adapter)) that
maps the carrier's statuses onto the shipment statuses
(`created, label_printed, picked_up, in_transit, out_for_delivery,
delivery_problem, delivered, returned_to_sender, cancelled`) and its
COD data onto the Phase 3 reconciliation flow. A carrier delivery
moves an order to `delivered` (`paymentStatus: 'collected'`) — it
**never settles money**; only an explicit `CarrierPayout` settles.

## Webhook contract

### Endpoints

| Webhook | URL | Signature |
|---|---|---|
| WhatsApp | `POST /api/v1/webhooks/whatsapp` (+ `GET` for the Meta handshake) | `X-Hub-Signature-256`: HMAC-SHA256 over the raw body, app secret |
| Carrier | `POST /api/v1/webhooks/carriers/:provider` (`mock`, `sendit`) | `X-Carrier-Signature` (or `X-Hub-Signature-256`): HMAC-SHA256 over the raw body — Sendit instead authenticates by the `?token=…` in its webhook URL (must match exactly) |
| Stores | `POST /api/v1/webhooks/stores/:storeId` | Provider-defined (YouCan/Shopify — not implemented) |
| Meta CAPI | `POST /api/v1/webhooks/meta-capi` | — (`501 NOT_IMPLEMENTED`) |

Webhooks are **public** (no auth cookie/Bearer) — the signature *is*
the authentication — and rate-limited separately from the API. The raw
body is preserved for verification; JSON is parsed only after the
signature passes.

### Signature verification

Secrets are tried in order: the `WHATSAPP_APP_SECRET` /
`CARRIER_WEBHOOK_SECRET` env var, then the app secrets stored on the
workspace's WhatsApp / carrier integrations (encrypted at rest).

- **Valid signature → `200`, processed.**
- **Forged or missing signature → `401`, logged, never processed.**
- **No secret configured anywhere → the webhook is accepted WITHOUT
  verification and a warning is logged.** This is dev-only behaviour
  so the mock adapters work with no setup. **In production a secret
  MUST be configured** — without one, anyone can forge deliveries.

### Idempotency

Every provider event is claimed atomically in `WebhookEvent`
(unique on provider + workspace + event id) **before** processing:

- Carrier: the payload's `eventId`, or a SHA-256 of the raw body when
  absent. A repeat delivery returns `200 { processed: true,
  duplicate: true }` and creates no second `OrderEvent` or status
  change.
- WhatsApp statuses: `status:<providerMessageId>:<status>`; inbound
  messages: `inbound:<providerMessageId>`. Statuses only move forward
  (`queued → sent → delivered → read`); a stale `sent` arriving after
  `delivered` does not regress it.

### Response semantics

| Situation | Response |
|---|---|
| Processed | `200 { processed: true, duplicate: false }` |
| Duplicate delivery | `200 { processed: true, duplicate: true }` |
| Unknown tracking number | `200 { processed: false, reason: "Unknown tracking number" }` — a `404` would cause a retry storm |
| Unknown carrier provider | `401` |
| Bad signature | `401` |
| Processing failure (e.g. DB down) | `500` — the provider retries |
| Bad JSON | `400` |

### Mock carrier webhook payload

```json
{ "eventId": "evt-1", "trackingNumber": "MOCK-CMD-000001",
  "status": "delivered", "occurredAt": "2026-12-10T10:00:00.000Z",
  "codAmountMinor": 24900 }
```

`status` ∈ `created | picked_up | in_transit | out_for_delivery |
delivery_problem | delivered | returned_to_sender | cancelled`.

### WhatsApp webhook payload

A standard Meta `whatsapp_business_account` payload: `entry[].changes[]
.value.statuses[]` (`id`, `status`, `timestamp`, `recipient_id`) update
`Message.status`; `.messages[]` are stored as inbound messages
(`Message.direction: 'inbound'`) and opt-out words (`stop`,
`unsubscribe`, `arrêt`) set the customer to `opted_out`. The workspace
is resolved from `metadata.phone_number_id` via the integration's
`config.phoneNumberId`.

## Jobs, retries, observability

- Queue driver: in-process by default (`JobRecord` rows in MongoDB,
  `setTimeout` scheduling). BullMQ + Redis only when
  `QUEUE_DRIVER=bullmq` **and** `REDIS_URL` are both set.
- Retry policy: max **3 attempts**, exponential backoff, then status
  `dead` (dead-letter — stays listable, never silently dropped).
- Job names in Phase 4: `whatsapp.send`, `carrier.sync`,
  `integration.sync` (carrier: refresh every open shipment's tracking;
  WhatsApp: count local templates — the mock has no provider-side
  state to pull).
- Observability: `GET /api/v1/jobs` and `GET /api/v1/jobs/:id`
  (Owner/Admin/Manager), and the Jobs panel on the Integrations page.
  There is no manual retry endpoint in Phase 4 — re-send instead.

## Authoring a new adapter

Adapters live in `apps/server/src/adapters/`, one folder per family
(`whatsapp/`, `carriers/`, `ecommerce/`, `meta/`), and extend
`BaseAdapter` (`adapters/base.js`). Register new providers in
`adapters/registry.js` (`registerAdapter`) and wire the service that
builds them (`services/integrationsService.js`:
`buildWhatsAppAdapter` / `buildCarrierAdapter`).

### WhatsApp adapter (`adapters/whatsapp/base.js`)

```js
class MyWhatsAppAdapter extends WhatsAppAdapter {
  get adapterName() { return 'my_provider'; }   // never 'mock' for live
  async healthCheck()            // { ok: true, detail } | { ok: false, error }
  async sendTemplate({ to, templateName, language, params })  // { providerMessageId, status, costMinor }
  async sendText({ to, body })
  normaliseWebhookEvent(payload) // { statuses: [...], inbound: [...], phoneNumberId }
}
```

### Carrier adapter (`adapters/carriers/base.js`)

```js
class MyCarrierAdapter extends CarrierAdapter {
  get adapterName() { return 'my_carrier'; }
  get carrierCode() { return 'my_carrier'; }
  async healthCheck()
  async createShipment({ order, recipient, codAmountMinor, currency })
    // { trackingNumber, externalShipmentId, status, shippingCostMinor, labelUrl }
  async trackShipment({ trackingNumber })   // { trackingNumber, status, events, raw }
  async cancelShipment({ externalShipmentId, trackingNumber })
  normaliseWebhookEvent(rawEvent)           // { eventId, trackingNumber, status, ... }
}
```

### Rules every adapter must follow

1. **`healthCheck()` must pass before the integration is shown as
   `connected`.** Never return `ok: true` without verifying something
   real (the mock's documented rules are the only exception, and the
   mock is labelled as such).
2. **Never log or return credentials.** Secrets are decrypted in
   memory, per call, by the service layer; adapters never persist
   them.
3. **Errors are safe short strings.** Provider errors are stored in
   `lastError` and shown in the UI — strip tokens and secrets first.
   Use `ApiError` codes: `PROVIDER_ERROR` (502) for provider
   failures, `NOT_IMPLEMENTED` (501) for unbuilt methods.
4. **Handlers are idempotent.** A job retry or a duplicate webhook
   must not double-send, double-create, or double-charge.
5. **Money is integer centimes.** Never floats; never invent a cost
   the provider did not report (the mock's 50-centime cost is a
   documented placeholder).
6. **Tests are required.** Every adapter ships with tests in
   `apps/server/tests/` that run on `mongodb-memory-server` only —
   no live credentials, no live network.

## Environment variables

| Variable | Required | Notes |
|---|---|---|
| `INTEGRATION_ENCRYPTION_KEY` | Yes in production (test uses an ephemeral key) | 64 hex chars (32 bytes, AES-256-GCM). Alias: `SECRETS_ENCRYPTION_KEY`. Without it, no credential can be saved. |
| `WHATSAPP_APP_SECRET` | Yes in production | Verifies inbound WhatsApp webhooks. Also read from stored integration credentials. |
| `WHATSAPP_VERIFY_TOKEN` | Yes for real WhatsApp | The GET handshake token; never in code. |
| `WHATSAPP_GRAPH_API_VERSION` | No (default `v27.0`) | Graph API version for the `meta_cloud` adapter. |
| `CARRIER_WEBHOOK_SECRET` | Yes in production | Verifies inbound carrier webhooks. Also read from stored carrier credentials (`webhookSecret`). |
| `QUEUE_DRIVER` | No (default `in_process`) | `bullmq` for the Redis driver. |
| `REDIS_URL` | Only with `QUEUE_DRIVER=bullmq` | Redis must be on a private network with AUTH + TLS in production. |

## Troubleshooting

| Symptom | Likely cause |
|---|---|
| Connect answers `502 PROVIDER_ERROR` | Health check failed — check `lastError` on the integration; for WhatsApp mock, the token is too short or `phoneNumberId` is missing. |
| Integration stuck in `pending_verification` | Credentials saved but no health check has passed — run **Check health**. |
| Send answers `422 CONSENT_REQUIRED` | Customer's `whatsappConsent` is not `granted`. |
| Send answers `422` "not connected" | The WhatsApp integration is not `connected` — run **Check health** first. |
| Job is `dead` with `Mock WhatsApp provider failure` | Test token starting with `fail` — expected in mock failure testing; check `GET /jobs/:id` for `lastError`. |
| Webhook returns `401` | Wrong/unsigned payload — check the secret (env var or stored `appSecret`/`webhookSecret`). |
| Webhook accepted with no signature at all | No secret is configured anywhere (dev fallback) — set the env secret before going live. |
| Duplicate webhook created a second status change | Should not happen — `WebhookEvent` idempotency is enforced; report it with the `eventId` and the two `OrderEvent` ids. |
| Order delivered but money not settled | Correct — delivery sets `paymentStatus: 'collected'`; only an explicit `CarrierPayout` settles (Phase 3 rule). |
