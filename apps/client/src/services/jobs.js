import { api, unwrap } from './api'
import { buildQuery } from './products'

// Background jobs — docs/API_DOCUMENTATION.md §12.2 (QA 2026-12-10).
//
// GET /jobs and GET /jobs/:id exist on the backend (Phase 4, in-process
// queue by default, BullMQ behind QUEUE_DRIVER=bullmq + REDIS_URL).
// List is Owner/Admin/Manager (JOB_READ); the payload can carry order
// context. There is NO POST /jobs/:id/retry in Phase 4 — jobs retry
// automatically per policy (max 3 attempts, exponential backoff) and
// dead-letter as `dead`; a failed send is re-run by sending again, not
// by reviving the dead job.
export const jobService = {
  // GET /jobs?page&limit&status&name — `{ jobs: [...], meta, driver }`.
  // `driver` is `in_process` or `bullmq`.
  list: async ({ page = 1, limit = 20, status, name } = {}) =>
    api.get(`/jobs${buildQuery({ page, limit, status, name })}`),

  // GET /jobs/:id — `{ job }`.
  get: async (id) => unwrap(await api.get(`/jobs/${encodeURIComponent(id)}`)),
}
