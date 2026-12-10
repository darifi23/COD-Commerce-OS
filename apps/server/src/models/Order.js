// Orders — DATABASE_SCHEMA.md §8. Money fields are frozen snapshots taken
// at creation. Items are embedded subdocuments (bounded, ≤ ~20 lines —
// DATABASE_SCHEMA §0.4 allows bounded snapshots; the Phase 2 brief
// specifies embedded items, diverging from §9's separate OrderItems
// collection — see the Phase 2 delivery report).
import mongoose from 'mongoose';
import {
  ORDER_STATUSES,
  PAYMENT_STATUSES,
  SHIPPING_STATUSES,
} from '../../../../packages/shared/src/orderStatus.js';

const { Schema } = mongoose;

const intMinor = (required = false, def) => ({
  type: Number,
  required,
  ...(def !== undefined ? { default: def } : {}),
  min: 0,
  validate: { validator: Number.isInteger, message: 'Money must be an integer number of minor units' },
});

const orderItemSchema = new Schema(
  {
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
    variantId: { type: Schema.Types.ObjectId, ref: 'ProductVariant', required: true },
    sku: { type: String, required: true },
    name: { type: String, required: true },
    attributesSnapshot: {
      colour: { type: String, default: null },
      size: { type: String, default: null },
    },
    quantity: { type: Number, required: true, min: 1, validate: Number.isInteger },
    unitPriceMinor: intMinor(true),
    unitCostMinor: intMinor(true),
    discountMinor: intMinor(false, 0),
    lineTotalMinor: intMinor(true),
    currency: { type: String, default: 'MAD' },
    returnedQuantity: { type: Number, default: 0, min: 0 },
  },
  { _id: false },
);

const customerSnapshotSchema = new Schema(
  {
    firstName: { type: String, required: true },
    lastName: { type: String, default: '' },
    phone: { type: String, required: true },
    phoneRaw: { type: String, default: null },
    email: { type: String, default: null },
    city: { type: String, default: null },
    address: { type: String, default: null },
    notes: { type: String, default: '' },
  },
  { _id: false },
);

const orderSchema = new Schema(
  {
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
    storeId: { type: Schema.Types.ObjectId, ref: 'Store', required: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true },
    orderNumber: { type: String, required: true },
    externalOrderId: { type: String, default: null },
    source: {
      type: String,
      enum: ['manual', 'website', 'youcan', 'shopify', 'whatsapp', 'instagram', 'csv'],
      required: true,
      default: 'manual',
    },
    status: { type: String, enum: ORDER_STATUSES, required: true, default: 'new' },
    paymentStatus: { type: String, enum: PAYMENT_STATUSES, required: true, default: 'cod_pending' },
    shippingStatus: { type: String, enum: SHIPPING_STATUSES, required: true, default: 'not_shipped' },
    customerSnapshot: { type: customerSnapshotSchema, required: true },
    city: { type: String, required: true },
    address: { type: String, required: true },
    notes: { type: String, default: '', maxlength: 2000 },
    customerNotes: { type: String, default: '', maxlength: 2000 },
    items: { type: [orderItemSchema], required: true },
    subtotalMinor: intMinor(true),
    discountMinor: intMinor(false, 0),
    shippingFeeMinor: intMinor(false, 0),
    totalMinor: intMinor(true),
    currency: { type: String, default: 'MAD' },
    codAmountMinor: intMinor(true),
    productCostMinor: intMinor(false, 0),
    packagingCostMinor: intMinor(false, 0),
    outboundShippingCostMinor: intMinor(false, 0),
    returnShippingCostMinor: intMinor(false, 0),
    expectedCodMinor: intMinor(true),
    deliveredCodMinor: intMinor(false, 0),
    settledMinor: intMinor(false, 0),
    duplicateKey: { type: String, required: true },
    duplicateOfOrderId: { type: Schema.Types.ObjectId, ref: 'Order', default: null },
    duplicateResolution: {
      type: String,
      enum: ['pending', 'not_duplicate', 'duplicate_cancel'],
      default: null,
    },
    importId: { type: Schema.Types.ObjectId, ref: 'ImportJob', default: null },
    importRowNumber: { type: Number, default: null },
    tags: { type: [String], default: [] },
    carrierId: { type: Schema.Types.ObjectId, default: null },
    confirmationAttempts: { type: Number, default: 0, min: 0 },
    confirmedAt: { type: Date, default: null },
    shippedAt: { type: Date, default: null },
    deliveredAt: { type: Date, default: null },
    cancelledAt: { type: Date, default: null },
    returnedAt: { type: Date, default: null },
    confirmedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    deliveredBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

orderSchema.index(
  { workspaceId: 1, orderNumber: 1 },
  { unique: true, name: 'orders_workspace_number_unique' },
);
orderSchema.index(
  { workspaceId: 1, externalOrderId: 1 },
  // Partial (not sparse): a sparse unique index treats an explicit null
  // as a value, so a second order without an externalOrderId in the same
  // workspace fails with 11000 (QA 2026-12-10: reconciliation test flaked
  // on exactly this). The partial filter only indexes real string ids,
  // so duplicate externalOrderIds are still rejected.
  {
    unique: true,
    partialFilterExpression: { externalOrderId: { $type: 'string' } },
    name: 'orders_workspace_external_unique_partial',
  },
);
orderSchema.index(
  { workspaceId: 1, duplicateKey: 1, createdAt: -1 },
  { name: 'orders_workspace_dupkey_created' },
);
orderSchema.index({ workspaceId: 1, createdAt: -1 }, { name: 'orders_workspace_created' });
orderSchema.index({ workspaceId: 1, status: 1, createdAt: -1 }, { name: 'orders_workspace_status_created' });
orderSchema.index(
  { workspaceId: 1, paymentStatus: 1, createdAt: -1 },
  { name: 'orders_workspace_payment_created' },
);
orderSchema.index(
  { workspaceId: 1, shippingStatus: 1, createdAt: -1 },
  { name: 'orders_workspace_shipping_created' },
);
orderSchema.index(
  { workspaceId: 1, customerId: 1, createdAt: -1 },
  { name: 'orders_workspace_customer_created' },
);
orderSchema.index(
  { workspaceId: 1, 'customerSnapshot.phone': 1, createdAt: -1 },
  { name: 'orders_workspace_phone_created' },
);
orderSchema.index({ workspaceId: 1, city: 1, status: 1 }, { name: 'orders_workspace_city_status' });
orderSchema.index({ workspaceId: 1, storeId: 1, createdAt: -1 }, { name: 'orders_workspace_store_created' });
orderSchema.index({ workspaceId: 1, source: 1, createdAt: -1 }, { name: 'orders_workspace_source_created' });
orderSchema.index(
  {
    workspaceId: 1,
    'customerSnapshot.firstName': 'text',
    'customerSnapshot.lastName': 'text',
    'customerSnapshot.phone': 'text',
    orderNumber: 'text',
  },
  { name: 'orders_workspace_text' },
);

export default mongoose.model('Order', orderSchema);
