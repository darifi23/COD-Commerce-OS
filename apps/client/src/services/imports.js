import { api, unwrap } from './api'
import { buildQuery } from './products'

// Import jobs — docs/API_DOCUMENTATION.md §8.5, implemented per
// DATABASE_SCHEMA.md §8.4. Job statuses are
// pending/processing/completed/failed (the API doc's `queued` does not
// exist). `importedRows`/`duplicateRows`/`errorRows` are aliases of
// createdCount/duplicateCount/errorCount; `skippedRows` is also the
// duplicate count. A CSV import is a background job: POST /orders/import
// returns 202 with the job; the client polls GET /imports/:id until it
// reaches a terminal status (completed / failed). Phase 2 processes the
// file synchronously in-process, so the job is usually already finished
// on the first poll.
export const importService = {
  list: async ({ page = 1, limit = 20, kind, status } = {}) =>
    api.get(`/imports${buildQuery({ page, limit, kind, status })}`),

  get: async (id) => unwrap(await api.get(`/imports/${encodeURIComponent(id)}`)),

  reprocess: async (id) => unwrap(await api.post(`/imports/${encodeURIComponent(id)}/reprocess`)),

  remove: async (id) => unwrap(await api.delete(`/imports/${encodeURIComponent(id)}`)),
}

/** Terminal import-job statuses — polling stops on these. */
export const IMPORT_TERMINAL_STATUSES = ['completed', 'failed']

export function isImportTerminal(status) {
  return IMPORT_TERMINAL_STATUSES.includes((status || '').toLowerCase())
}
