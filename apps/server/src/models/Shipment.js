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
    // Test parcel (Sendit 1 MAD "TEST — NE PAS RAMASSER"): a test
    // shipment never enters finance — it is excluded from payout
    // matching and its delivery never moves the order to `delivered`
    // (see shipmentsService.applyCarrierStatus). No ledger entry is
    // ever written for it.
    isTest: { type: Boolean, default: false },
    // Sendit district the parcel was addressed to (required per parcel).
    senditDistrictId: { type: String, default: null },
    senditDistrictName: { type: String, default: null },
    // Neighbourhood, required for Casablanca/Mohammedia parcels.
    neighbourhood: { type: String, default: null },
    codAmountMinor: { type: Number, required: true, min: 0, validate: Number.isInteger },
    currency: { type: String, default: 'MAD' },
    // What the merchant pays the carrier (integer centimes). Null =
    // "not reported" — Sendit does not always report a cost at parcel
    // creation, and null must stay distinguishable from a real 0.00 MAD
    // cost (see shipmentsService.createShipment). The validator is
    // null-tolerant for exactly that reason; the default stays 0 for
    // carriers that always report a cost.
    shippingCostMinor: {
      type: Number,
      default: 0,
      min: 0,
      validate: {
        validator: (v) => v === null || v === undefined || Number.isInteger(v),
        message: 'Money must be an integer number of minor units',
      },
    },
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
