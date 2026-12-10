import { api, unwrap } from './api'
import { buildQuery } from './products'

// Shipments & carriers — docs/API_DOCUMENTATION.md §9.1.
//
// - GET /shipments?page&limit&status&carrierId&startDate&endDate&search
//   (`search` matches tracking / shipment / order number server-side)
// - GET /shipments/:id → `{ shipment, events: [...] }` (the tracking
//   timeline comes from the backend — never fabricated client-side)
// - POST /shipments { orderId, carrierId? } (Operator+) — creates the
//   shipment via the carrier adapter and moves the order
//   `ready_to_ship → shipped` in the same operation; a carrier
//   failure returns 502 and changes nothing. `carrierId` is optional:
//   with no carrier the server uses the mock carrier (auto-created).
// - POST /shipments/:id/cancel { reason } (Manager+) — the order
//   returns to `ready_to_ship` only if the carrier confirms.
// - POST /shipments/:id/sync (Operator+) — pulls the latest tracking
//   state from the carrier adapter (manual refresh).
// - GET /carriers is implemented since Phase 3 (§11): distinct
//   carriers seen in payouts/orders. A carrier known only by name
//   has `carrierId: null` and `id: 'name:<name>'` — never send that
//   `id` as a shipment `carrierId`; only carriers with a real
//   `carrierId` can be used to create a shipment (see finance.js).
//   The create form therefore leaves the carrier optional instead of
//   blocking on a carrier the workspace has not configured.
export const shipmentService = {
  list: async ({ page = 1, limit = 20, status, carrierId, startDate, endDate, search } = {}) =>
    api.get(
      `/shipments${buildQuery({ page, limit, status, carrierId, startDate, endDate, search })}`,
    ),

  get: async (id) => unwrap(await api.get(`/shipments/${encodeURIComponent(id)}`)),

  // carrierId is optional — an empty value is omitted entirely so the
  // server uses the mock carrier; sending '' would fail ObjectId
  // validation server-side.
  create: async ({ orderId, carrierId } = {}) =>
    unwrap(
      await api.post('/shipments', carrierId ? { orderId, carrierId } : { orderId }),
    ),

  cancel: async (id, { reason } = {}) =>
    unwrap(await api.post(`/shipments/${encodeURIComponent(id)}/cancel`, { reason })),

  sync: async (id) => unwrap(await api.post(`/shipments/${encodeURIComponent(id)}/sync`, {})),
}
