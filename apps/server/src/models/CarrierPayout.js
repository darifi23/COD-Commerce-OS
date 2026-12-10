// CarrierPayouts — DATABASE_SCHEMA.md §19. One settlement from a carrier,
// matched against delivered orders. Reconciliation is a MATCHING process:
// only matched lines move an order paymentStatus collected → settled and
// write a settled_cod ledger entry.
//
// Deviation from schema §19 (no Carrier collection exists in Phase 3):
// `carrierName` (string) is the required carrier identifier; `carrierId` is
// an optional free-form reference kept for a future Carrier model. Status
// enum follows the Phase 3 brief: pending / received / disputed (schema §19
// uses pending / partially_reconciled / reconciled / disputed — see the
// Phase 3 delivery report).
import mongoose from 'mongoose';

const { Schema } = mongoose;

const intMinor = (required = false, def) => ({
  type: Number,
  required,
  ...(def !== undefined ? { default: def } : {}),
  min: 0,
  validate: { validator: Number.isInteger, message: 'Money must be an integer number of minor units' },
});

const payoutLineSchema = new Schema(
  {
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', required: true },
    orderNumber: { type: String, required: true },
    expectedMinor: intMinor(true),
    receivedMinor: intMinor(true),
    status: {
      type: String,
      enum: ['matched', 'missing', 'amount_mismatch', 'duplicate', 'unexpected'],
      default: 'matched',
    },
    note: { type: String, default: '' },
  },
  { _id: false },
);

const carrierPayoutSchema = new Schema(
  {
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
    carrierName: { type: String, required: true, trim: true, maxlength: 100 },
    carrierId: { type: String, default: null },
    payoutReference: { type: String, required: true, trim: true, maxlength: 200 },
    payoutDate: { type: Date, required: true },
    periodStart: { type: Date, default: null },
    periodEnd: { type: Date, default: null },
    status: { type: String, enum: ['pending', 'received', 'disputed'], required: true, default: 'received' },
    amountMinor: intMinor(true),
    expectedAmountMinor: intMinor(true),
    receivedAmountMinor: intMinor(true),
    feesMinor: intMinor(false, 0),
    currency: { type: String, default: 'MAD' },
    lines: { type: [payoutLineSchema], default: [] },
    outstandingMinor: intMinor(false, 0),
    note: { type: String, default: '', maxlength: 2000 },
    statementKey: { type: String, default: null },
    reconciledBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    reconciledAt: { type: Date, default: null },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true },
);

carrierPayoutSchema.index(
  { workspaceId: 1, payoutReference: 1 },
  { unique: true, name: 'payouts_workspace_reference_unique' },
);
carrierPayoutSchema.index(
  { workspaceId: 1, carrierName: 1, payoutDate: -1 },
  { name: 'payouts_workspace_carrier_date' },
);
carrierPayoutSchema.index(
  { workspaceId: 1, status: 1, createdAt: -1 },
  { name: 'payouts_workspace_status_created' },
);

export default mongoose.model('CarrierPayout', carrierPayoutSchema);
