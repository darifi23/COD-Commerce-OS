import { api, unwrap } from './api'
import { buildQuery } from './products'

// Integrations — docs/API_DOCUMENTATION.md §12.2.
//
// CONTRACT NOTES — read before changing these calls. The documented
// contract is provider-keyed:
// - GET /integrations → `{ integrations: [{ id, provider, status,
//   adapter, lastSyncAt, lastError, health }] }`; `status` ∈
//   `not_connected, pending_verification, connected, error` (§16 —
//   the Phase 0 draft's `not_configured / mock` are superseded; a mock
//   integration is labelled by `adapter: 'mock'`). The status badge
//   mapper accepts the old values defensively anyway.
// - Connect is POST /integrations/:provider/connect `{ config }`
//   (Owner/Admin); it runs a health check and on failure returns
//   `502 PROVIDER_ERROR` and does NOT mark the integration connected.
// - Disconnect is POST /integrations/:provider/disconnect
//   (Owner/Admin); credentials are deleted server-side.
// - Health is GET /integrations/:provider/health; logs are
//   GET /integrations/:provider/logs?page&limit.
// - There is NO GET /integrations/:id, PATCH or DELETE in the doc.
// - The provider-specific `config` shape is adapter-defined (§12.2):
//   the API doc names no field list. PROVIDER_CATALOG below sends the
//   conventional field names for each provider; the backend must
//   confirm/reject them (QA: reconcile against the implemented
//   adapter validation before claiming connect works).
// - Meta Conversions API is prepared only: the webhook returns
//   `501 NOT_IMPLEMENTED` (§12.3), so the catalogue marks it
//   `connectable: false` and the UI never offers a connect button.
// - Sendit (`carrier:sendit`) is the first live carrier (chosen
//   2026-12-10; Waha deferred creating the merchant account, so no
//   keys exist yet). The adapter + service landed on the server
//   (adapters/carriers/sendit.js, services/senditService.js) and
//   define the connect contract — the UI follows them, not the other
//   way round:
//   * Connect fields are `publicKey` + `secretKey` (the adapter
//     reads `credentials.publicKey` / `credentials.secretKey`).
//     BOTH are encrypted: `publicKey` and `secretKey` are in
//     SECRET_CONFIG_FIELDS (integrationsService.js), so they are
//     stored encrypted and never returned by GET /integrations.
//     (An older note here claimed they were not in the set —
//     verified 2026-12-10: they are.)
//   * `pickupCity` / `pickupDistrict` are non-secret config (the
//     merchant's pickup address, recorded in the workspace; the
//     adapter does not consume them — Sendit collects from the
//     pickup address registered in the merchant's Sendit account).
//     Free-text: no Sendit locations endpoint exists for the client
//     yet, so no dropdown can be populated honestly.
//   * `testMode` is NOT a connect field — the Integrations page
//     toggles it later via PATCH /integrations/:id
//     { config: { testMode } } (config merges server-side, keys are
//     never re-entered). The backend reads exactly that flag
//     (senditService.getSenditAdapter returns
//     `testMode: config.testMode === true`).
//   * Webhooks are token-based, not HMAC: the server generates a
//     per-workspace token (senditService.ensureWebhookToken, stored
//     encrypted in credentials as `webhookToken`) and the merchant
//     registers `<api-origin>/api/v1/webhooks/carriers/sendit
//     ?token=<token>` — fetched from GET /carriers/sendit/webhook-url
//     (Owner/Admin), never invented client-side. The Integrations
//     page shows that tokenised URL once connected.
//   * Districts/rates live in the synced SenditDistrict collection
//     (service: listSenditDistricts / lookupSenditRate /
//     syncSenditDistricts, job `sendit.districts_sync`), exposed as
//     GET /carriers/sendit/districts, GET /carriers/sendit/rates and
//     POST /carriers/sendit/districts/sync. The Shipping page does
//     NOT call them yet — no district picker exists in the shipment
//     form, so a Sendit parcel cannot be given a district from the
//     UI (open gap, QA 2026-12-10). The detail modal shows the
//     shipment's stored district (senditDistrictName) and the rate
//     as the adapter-reported shippingCostMinor.
//   * Test parcels: POST /carriers/sendit/test-parcel (Owner/Admin)
//     exists server-side, but no UI calls it yet (open gap,
//     QA 2026-12-10) — test parcels are only created today via
//     `testMode: true` on the integration, which makes shipments
//     create test parcels instead.
// - BACKEND STATUS (QA 2026-12-10, verified against the code and the
//   test suite): buildCarrierAdapter() wires 'sendit'
//   (adapters/registry.js); connect runs a real health check (login
//   + districts) against the adapter; shipmentsService resolves
//   credentials from the integration via getSenditAdapterForCarrier
//   and enforces the district + 5,000 MAD COD cap + Moroccan phone
//   rules before any provider call; the routes for districts /
//   rates / districts sync / test parcels / webhook URL exist
//   (routes/v1/carriers.js); webhookService verifies the Sendit
//   token (constant-time) with an HMAC alternative. All of it is
//   tested with MOCKED HTTP only (tests/sendit.test.js, 46 tests) —
//   the adapter has never been exercised against live Sendit, and
//   no Sendit account or keys exist yet.
// - "Connected" is only ever shown when the backend reports
//   `status: 'connected'` (or a health check just passed); the client
//   never invents a connected state.
// - The backend status enum is the implemented one (§16):
//   `not_connected, pending_verification, connected, error` — the
//   Phase 0 draft's `not_configured / mock` are superseded; a mock
//   integration is labelled by its `adapter: 'mock'`, not by status.
//
// BACKEND STATUS (QA 2026-12-10): the provider-keyed routes exist
// (verified against the live test server) alongside the id-keyed CRUD.

