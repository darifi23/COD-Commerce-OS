import { api, unwrap } from './api'

// Store endpoints — docs/API_DOCUMENTATION.md §5.
// A store is a sales channel inside a workspace. Workspace-scoped:
// the x-workspace-id header is attached by the API client.
export const storeService = {
  list: async ({ page = 1, limit = 20 } = {}) => api.get(`/stores?page=${page}&limit=${limit}`),
  create: async (payload) => unwrap(await api.post('/stores', payload)),
  get: async (id) => unwrap(await api.get(`/stores/${id}`)),
  update: async (id, payload) => unwrap(await api.patch(`/stores/${id}`, payload)),
}

/**
 * Map the UI's store-source picker value to the API `type` enum
 * (docs/API_DOCUMENTATION.md §5). The backend Zod schema strips unknown
 * fields, so sending `source` would silently create every store as the
 * default type (`website`); 'web' is not a valid type, and 'phone' has no
 * dedicated type — it is `other`.
 */
export function toStoreType(source) {
  if (source === 'web') return 'website'
  if (source === 'phone') return 'other'
  return source
}
