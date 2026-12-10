// JobRecord — persisted job runs (SYSTEM_ARCHITECTURE §10.1). The queue
// interface (jobs/queue.js) writes one row per enqueued job so a restart
// does not silently lose work and so GET /api/v1/jobs can observe it.
// Statuses: pending → running → completed | failed → (retry) pending …
// after maxAttempts a failure becomes `dead` (dead-letter, listable).
import mongoose from 'mongoose';

const { Schema } = mongoose;

export const JOB_STATUSES = Object.freeze(['pending', 'running', 'completed', 'failed', 'dead']);

const jobRecordSchema = new Schema(
  {
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', default: null },
    name: { type: String, required: true, trim: true, maxlength: 100 },
    // Bounded payload (≤ ~8 KB in practice); never contains secrets.
    payload: { type: Schema.Types.Mixed, default: {} },
    status: { type: String, enum: JOB_STATUSES, required: true, default: 'pending' },
    attempts: { type: Number, default: 0, min: 0 },
    maxAttempts: { type: Number, default: 3, min: 1 },
    backoffMs: { type: Number, default: 1000, min: 0 },
    nextRunAt: { type: Date, default: null },
    lastError: { type: String, default: null, maxlength: 2000 },
    result: { type: Schema.Types.Mixed, default: null },
    idempotencyKey: { type: String, default: null },
    driver: { type: String, default: 'in_process' },
    startedAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
    deadAt: { type: Date, default: null },
  },
  { timestamps: true },
);

// Partial (not sparse) — see Order.js: a sparse unique index rejects a
// second explicit null, and idempotencyKey defaults to null.
jobRecordSchema.index(
  { workspaceId: 1, idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: { idempotencyKey: { $type: 'string' } },
    name: 'jobs_workspace_idem_partial',
  },
);
jobRecordSchema.index(
  { workspaceId: 1, status: 1, createdAt: -1 },
  { name: 'jobs_workspace_status_created' },
);
jobRecordSchema.index({ workspaceId: 1, name: 1, createdAt: -1 }, { name: 'jobs_workspace_name_created' });

export default mongoose.model('JobRecord', jobRecordSchema);