/**
 * Static provider catalogue — display metadata only. Every status,
 * health result and log line comes from the backend; nothing here is
 * a live state. `provider` values are the doc's provider keys
 * (§12.2: `whatsapp, carrier:<code>, youcan, shopify, meta_capi`).
 * `fields` are the credential/config fields the connect form asks for;
 * `type: 'secret'` renders a password input and the value is never
 * displayed back. `connectable: false` providers show a
 * "prepared — not available" note instead of a connect button.
 */
export const PROVIDER_CATALOG = [
  {
    provider: 'whatsapp',
    key: 'whatsapp',
    kind: 'messaging',
    connectable: true,
    fields: [
      { name: 'accessToken', type: 'secret', required: true },
      { name: 'phoneNumberId', type: 'text', required: true },
      { name: 'businessAccountId', type: 'text', required: true },
    ],
  },
  {
    provider: 'carrier:mock',
    key: 'mockCarrier',
    kind: 'carrier',
    connectable: true,
    // The mock adapter needs no credentials — connecting just runs
    // the health check against the labelled test adapter.
    fields: [],
  },
  {
    provider: 'carrier:sendit',
    key: 'sendit',
    kind: 'carrier',
    connectable: true,
    // First live carrier (chosen 2026-12-10). Field names are the
    // connect contract — see the header notes: the adapter reads
    // `credentials.publicKey` / `credentials.secretKey`, so those
    // exact names are sent (both are in the backend's
    // SECRET_CONFIG_FIELDS, so they are encrypted at rest and
    // never returned — verified 2026-12-10).
    // `pickupCity`/`pickupDistrict` is where Sendit collects parcels.
    // Sendit webhooks are token-based (server-generated token), so
    // no webhook secret is collected here. Free-text city/district:
    // no Sendit locations endpoint exists for the client yet, so no
    // dropdown can be populated honestly.
    fields: [
      { name: 'publicKey', type: 'text', required: true },
      { name: 'secretKey', type: 'secret', required: true },
      { name: 'pickupCity', type: 'text', required: true },
      { name: 'pickupDistrict', type: 'text', required: true },
    ],
  },
  {
    provider: 'youcan',
    key: 'youcan',
    kind: 'store',
    connectable: true,
    fields: [
      { name: 'apiKey', type: 'secret', required: true },
      { name: 'storeUrl', type: 'text', required: true },
    ],
  },
  {
    provider: 'shopify',
    key: 'shopify',
    kind: 'store',
    connectable: true,
    fields: [
      { name: 'shopDomain', type: 'text', required: true },
      { name: 'accessToken', type: 'secret', required: true },
    ],
  },
  {
    provider: 'meta_capi',
    key: 'metaCapi',
    kind: 'ads',
    connectable: false,
    fields: [],
  },
]

