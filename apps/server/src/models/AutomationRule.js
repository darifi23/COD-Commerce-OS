// Automation rules — Phase 5 §5.1. Deterministic trigger + conditions +
// actions. Risky actions (anything that would change order status or
// money) are NOT available as automation actions — see
// services/automationService.js ACTION_TYPES.
import mongoose from 'mongoose';

const { Schema } = mongoose;

export const AUTOMATION_TRIGGERS = Object.freeze([
  'order_created',
  'order_status_changed',
  'order_delivered',
  'order_no_answer',
  'order_returned',
  'order_high_value',
]);

export const CONDITION_FIELDS = Object.freeze([
  'totalMinor',
  'status',
  'city',
  'source',
  'paymentStatus',
  'shippingStatus',
  'customerReturnRate',
  'customerTotalOrders',
  'customerDeliveredOrders',
  'customerCancelledOrders',
  'customerReturnedOrders',
  'confirmationAttempts',
]);

export const CONDITION_OPERATORS = Object.freeze([
  'eq',
  'ne',
  'gt',
  'gte',
  'lt',
  'lte',
  'contains',
  'in',
  'not_in',
]);

// Deterministic actions only. Anything that would change order status or
// money is deliberately absent from this list.
export const AUTOMATION_ACTION_TYPES = Object.freeze([
  'send_whatsapp_template',
  'create_task',
  'send_internal_note',
  'add_order_note',
  'set_order_tag',
]);

const conditionSchema = new Schema(
  {
    field: { type: String, enum: CONDITION_FIELDS, required: true },
    operator: { type: String, enum: CONDITION_OPERATORS, required: true },
    value: { type: Schema.Types.Mixed, required: true },
  },
  { _id: false },
);

const actionSchema = new Schema(
  {
    type: { type: String, enum: AUTOMATION_ACTION_TYPES, required: true },
    // send_whatsapp_template
    templateName: { type: String, default: null, maxlength: 120 },
    templateLanguage: { type: String, default: 'en', maxlength: 20 },
    params: { type: [String], default: [] },
    // create_task / notes
    title: { type: String, default: null, maxlength: 300 },
    note: { type: String, default: null, maxlength: 2000 },
    dueHours: { type: Number, default: 24, min: 0, max: 720 },
    // set_order_tag
    tag: { type: String, default: null, maxlength: 60 },
  },
  { _id: false },
);

const automationRuleSchema = new Schema(
  {
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
    name: { type: String, required: true, trim: true, maxlength: 200 },
    // Key of the starter template this rule was seeded from, if any
    // (templates/seed is idempotent on this field).
    templateKey: { type: String, default: null, maxlength: 100 },
    trigger: { type: String, enum: AUTOMATION_TRIGGERS, required: true },
    // AND semantics: every condition must match for the rule to fire.
    conditions: { type: [conditionSchema], default: [] },
    actions: { type: [actionSchema], required: true },
    enabled: { type: Boolean, default: false },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true },
);

automationRuleSchema.index(
  { workspaceId: 1, trigger: 1, enabled: 1 },
  { name: 'auto_rules_ws_trigger_enabled' },
);
automationRuleSchema.index(
  { workspaceId: 1, templateKey: 1 },
  {
    unique: true,
    partialFilterExpression: { templateKey: { $type: 'string' } },
    name: 'auto_rules_ws_template_partial',
  },
);

export default mongoose.model('AutomationRule', automationRuleSchema);
