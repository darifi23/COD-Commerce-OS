// AI usage — Phase 5 §5.4. One row per gateway call (including calls
// blocked by a workspace limit, status 'limited', so limit behaviour is
// auditable). Cost is integer centimes; the deterministic provider always
// costs 0, mock_llm costs per the fixed mock rate table in
// services/ai/gateway.js. No real LLM SDK is used anywhere.
import mongoose from 'mongoose';

const { Schema } = mongoose;

export const AI_PROVIDERS = Object.freeze(['deterministic', 'mock_llm']);

export const AI_USAGE_STATUSES = Object.freeze(['completed', 'failed', 'limited']);

const aiUsageSchema = new Schema(
  {
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
    provider: { type: String, enum: AI_PROVIDERS, required: true },
    model: { type: String, required: true, maxlength: 100 },
    feature: { type: String, required: true, maxlength: 100 },
    tokensIn: { type: Number, default: 0, min: 0, validate: Number.isInteger },
    tokensOut: { type: Number, default: 0, min: 0, validate: Number.isInteger },
    costMinor: { type: Number, default: 0, min: 0, validate: Number.isInteger },
    status: { type: String, enum: AI_USAGE_STATUSES, required: true, default: 'completed' },
    error: { type: String, default: null, maxlength: 1000 },
    requestedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

aiUsageSchema.index({ workspaceId: 1, createdAt: -1 }, { name: 'ai_usage_ws_created' });
aiUsageSchema.index({ workspaceId: 1, feature: 1, createdAt: -1 }, { name: 'ai_usage_ws_feature_created' });

export default mongoose.model('AIUsage', aiUsageSchema);
