import { api, unwrap } from './api'
import { buildQuery } from './products'

// Customers — docs/API_DOCUMENTATION.md §7, implemented per
// DATABASE_SCHEMA.md §7. Names are `firstName`/`lastName` (`fullName` is
// also serialised; a single `name` is accepted on create/update and split
// server-side). WhatsApp consent is `whatsappConsent`
// (granted/denied/unknown). Metrics live on `customer.metrics` with
// `*Minor` money keys. GET /customers/:id returns `{ customer }` only —
// order history is GET /customers/:id/orders. List `data` is the bare array.
export const customerService = {
  list: async ({ page = 1, limit = 20, sort, search, tag, returnRateBand } = {}) =>
    api.get(`/customers${buildQuery({ page, limit, sort, search, tag, returnRateBand })}`),

  get: async (id) => unwrap(await api.get(`/customers/${encodeURIComponent(id)}`)),

  create: async (payload) => unwrap(await api.post('/customers', payload)),

  update: async (id, payload) => unwrap(await api.patch(`/customers/${encodeURIComponent(id)}`, payload)),

  listOrders: async (id, { page = 1, limit = 20, status } = {}) =>
    api.get(`/customers/${encodeURIComponent(id)}/orders${buildQuery({ page, limit, status })}`),

  addNote: async (id, text) =>
    unwrap(await api.post(`/customers/${encodeURIComponent(id)}/notes`, { text })),

  addTags: async (id, tags) =>
    unwrap(await api.post(`/customers/${encodeURIComponent(id)}/tags`, { tags })),

  removeTag: async (id, tag) =>
    unwrap(await api.delete(`/customers/${encodeURIComponent(id)}/tags/${encodeURIComponent(tag)}`)),

  merge: async (keepId, mergeId) =>
    unwrap(await api.post('/customers/merge', { keepId, mergeId })),
}
