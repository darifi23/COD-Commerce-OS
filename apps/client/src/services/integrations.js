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
