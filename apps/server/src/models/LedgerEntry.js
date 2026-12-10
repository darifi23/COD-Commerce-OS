// LedgerEntries — DATABASE_SCHEMA.md §18.1 (supporting collection).
// Append-only: one entry per money movement. Never updated, never deleted;
// a correction is a new entry (status 'reversed' + reversesEntryId).
// Convention (normative, §18.1): revenue / settlement entries are POSITIVE,
// cost entries are NEGATIVE, so Σ amountMinor over a period = net cash effect.
import mongoose from 'mongoose';

const { Schema } = mongoose;

export const LEDGER_TYPES = Object.freeze([
  'expected_cod',
  'delivered_cod',
  'settled_cod',
  'product_cost',
  'shipping_cost',
  'packaging_cost',
  'return_shipping_cost',
  'advertising_cost',
  'fee',
  'other_expense',
  'refund',
  'adjustment',
]);

const ledgerEntrySchema = new Schema(
  {
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', default: null },
    expenseId: { type: Schema.Types.ObjectId, ref: 'Expense', default: null },
    payoutId: { type: Schema.Types.ObjectId, ref: 'CarrierPayout', default: null },
    type: { type: String, enum: LEDGER_TYPES, required: true },
    amountMinor: {
      type: Number,
      required: true,
      validate: { validator: Number.isInteger, message: 'Money must be an integer number of minor units' },
    },
    currency: { type: String, default: 'MAD' },
    date: { type: Date, required: true },
    status: { type: String, enum: ['pending', 'posted', 'reversed'], default: 'posted' },
    reversesEntryId: { type: Schema.Types.ObjectId, ref: 'LedgerEntry', default: null },
    idempotencyKey: { type: String, default: null },
    direction: { type: String, enum: ['credit', 'debit'], required: true },
    source: { type: String, default: null },
    reference: { type: String, default: null },
    note: { type: String, default: '' },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true },
);

// Partial (not sparse) — see Order.js: a sparse unique index rejects a
// second explicit null, and idempotencyKey defaults to null.
ledgerEntrySchema.index(
  { workspaceId: 1, idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: { idempotencyKey: { $type: 'string' } },
    name: 'ledger_workspace_idem_unique_partial',
  },
);
ledgerEntrySchema.index({ workspaceId: 1, date: -1 }, { name: 'ledger_workspace_date' });
ledgerEntrySchema.index({ workspaceId: 1, orderId: 1, type: 1 }, { name: 'ledger_workspace_order_type' });
ledgerEntrySchema.index({ workspaceId: 1, type: 1, date: -1 }, { name: 'ledger_workspace_type_date' });

export default mongoose.model('LedgerEntry', ledgerEntrySchema);