export const integrationService = {
  // GET /integrations — returns the raw envelope so the caller can
  // distinguish a 404 (route not implemented yet) from other errors.
  list: async () => api.get('/integrations'),

  // PATCH /integrations/:id { config?, credentials?, ... } —
  // Owner/Admin. Config is merged server-side, credentials untouched
  // when omitted — so the Sendit test-mode toggle can flip
  // `config.testMode` without re-entering keys.
  update: async (id, patch = {}) =>
    unwrap(await api.patch(`/integrations/${encodeURIComponent(id)}`, patch)),

  // GET /carriers/sendit/webhook-url — the tokenised webhook URL the
  // merchant registers in Sendit (Owner/Admin). The token is generated
  // server-side and stored encrypted; it is never invented client-side.
  // This is the URL the Integrations page shows — NOT carrierWebhookUrl
  // below, which is the bare base URL without the ?token=… and would
  // make Sendit webhooks fail with 401.
  getSenditWebhookUrl: async () => unwrap(await api.get('/carriers/sendit/webhook-url')),

  // The webhook URL the merchant registers with a carrier provider:
  // POST /api/v1/webhooks/carriers/:provider (§12.3). Derived from
  // VITE_API_URL (full URL incl. /api/v1) or, in dev where the API
  // base is the relative '/api/v1' behind the Vite proxy, from the
  // page origin. Never hardcoded to a host. This is the BASE URL only
  // (no per-workspace ?token=…): for Sendit use getSenditWebhookUrl()
  // above instead — the token is never invented client-side.
  carrierWebhookUrl: (providerCode) => {
    const base = import.meta.env.VITE_API_URL || '/api/v1'
    const origin = /^https?:\/\//.test(base)
      ? base.replace(/\/api\/v1\/?$/, '')
      : window.location.origin
    return `${origin.replace(/\/$/, '')}/api/v1/webhooks/carriers/${providerCode}`
  },

  // POST /integrations/:provider/connect { config } — Owner/Admin.
  // Returns `{ integration, health }`; on provider failure the
  // server answers 502 and the integration stays unconnected.
  connect: async (provider, config = {}) =>
    unwrap(await api.post(`/integrations/${encodeURIComponent(provider)}/connect`, { config })),

  // POST /integrations/:provider/disconnect — Owner/Admin.
  disconnect: async (provider) =>
    unwrap(await api.post(`/integrations/${encodeURIComponent(provider)}/disconnect`, {})),

  // GET /integrations/:provider/health — honest health: a failed
  // check returns status 'error' with the safe error, never a
  // cached 'connected'.
  health: async (provider) => unwrap(await api.get(`/integrations/${encodeURIComponent(provider)}/health`)),

  // POST /integrations/:provider/sync { kind? } — starts a
  // background sync job, returns `{ job }` (202).
  sync: async (provider, kind) =>
    unwrap(
      await api.post(
        `/integrations/${encodeURIComponent(provider)}/sync`,
        kind ? { kind } : {},
      ),
    ),

  // GET /integrations/:provider/logs?page&limit — per-provider
  // request/response log (no secrets, no full message bodies).
  listLogs: async (provider, { page = 1, limit = 20 } = {}) =>
    api.get(`/integrations/${encodeURIComponent(provider)}/logs${buildQuery({ page, limit })}`),

  // WhatsApp extras (§12.2) — templates and message log, both from
  // the provider (or the mock's documented set).
  listWhatsappTemplates: async () => api.get('/integrations/whatsapp/templates'),

  listWhatsappMessages: async ({ page = 1, limit = 20, customerId, status } = {}) =>
    api.get(`/integrations/whatsapp/messages${buildQuery({ page, limit, customerId, status })}`),
}
