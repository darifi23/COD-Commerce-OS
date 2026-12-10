// Expenses — DATABASE_SCHEMA.md §18. Any cost not already on an order:
// advertising, packaging bought in bulk, fees, rent, salaries, other.
// Money is integer centimes (amountMinor, min 1); currency defaults MAD.
// API docs §10.1 calls the field `category`; the schema calls it `type`
// with `category` as a free-text sub-category. Both are accepted at the API
// boundary and normalised here: `type` is the enum, `category` the sub-label.
import mongoose from 'mongoose';

const { Schema } = mongoose;

export const EXPENSE_TYPES = Object.freeze([
  'advertising',
  'packaging',
  'shipping',
  'return_shipping',
  'fees',
  'rent',
  'salaries',
  'software',
  'tools',
  'other',
]);

export const AD_PLATFORMS = Object.freeze(['meta', 'tiktok', 'google', 'snapchat', 'other']);

export const AD_ALLOCATION_MODES = Object.freeze([
  'per_order',
  'per_delivered_order',
  'revenue_based',
  'manual',
]);

const expenseSchema = new Schema(
  {
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
    type: { type: String, enum: EXPENSE_TYPES, required: true },
    category: { type: String, trim: true, maxlength: 100, default: '' },
    amountMinor: {
      type: Number,
      required: true,
      min: 1,
      validate: { validator: Number.isInteger, message: 'Money must be an integer number of minor units' },
    },
    currency: { type: String, default: 'MAD' },
    date: { type: Date, required: true },
    description: { type: String, maxlength: 1000, default: '' },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', default: null },
    adPlatform: { type: String, enum: [...AD_PLATFORMS, null], default: null },
    adCampaignRef: { type: String, default: null },
    allocation: { type: String, enum: [...AD_ALLOCATION_MODES, null], default: null },
    allocatedOrderIds: { type: [Schema.Types.ObjectId], default: [] },
    receiptKey: { type: String, default: null },
    status: { type: String, enum: ['active', 'voided'], default: 'active' },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    idempotencyKey: { type: String, default: null },
  },
  { timestamps: true },
);

expenseSchema.index({ workspaceId: 1, date: -1 }, { name: 'expenses_workspace_date' });
expenseSchema.index({ workspaceId: 1, type: 1, date: -1 }, { name: 'expenses_workspace_type_date' });
expenseSchema.index({ workspaceId: 1, orderId: 1 }, { name: 'expenses_workspace_order' });
// Partial (not sparse) — see Order.js: a sparse unique index rejects a
// second explicit null, and idempotencyKey defaults to null.
expenseSchema.index(
  { workspaceId: 1, idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: { idempotencyKey: { $type: 'string' } },
    name: 'expenses_workspace_idem_unique_partial',
  },
);

export default mongoose.model('Expense', expenseSchema);
