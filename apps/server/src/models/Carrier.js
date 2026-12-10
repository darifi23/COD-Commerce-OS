// Carriers — DATABASE_SCHEMA.md §12. Workspace-scoped carrier
// configuration: one row per carrier the merchant uses. Credentials are
// referenced, never stored in plaintext: `credentialsRef` holds the
// Integration _id (or a vault key ID), never the secret itself.
//
// BLOCKER (Phase 4, 2026-12-10): no first carrier has been chosen by Waha
// and no carrier account/sandbox exists. Only the `mock` carrier adapter
// is implemented (see adapters/carriers/mock.js); a web search on
// 2026-12-10 found no verifiable public sandbox/docs for Amana (Barid
// Al-Maghrib) — the results were unrelated companies (an AI-agent product,
// a bank, a trading platform) and a tracking aggregator. No live carrier
// is claimed anywhere in this codebase.
import mongoose from 'mongoose';

const { Schema } = mongoose;

const carrierSchema = new Schema(
  {
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
    name: { type: String, required: true, trim: true, maxlength: 100 },
    // Adapter key: selects the file in adapters/carriers/<code>.js.
    // 'mock' is the only implemented adapter in Phase 4.
    code: { type: String, required: true, lowercase: true, trim: true, maxlength: 50 },
    status: { type: String, enum: ['active', 'inactive'], default: 'active' },
    credentialsRef: { type: String, default: null },
    config: { type: Schema.Types.Mixed, default: {} },
    settlementDelayDays: { type: Number, default: 7, min: 0 },
    codFeeMinor: { type: Number, default: 0, min: 0, validate: Number.isInteger },
    returnFeeMinor: { type: Number, default: 0, min: 0, validate: Number.isInteger },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

carrierSchema.index({ workspaceId: 1, code: 1 }, { unique: true, name: 'carriers_workspace_code_unique' });
carrierSchema.index({ workspaceId: 1, status: 1 }, { name: 'carriers_workspace_status' });

export default mongoose.model('Carrier', carrierSchema);
