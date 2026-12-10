// Jobs observability service — thin wrapper over the queue interface
// (jobs/queue.js). Workspace-scoped; Owner/Admin/Manager only (routes).
import { ApiError } from '../../../../packages/shared/src/errors.js';
import { parsePagination, buildMeta } from '../../../../packages/shared/src/pagination.js';
import { getQueue, activeDriver } from '../jobs/queue.js';

export function publicJob(j) {
  const row = typeof j.toObject === 'function' ? j.toObject() : j;
  return {
    id: String(row._id),
    workspaceId: row.workspaceId ? String(row.workspaceId) : null,
    name: row.name,
    status: row.status,
    attempts: row.attempts ?? 0,
    maxAttempts: row.maxAttempts ?? 3,
    nextRunAt: row.nextRunAt ?? null,
    lastError: row.lastError ?? null,
    result: row.result ?? null,
    idempotencyKey: row.idempotencyKey ?? null,
    driver: row.driver ?? 'in_process',
    startedAt: row.startedAt ?? null,
    completedAt: row.completedAt ?? null,
    deadAt: row.deadAt ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export async function listJobs(workspaceId, query = {}) {
  const { page, limit } = parsePagination(query);
  const { items, total } = await getQueue().listJobs(workspaceId, {
    page,
    limit,
    status: query.status,
    name: query.name,
  });
  return { jobs: items.map(publicJob), meta: buildMeta({ page, limit, total }), driver: activeDriver() };
}

export async function getJob(workspaceId, jobId) {
  const job = await getQueue().getJob(workspaceId, jobId);
  if (!job) throw ApiError.notFound('Job not found', 'NOT_FOUND');
  return publicJob(job);
}

export default { publicJob, listJobs, getJob };
