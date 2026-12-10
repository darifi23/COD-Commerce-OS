// OrderEvents — DATABASE_SCHEMA.md §10. Append-only history. Never
// updated, never deleted (except workspace erasure). The order's `status`
// is a cache of the latest event; the events are the truth.
import mongoose from 'mongoose';

const { Schema } = mongoose;

const orderEventSchema = new Schema(
  {
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', required: true },
    type: {
      type: String,
      enum: [
        'created',
        'status_changed',
        'confirmation_attempt',
        'note_added',
        'shipment_created',
        'shipment_updated',
        'delivered',
        'returned',
        'cancelled',
        'payment_changed',
        'duplicate_flagged',
        'imported',
        'exported',
        'manual_edit',
      ],
      required: true,
    },
    fromStatus: { type: String, default: null },
    toStatus: { type: String, default: null },
    actorId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    actorName: { type: String, default: '' },
    source: {
      type: String,
      enum: ['manual', 'carrier_webhook', 'automation', 'import', 'system', 'api'],
      required: true,
      default: 'manual',
    },
    note: { type: String, default: '', maxlength: 2000 },
    metadata: { type: Schema.Types.Mixed, default: {} },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

orderEventSchema.index(
  { workspaceId: 1, orderId: 1, createdAt: 1 },
  { name: 'order_events_workspace_order_created' },
);
orderEventSchema.index(
  { workspaceId: 1, type: 1, createdAt: -1 },
  { name: 'order_events_workspace_type_created' },
);
orderEventSchema.index({ workspaceId: 1, createdAt: -1 }, { name: 'order_events_workspace_created' });

export default mongoose.model('OrderEvent', orderEventSchema);
