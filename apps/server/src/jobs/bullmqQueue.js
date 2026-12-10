// BullMQ + Redis queue — the SCALE implementation (SYSTEM_ARCHITECTURE
// §10.1). Used ONLY when QUEUE_DRIVER=bullmq AND REDIS_URL are both set;
// otherwise the in-process queue is the default and this module is never
// loaded (its imports are dynamic, so `bullmq`/`ioredis` are not required
// at runtime unless this driver is selected).
//
// Cost/security note (master prompt §4 — new-dependency decision):
// BullMQ needs a Redis instance (a hosted cost; Redis must be on a
// private network with AUTH + TLS in production). It is needed only when
// a second server instance or sustained background volume exists; until
// then the in-process queue is the default. Same `enqueue` interface and
// same handlers as the in-process driver — switching drivers is a config
// change, not a code change.
import JobRecord from '../models/JobRecord.js';
import { getHandler } from './handlers/index.js';
import { ApiError } from '../../../../packages/shared/src/errors.js';

let queueInstance = null;
let workerInstance = null;
let connection = null;

async function ensure() {
  if (queueInstance) return queueInstance;
  const [{ Queue, Worker }, { default: IORedis }] = await Promise.all([import('bullmq'), import('ioredis')]);
  const redisUrl = process.env.REDIS_URL;
  if (!redisUrl) throw new Error('REDIS_URL is required for QUEUE_DRIVER=bullmq');
  connection = new IORedis(redisUrl, { maxRetriesPerRequest: null });
  queueInstance = new Queue('cod-commerce-os', { connection });
  workerInstance = new Worker(
    'cod-commerce-os',
    async (job) => {
      const handler = getHandler(job.name);
      if (!handler) throw new Error(`No handler registered for job: ${job.name}`);
      const record = await JobRecord.findById(job.data.jobRecordId).exec();
      if (record) {
        record.status = 'running';
        record.attempts = job.attemptsMade + 1;
        record.startedAt = new Date();
        await record.save();
      }
      const result = await handler(job.data.payload ?? {}, {
        attempt: job.attemptsMade + 1,
        maxAttempts: job.opts.attempts ?? 3,
        jobId: job.data.jobRecordId,
      });
      if (record) {
        record.status = 'completed';
        record.result = result ?? null;
        record.completedAt = new Date();
        record.lastError = null;
        await record.save();
      }
      return result;
    },
    { connection },
  );
  workerInstance.on('failed', async (job, err) => {
    if (!job) return;
    const record = await JobRecord.findById(job.data.jobRecordId).exec();
    if (!record) return;
    record.lastError = String(err?.message || 'Job failed').slice(0, 2000);
    const attemptsLeft = (job.opts.attempts ?? 3) - job.attemptsMade;
    if (attemptsLeft <= 1) {
      record.status = 'dead';
      record.deadAt = new Date();
    } else {
      record.status = 'failed';
    }
    await record.save();
  });
  return queueInstance;
}

export async function enqueue(name, payload = {}, opts = {}) {
  if (!getHandler(name)) {
    throw ApiError.badRequest(`Unknown job type: ${name}`, 'VALIDATION_ERROR', [
      { field: 'name', message: 'Known job types: whatsapp.send, carrier.sync, integration.sync' },
    ]);
  }
  const queue = await ensure();
  const maxAttempts = opts.attempts ?? opts.maxAttempts ?? 3;
  const record = await JobRecord.create({
    workspaceId: opts.workspaceId ?? null,
    name,
    payload,
    status: 'pending',
    attempts: 0,
    maxAttempts,
    backoffMs: opts.backoffMs ?? 1000,
    nextRunAt: new Date(Date.now() + (opts.delayMs ?? 0)),
    idempotencyKey: opts.idempotencyKey ?? null,
    driver: 'bullmq',
  });
  await queue.add(
    name,
    { jobRecordId: String(record._id), payload },
    {
      jobId: String(record._id),
      attempts: maxAttempts,
      backoff: { type: 'exponential', delay: opts.backoffMs ?? 1000 },
      delay: opts.delayMs ?? 0,
    },
  );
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

/** Start the BullMQ worker (called from src/index.js when this driver is active). */
export async function startWorker() {
  await ensure();
  return workerInstance;
}

export async function close() {
  if (workerInstance) await workerInstance.close();
  if (queueInstance) await queueInstance.close();
  if (connection) connection.disconnect();
  queueInstance = null;
  workerInstance = null;
  connection = null;
}

export const bullmqQueue = { driver: 'bullmq', enqueue, listJobs, getJob, startWorker, close };

export default bullmqQueue;
