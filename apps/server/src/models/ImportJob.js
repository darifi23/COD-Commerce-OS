// ImportJobs — DATABASE_SCHEMA.md §8.4. One row per CSV import.
// The original file's raw rows are retained (cap 10,000/import) so a job
// can be reprocessed without re-upload. The stored per-row `errors` list
// is capped at 50 (Phase 2 brief) — the schema's 500-row cap is noted as
// a deviation in the Phase 2 delivery report; errorCount is exact.
import mongoose from 'mongoose';

const { Schema } = mongoose;

const importErrorSchema = new Schema(
  {
    rowNumber: { type: Number, required: true },
    field: { type: String, default: null },
    message: { type: String, required: true },
    raw: { type: Schema.Types.Mixed, default: null },
  },
  { _id: false },
);

const importJobSchema = new Schema(
  {
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
    kind: { type: String, enum: ['orders'], required: true, default: 'orders' },
    fileName: { type: String, required: true },
    fileKey: { type: String, default: null },
    status: {
      type: String,
      enum: ['pending', 'processing', 'completed', 'failed'],
      required: true,
      default: 'pending',
    },
    totalRows: { type: Number, default: 0, min: 0 },
    createdCount: { type: Number, default: 0, min: 0 },
    duplicateCount: { type: Number, default: 0, min: 0 },
    errorCount: { type: Number, default: 0, min: 0 },
    errors: { type: [importErrorSchema], default: [] },
    rawRows: { type: [Schema.Types.Mixed], default: [] },
    storeId: { type: Schema.Types.ObjectId, ref: 'Store', default: null },
    defaultSource: { type: String, default: 'csv' },
    completedAt: { type: Date, default: null },
  },
  { timestamps: true, suppressReservedKeysWarning: true },
);

importJobSchema.index({ workspaceId: 1, createdAt: -1 }, { name: 'import_jobs_workspace_created' });
importJobSchema.index(
  { workspaceId: 1, status: 1, createdAt: -1 },
  { name: 'import_jobs_workspace_status_created' },
);

export default mongoose.model('ImportJob', importJobSchema);
