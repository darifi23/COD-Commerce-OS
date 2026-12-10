// Conversations — DATABASE_SCHEMA.md §14. One thread with a customer
// (WhatsApp in MVP; extensible to other channels). Messages live in
// Messages (§15), never embedded here.
import mongoose from 'mongoose';

const { Schema } = mongoose;

const conversationSchema = new Schema(
  {
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', default: null },
    channel: {
      type: String,
      enum: ['whatsapp', 'sms', 'email', 'other'],
      required: true,
      default: 'whatsapp',
    },
    externalThreadId: { type: String, default: null },
    status: { type: String, enum: ['open', 'pending', 'resolved', 'archived'], default: 'open' },
    lastMessageAt: { type: Date, default: null },
    lastMessagePreview: { type: String, default: '', maxlength: 200 },
    unreadCount: { type: Number, default: 0, min: 0 },
  },
  { timestamps: true },
);

conversationSchema.index(
  { workspaceId: 1, customerId: 1, createdAt: -1 },
  { name: 'conversations_workspace_customer_created' },
);
conversationSchema.index({ workspaceId: 1, orderId: 1 }, { name: 'conversations_workspace_order' });
conversationSchema.index(
  { workspaceId: 1, status: 1, lastMessageAt: -1 },
  { name: 'conversations_workspace_status_last' },
);
// Partial (not sparse) — see Order.js: a sparse unique index rejects a
// second explicit null, and externalThreadId defaults to null.
conversationSchema.index(
  { workspaceId: 1, channel: 1, externalThreadId: 1 },
  {
    unique: true,
    partialFilterExpression: { externalThreadId: { $type: 'string' } },
    name: 'conversations_workspace_channel_thread_partial',
  },
);

export default mongoose.model('Conversation', conversationSchema);
