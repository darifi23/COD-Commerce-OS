// Automation runs — Phase 5 §5.1. One row per (rule, order, trigger
// event); the idempotency key ruleId+orderId+eventId guarantees at most
// one run per rule per order per trigger event. Status `dead` is the
// dead-letter state after the jobs queue exhausts its retries.
import mongoose from 'mongoose';

const { Schema } = mongoose;

export const AUTOMATION_RUN_STATUSES = Object.freeze(['queued', 'running', 'succeeded', 'failed', 'dead']);

const automationRunSchema = new Schema(
  {
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
    ruleId: { type: Schema.Types.ObjectId, ref: 'AutomationRule', required: true },
    triggerEvent: { type: String, required: true, maxlength: 100 },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', default: null },
    eventId: { type: String, default: null, maxlength: 200 },
    status: { type: String, enum: AUTOMATION_RUN_STATUSES, required: true, default: 'queued' },
    attempts: { type: Number, default: 0, min: 0 },
    maxAttempts: { type: Number, default: 3, min: 1 },
    depth: { type: Number, default: 0, min: 0 },
    error: { type: String, default: null, maxlength: 2000 },
    result: { type: Schema.Types.Mixed, default: null },
    idempotencyKey: { type: String, required: true, maxlength: 300 },
  },
  { timestamps: true },
);

automationRunSchema.index(
  { workspaceId: 1, idempotencyKey: 1 },
  { unique: true, name: 'auto_runs_ws_idem_unique' },
);
automationRunSchema.index(
  { workspaceId: 1, ruleId: 1, createdAt: -1 },
  { name: 'auto_runs_ws_rule_created' },
);
automationRunSchema.index(
  { workspaceId: 1, orderId: 1, createdAt: -1 },
  { name: 'auto_runs_ws_order_created' },
);
automationRunSchema.index(
  { workspaceId: 1, status: 1, createdAt: -1 },
  { name: 'auto_runs_ws_status_created' },
);

export default mongoose.model('AutomationRun', automationRunSchema);
