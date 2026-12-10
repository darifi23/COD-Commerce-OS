// Returns — Phase 5 §5.3. Full return/exchange workflow. This SUPERSEDES
// the Phase 3 finance-only endpoint POST /api/v1/finance/returns/:orderId
// (kept working for backwards compatibility): that endpoint records only
// the finance effect, while a Return record tracks the whole workflow
// (request → approve → receive/restock → exchange/refund) and reuses the
// same finance path so return shipping is costed exactly once and a
// settled order's settlement is reversed exactly once (idempotent ledger
// keys — see services/returnsService.js).
import mongoose from 'mongoose';

const { Schema } = mongoose;

export const RETURN_REASONS = Object.freeze([
  'damaged',
  'wrong_item',
  'size_fit',
  'customer_refused',
  'other',
]);

export const RETURN_STATUSES = Object.freeze([
  'requested',
  'approved',
  'received',
  'restocked',
  'exchanged',
  'refunded',
  'rejected',
]);

const returnItemSchema = new Schema(
  {
    variantId: { type: Schema.Types.ObjectId, ref: 'ProductVariant', required: true },
    productId: { type: Schema.Types.ObjectId, ref: 'Product', default: null },
    quantity: { type: Number, required: true, min: 1, validate: Number.isInteger },
  },
  { _id: false },
);

const returnHistorySchema = new Schema(
  {
    status: { type: String, enum: RETURN_STATUSES, required: true },
    at: { type: Date, default: () => new Date() },
    by: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    note: { type: String, default: '', maxlength: 1000 },
  },
  { _id: false },
);

const returnSchema = new Schema(
  {
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', required: true },
    reason: { type: String, enum: RETURN_REASONS, required: true },
    status: { type: String, enum: RETURN_STATUSES, required: true, default: 'requested' },
    items: { type: [returnItemSchema], required: true },
    restock: { type: Boolean, default: true },
    returnShippingMinor: { type: Number, default: 0, min: 0, validate: Number.isInteger },
    notes: { type: String, default: '', maxlength: 2000 },
    // True once the finance effect (delivered reversal + return shipping,
    // settlement reversal if settled) has been applied — guards against
    // double-counting if refund/exchange is retried.
    financeApplied: { type: Boolean, default: false },
    replacementOrderId: { type: Schema.Types.ObjectId, ref: 'Order', default: null },
    requestedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    history: { type: [returnHistorySchema], default: [] },
  },
  { timestamps: true },
);

returnSchema.index({ workspaceId: 1, orderId: 1, createdAt: -1 }, { name: 'returns_ws_order_created' });
returnSchema.index({ workspaceId: 1, status: 1, createdAt: -1 }, { name: 'returns_ws_status_created' });

export default mongoose.model('Return', returnSchema);
