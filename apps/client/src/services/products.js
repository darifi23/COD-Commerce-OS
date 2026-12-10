import { api, unwrap } from './api'

// Products — docs/API_DOCUMENTATION.md §6, implemented per
// DATABASE_SCHEMA.md §5–6. Field names follow the schema, NOT the API
// doc's aliases: variants use `sellingPriceMinor` / `costPriceMinor` /
// `stockQuantity`, products use `status` (active/draft/archived) — the API
// doc's `price` / `costPrice` / `stockQty` / `isActive` are not accepted
// by the backend (validation/products.js). Money is integer centimes.
// List responses are envelopes whose `data` is the bare array (§1.5);
// single-resource responses are envelopes whose `data` is `{ product }`.
export const productService = {
  list: async ({ page = 1, limit = 20, search, status, storeId } = {}) =>
    api.get(`/products${buildQuery({ page, limit, search, status, storeId })}`),

  get: async (id) => unwrap(await api.get(`/products/${encodeURIComponent(id)}`)),

  create: async (payload) => unwrap(await api.post('/products', payload)),

  update: async (id, payload) => unwrap(await api.patch(`/products/${encodeURIComponent(id)}`, payload)),

  remove: async (id) => unwrap(await api.delete(`/products/${encodeURIComponent(id)}`)),

  addVariant: async (productId, payload) =>
    unwrap(await api.post(`/products/${encodeURIComponent(productId)}/variants`, payload)),

  updateVariant: async (productId, variantId, payload) =>
    unwrap(
      await api.patch(
        `/products/${encodeURIComponent(productId)}/variants/${encodeURIComponent(variantId)}`,
        payload,
      ),
    ),

  removeVariant: async (productId, variantId) =>
    unwrap(
      await api.delete(
        `/products/${encodeURIComponent(productId)}/variants/${encodeURIComponent(variantId)}`,
      ),
    ),

  getVariantStock: async (productId, variantId, { page = 1, limit = 20 } = {}) =>
    unwrap(
      await api.get(
        `/products/${encodeURIComponent(productId)}/variants/${encodeURIComponent(variantId)}/stock${buildQuery({ page, limit })}`,
      ),
    ),

  adjustVariantStock: async (productId, variantId, payload) =>
    unwrap(
      await api.post(
        `/products/${encodeURIComponent(productId)}/variants/${encodeURIComponent(variantId)}/stock`,
        payload,
      ),
    ),

  listLowStock: async ({ page = 1, limit = 20 } = {}) =>
    api.get(`/products/low-stock${buildQuery({ page, limit })}`),

  getPerformance: async (id, { startDate, endDate } = {}) =>
    unwrap(
      await api.get(
        `/products/${encodeURIComponent(id)}/performance${buildQuery({ startDate, endDate })}`,
      ),
    ),
}

/** Build a query string, dropping undefined / null / empty values. */
export function buildQuery(params = {}) {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue
    search.set(key, String(value))
  }
  const qs = search.toString()
  return qs ? `?${qs}` : ''
}
