// Customers — DATABASE_SCHEMA.md §7. Keyed by normalised phone per
// workspace. Metrics are denormalised caches recomputed from Orders by
// customersService.recomputeMetrics — never typed in by hand.
import mongoose from 'mongoose';

const { Schema } = mongoose;

const metricsSchema = new Schema(
  {
    totalOrders: { type: Number, default: 0, min: 0 },
    deliveredOrders: { type: Number, default: 0, min: 0 },
    cancelledOrders: { type: Number, default: 0, min: 0 },
    returnedOrders: { type: Number, default: 0, min: 0 },
    noAnswerOrders: { type: Number, default: 0, min: 0 },
    // The only float in the schema — a ratio, never money.
    // returnedOrders / max(deliveredOrders + returnedOrders, 1), 4 dp.
    returnRate: { type: Number, default: 0, min: 0, max: 1 },
    totalDeliveredRevenueMinor: { type: Number, default: 0, min: 0 },
    totalSpentMinor: { type: Number, default: 0, min: 0 },
    lastOrderAt: { type: Date, default: null },
    firstOrderAt: { type: Date, default: null },
  },
  { _id: false },
);

const customerSchema = new Schema(
  {
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
    firstName: { type: String, required: true, trim: true, maxlength: 100 },
    lastName: { type: String, default: '', trim: true, maxlength: 100 },
    phone: { type: String, required: true, trim: true },
    phoneRaw: { type: String, default: null },
    phoneSecondary: { type: String, default: null, trim: true },
    email: { type: String, default: null, lowercase: true, trim: true },
    city: { type: String, default: null, trim: true, maxlength: 100 },
    address: { type: String, default: null, maxlength: 500 },
    notes: { type: String, default: '', maxlength: 5000 },
    tags: { type: [String], default: [] },
    whatsappConsent: {
      type: String,
      enum: ['granted', 'denied', 'unknown'],
      default: 'unknown',
    },
    consentedAt: { type: Date, default: null },
    consentSource: {
      type: String,
      enum: ['order_form', 'whatsapp', 'manual', 'import', null],
      default: null,
    },
    metrics: { type: metricsSchema, default: () => ({}) },
    metricsUpdatedAt: { type: Date, default: null },
    anonymisedAt: { type: Date, default: null },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

customerSchema.index(
  { workspaceId: 1, phone: 1 },
  { unique: true, name: 'customers_workspace_phone_unique' },
);
customerSchema.index(
  { workspaceId: 1, phoneSecondary: 1 },
  { sparse: true, name: 'customers_workspace_phone2_sparse' },
);
customerSchema.index({ workspaceId: 1, createdAt: -1 }, { name: 'customers_workspace_created' });
customerSchema.index(
  { workspaceId: 1, city: 1, createdAt: -1 },
  { name: 'customers_workspace_city_created' },
);
customerSchema.index(
  { workspaceId: 1, firstName: 'text', lastName: 'text', phone: 'text' },
  { name: 'customers_workspace_text' },
);

export default mongoose.model('Customer', customerSchema);
