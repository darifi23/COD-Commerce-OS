// Queue interface — SYSTEM_ARCHITECTURE §10.1. One `enqueue` surface;
// the driver is chosen by config, not by callers:
//   QUEUE_DRIVER=bullmq + REDIS_URL set → BullMQ + Redis (jobs/bullmqQueue.js)
//   anything else (default)            → in-process queue (jobs/inProcessQueue.js)
// so tests and single-instance dev work with no live Redis.
import { env } from '../config/env.js';
import { inProcessQueue } from './inProcessQueue.js';
import { bullmqQueue } from './bullmqQueue.js';

export function activeDriver() {
  if (env.QUEUE_DRIVER === 'bullmq' && env.REDIS_URL) return 'bullmq';
  return 'in_process';
}

export function getQueue() {
  return activeDriver() === 'bullmq' ? bullmqQueue : inProcessQueue;
}

/** enqueue(name, payload, opts) — opts: { workspaceId, delayMs, attempts, backoffMs, idempotencyKey } */
export async function enqueue(name, payload = {}, opts = {}) {
  return getQueue().enqueue(name, payload, opts);
}

export async function listJobs(workspaceId, query = {}) {
  return getQueue().listJobs(workspaceId, query);
}

export async function getJob(workspaceId, jobId) {
  return getQueue().getJob(workspaceId, jobId);
}

export default { activeDriver, getQueue, enqueue, listJobs, getJob };
