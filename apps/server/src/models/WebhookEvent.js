// WebhookEvent — idempotency for inbound webhooks (SYSTEM_ARCHITECTURE
// §6.6). One row per provider event, claimed atomically before processing:
// a repeat delivery with the same provider event id returns
// `200 { duplicate: true }` and creates no second OrderEvent, shipment
// change, or ledger entry.
//
// `workspaceKey` is the workspace ObjectId as a string, or 'global' for
// events that arrive before a workspace can be resolved (carrier webhooks
// without a workspace in the payload — the workspace is resolved from the
// tracking/order reference instead). A plain `workspaceId: null` cannot be
// part of a unique index (all nulls would collide), hence the string key.
import mongoose from 'mongoose';

const { Schema } = mongoose;

const webhookEventSchema = new Schema(
  {
    provider: { type: String, required: true, trim: true, maxlength: 50 },
    eventId: { type: String, required: true, trim: true, maxlength: 500 },
    workspaceKey: { type: String, required: true, default: 'global' },
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', default: null },
    entityType: { type: String, default: null },
    entityId: { type: String, default: null },
    status: { type: String, enum: ['processed', 'duplicate', 'failed'], default: 'processed' },
    // Bounded copy of the normalised event (never the raw provider dump
    // with secrets); raw payloads are not stored.
    payload: { type: Schema.Types.Mixed, default: {} },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

webhookEventSchema.index(
  { provider: 1, workspaceKey: 1, eventId: 1 },
  { unique: true, name: 'webhook_events_provider_ws_event_unique' },
);
webhookEventSchema.index({ workspaceId: 1, createdAt: -1 }, { name: 'webhook_events_workspace_created' });

export default mongoose.model('WebhookEvent', webhookEventSchema);
