// In-process queue — the DEFAULT queue driver (SYSTEM_ARCHITECTURE
// §10.1). No Redis required: jobs are persisted as JobRecord rows in
// MongoDB and executed with setTimeout scheduling in this process.
// Documented limitation: no cross-instance distribution, and a job whose
// timer has not fired yet is lost if the process dies before the DB row
// is picked up again (there is no reaper in the MVP — BullMQ is the
// scale implementation, enabled by QUEUE_DRIVER=bullmq + REDIS_URL).
//
// Retry policy: exponential backoff — delay = backoffMs * 2^(attempt-1),
// capped at 60 s. After maxAttempts the job becomes `dead` (dead-letter)
// and stays listable via GET /api/v1/jobs. Timers are unref'd so they
// never keep a test process alive on their own.
import JobRecord from '../models/JobRecord.js';
import { getHandler } from './handlers/index.js';
import { ApiError } from '../../../../packages/shared/src/errors.js';

const timers = new Map();

function defaultBackoffMs() {
  return process.env.NODE_ENV === 'test' ? 50 : 1000;
}

function backoffDelayMs(attempt, backoffMs) {
  return Math.min(backoffMs * 2 ** (attempt - 1), 60000);
}

export function schedule(record, delayMs) {
  const id = String(record._id);
  if (timers.has(id)) clearTimeout(timers.get(id));
  const timer = setTimeout(
    () => {
      timers.delete(id);
      processJob(id).catch(() => {});
    },
    Math.max(0, delayMs),
  );
  if (typeof timer.unref === 'function') timer.unref();
  timers.set(id, timer);
}

export async function processJob(jobId) {
  const record = await JobRecord.findById(jobId).exec();
  if (!record) return null;
  if (!['pending', 'failed'].includes(record.status)) return record;
  const handler = getHandler(record.name);
  if (!handler) {
    record.status = 'dead';
    record.lastError = `No handler registered for job: ${record.name}`;
    record.deadAt = new Date();
    await record.save();
    return record;
  }
  record.status = 'running';
  record.attempts += 1;
  record.startedAt = new Date();
  await record.save();
  try {
    const result = await handler(record.payload ?? {}, {
      attempt: record.attempts,
      maxAttempts: record.maxAttempts,
      jobId: String(record._id),
    });
    record.status = 'completed';
    record.result = result ?? null;
    record.completedAt = new Date();
    record.lastError = null;
    await record.save();
    return record;
  } catch (err) {
    record.lastError = String(err?.message || 'Job failed').slice(0, 2000);
    if (record.attempts >= record.maxAttempts) {
      record.status = 'dead';
      record.deadAt = new Date();
      await record.save();
      return record;
    }
    record.status = 'pending';
    const delay = backoffDelayMs(record.attempts, record.backoffMs ?? defaultBackoffMs());
    record.nextRunAt = new Date(Date.now() + delay);
    await record.save();
    schedule(record, delay);
    return record;
  }
}

export async function enqueue(name, payload = {}, opts = {}) {
  if (!getHandler(name)) {
    throw ApiError.badRequest(`Unknown job type: ${name}`, 'VALIDATION_ERROR', [
      {
        field: 'name',
        message:
          'Known job types: whatsapp.send, carrier.sync, integration.sync, sendit.districts_sync, automation.run',
      },
    ]);
  }
  const maxAttempts = opts.attempts ?? opts.maxAttempts ?? 3;
  const backoffMs = opts.backoffMs ?? defaultBackoffMs();
  // Idempotency: a pending/running job with the same key is returned
  // instead of a duplicate (safe client retries).
  if (opts.idempotencyKey) {
    const existing = await JobRecord.findOne({
      workspaceId: opts.workspaceId ?? null,
      idempotencyKey: opts.idempotencyKey,
      status: { $in: ['pending', 'running'] },
    }).exec();
    if (existing) return existing;
  }
  const record = await JobRecord.create({
    workspaceId: opts.workspaceId ?? null,
    name,
    payload,
    status: 'pending',
    attempts: 0,
    maxAttempts,
    backoffMs,
    nextRunAt: new Date(Date.now() + (opts.delayMs ?? 0)),
    idempotencyKey: opts.idempotencyKey ?? null,
    driver: 'in_process',
  });
  schedule(record, opts.delayMs ?? 0);
  return record;
}

export async function listJobs(workspaceId, { page = 1, limit = 20, status, name } = {}) {
  const filter = { workspaceId };
  if (status) filter.status = status;
  if (name) filter.name = name;
  const skip = (page - 1) * limit;
  const [items, total] = await Promise.all([
    JobRecord.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    JobRecord.countDocuments(filter),
  ]);
  return { items, total };
}

export async function getJob(workspaceId, jobId) {
  const job = await JobRecord.findOne({ _id: jobId, workspaceId }).lean();
  if (!job) throw ApiError.notFound('Job not found', 'NOT_FOUND');
  return job;
}

/** Test helper: stop all pending timers (records stay in the DB). */
export function clearAllTimers() {
  for (const t of timers.values()) clearTimeout(t);
  timers.clear();
}

export const inProcessQueue = { driver: 'in_process', enqueue, processJob, listJobs, getJob, clearAllTimers };

export default inProcessQueue;
