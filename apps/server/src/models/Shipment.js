// Shipments — DATABASE_SCHEMA.md §11. One parcel movement for an order
// (usually 1:1 in the MVP; the collection supports split shipments later).
import mongoose from 'mongoose';

const { Schema } = mongoose;

export const SHIPMENT_STATUSES = Object.freeze([
  'created',
  'label_printed',
  'picked_up',
  'in_transit',
  'out_for_delivery',
  'delivery_problem',
  'delivered',
  'returned_to_sender',
  'cancelled',
]);

const shipmentSchema = new Schema(
  {
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', required: true },
    carrierId: { type: Schema.Types.ObjectId, ref: 'Carrier', required: true },
    shipmentNumber: { type: String, required: true },
    trackingNumber: { type: String, default: null },
    externalShipmentId: { type: String, default: null },
    status: { type: String, enum: SHIPMENT_STATUSES, required: true, default: 'created' },
    codAmountMinor: { type: Number, required: true, min: 0, validate: Number.isInteger },
    currency: { type: String, default: 'MAD' },
    shippingCostMinor: { type: Number, default: 0, min: 0, validate: Number.isInteger },
    labelUrl: { type: String, default: null },
    recipientSnapshot: {
      name: { type: String, required: true },
      phone: { type: String, required: true },
      city: { type: String, default: null },
      address: { type: String, default: null },
    },
    weightGrams: { type: Number, default: null },
    lastTrackingAt: { type: Date, default: null },
    lastTrackingRaw: { type: Schema.Types.Mixed, default: {} },
    cancelledAt: { type: Date, default: null },
    deliveredAt: { type: Date, default: null },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

shipmentSchema.index(
  { workspaceId: 1, shipmentNumber: 1 },
  { unique: true, name: 'shipments_workspace_number_unique' },
);
shipmentSchema.index({ workspaceId: 1, orderId: 1 }, { name: 'shipments_workspace_order' });
shipmentSchema.index(
  { workspaceId: 1, trackingNumber: 1 },
  { sparse: true, name: 'shipments_workspace_tracking_sparse' },
);
shipmentSchema.index(
  { workspaceId: 1, carrierId: 1, status: 1, createdAt: -1 },
  { name: 'shipments_workspace_carrier_status_created' },
);
shipmentSchema.index(
  { workspaceId: 1, status: 1, createdAt: -1 },
  { name: 'shipments_workspace_status_created' },
);

export default mongoose.model('Shipment', shipmentSchema);
