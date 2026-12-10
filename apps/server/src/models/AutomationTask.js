// Automation tasks — Phase 5 §5.1. Plain follow-up tasks created by
// automation actions (create_task) or by hand. A task never changes order
// status or money; it is a reminder a human acts on.
import mongoose from 'mongoose';

const { Schema } = mongoose;

export const AUTOMATION_TASK_STATUSES = Object.freeze(['open', 'done']);

const automationTaskSchema = new Schema(
  {
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', default: null },
    ruleId: { type: Schema.Types.ObjectId, ref: 'AutomationRule', default: null },
    runId: { type: Schema.Types.ObjectId, ref: 'AutomationRun', default: null },
    title: { type: String, required: true, trim: true, maxlength: 300 },
    note: { type: String, default: '', maxlength: 2000 },
    dueAt: { type: Date, default: null },
    status: { type: String, enum: AUTOMATION_TASK_STATUSES, required: true, default: 'open' },
    completedAt: { type: Date, default: null },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true },
);

automationTaskSchema.index({ workspaceId: 1, status: 1, dueAt: 1 }, { name: 'auto_tasks_ws_status_due' });
automationTaskSchema.index(
  { workspaceId: 1, orderId: 1, createdAt: -1 },
  { name: 'auto_tasks_ws_order_created' },
);
automationTaskSchema.index({ workspaceId: 1, createdAt: -1 }, { name: 'auto_tasks_ws_created' });

export default mongoose.model('AutomationTask', automationTaskSchema);
