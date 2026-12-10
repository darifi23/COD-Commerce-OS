import { api, unwrap } from './api'
import { buildQuery } from './products'

// Orders — docs/API_DOCUMENTATION.md §8, implemented per
// DATABASE_SCHEMA.md §8–10. All money is `*Minor` integer centimes
// (subtotalMinor, totalMinor, codAmountMinor, unitPriceMinor,
// lineTotalMinor); the API doc's bare `subtotal`/`codAmount`/`unitPrice`
// names do not exist on the wire. Duplicates are flagged via
// `duplicateOfOrderId` (not `possibleDuplicateOf`). List `data` is the
// bare array (§1.5); GET /orders/:id returns `{ order, events }`.
// Status transitions are validated server-side against the shared map
// (packages/shared/src/orderStatus.js); an illegal transition comes back
// 409 INVALID_TRANSITION and is surfaced verbatim by the caller.
export const orderService = {
  list: async ({
    page = 1,
    limit = 20,
    sort,
    search,
    status,
    paymentStatus,
    shippingStatus,
    city,
    storeId,
    carrierId,
    source,
    customerId,
    startDate,
    endDate,
    tag,
  } = {}) =>
    api.get(
      `/orders${buildQuery({
        page,
        limit,
        sort,
        search,
        status,
        paymentStatus,
        shippingStatus,
        city,
        storeId,
        carrierId,
        source,
        customerId,
        startDate,
        endDate,
        tag,
      })}`,
    ),

  get: async (id) => unwrap(await api.get(`/orders/${encodeURIComponent(id)}`)),

  create: async (payload, { idempotencyKey } = {}) =>
    unwrap(
      await api.post('/orders', payload, {
        headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {},
      }),
    ),

  update: async (id, payload) => unwrap(await api.patch(`/orders/${encodeURIComponent(id)}`, payload)),

  transition: async (id, to, note) =>
    unwrap(await api.post(`/orders/${encodeURIComponent(id)}/transition`, { to, note })),

  listEvents: async (id, { page = 1, limit = 50 } = {}) =>
    api.get(`/orders/${encodeURIComponent(id)}/events${buildQuery({ page, limit })}`),

  addNote: async (id, text) =>
    unwrap(await api.post(`/orders/${encodeURIComponent(id)}/notes`, { text })),

  bulk: async (action, orderIds, params) =>
    unwrap(await api.post('/orders/bulk', { action, orderIds, params })),

  exportCsv: async (filters = {}) => {
    const { blob, filename } = await api.download(`/orders/export${buildQuery({ ...filters, format: 'csv' })}`)
    triggerDownload(blob, filename || 'orders.csv')
    return { downloaded: true }
  },

  importTemplate: async () => {
    const { blob, filename } = await api.download('/orders/import/template')
    triggerDownload(blob, filename || 'orders-import-template.csv')
    return { downloaded: true }
  },

  importCsv: async (file, { storeId, defaultSource } = {}) => {
    const formData = new FormData()
    formData.append('file', file)
    if (storeId) formData.append('storeId', storeId)
    if (defaultSource) formData.append('defaultSource', defaultSource)
    return unwrap(await api.upload('/orders/import', formData))
  },

  listDuplicates: async ({ page = 1, limit = 20 } = {}) =>
    api.get(`/orders/duplicates${buildQuery({ page, limit })}`),

  resolveDuplicate: async (id, resolution, duplicateOfId) =>
    unwrap(
      await api.post(`/orders/${encodeURIComponent(id)}/duplicates/resolve`, {
        resolution,
        duplicateOfId,
      }),
    ),
}

/** Save a downloaded Blob as a file in the browser. */
export function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}
