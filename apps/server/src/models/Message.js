// Messages — DATABASE_SCHEMA.md §15. One message in a conversation.
// Immutable once sent (a correction is a new message). Cost is integer
// centimes; 0 for inbound / free-form inside the customer-service window.
// `providerMessageId` is the WhatsApp `wamid.…` (unique per workspace).
import mongoose from 'mongoose';

const { Schema } = mongoose;

export const MESSAGE_STATUSES = Object.freeze(['queued', 'sent', 'delivered', 'read', 'failed']);

const messageSchema = new Schema(
  {
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
    conversationId: { type: Schema.Types.ObjectId, ref: 'Conversation', required: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', default: null },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', default: null },
    direction: { type: String, enum: ['inbound', 'outbound'], required: true },
    type: {
      type: String,
      enum: ['text', 'template', 'image', 'audio', 'document', 'system'],
      required: true,
      default: 'text',
    },
    body: { type: String, default: '', maxlength: 10000 },
    templateName: { type: String, default: null },
    templateParams: { type: [String], default: [] },
    status: { type: String, enum: MESSAGE_STATUSES, default: 'queued' },
    providerMessageId: { type: String, default: null },
    externalEventId: { type: String, default: null },
    costMinor: { type: Number, default: 0, min: 0, validate: Number.isInteger },
    currency: { type: String, default: 'MAD' },
    sentBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    sentByAutomationRuleId: { type: Schema.Types.ObjectId, ref: 'AutomationRule', default: null },
    errorCode: { type: String, default: null },
    errorMessage: { type: String, default: null },
    mediaKey: { type: String, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

messageSchema.index(
  { workspaceId: 1, conversationId: 1, createdAt: 1 },
  { name: 'messages_workspace_conversation_created' },
);
// Partial (not sparse) — see Order.js: a sparse unique index rejects a
// second explicit null, and providerMessageId is null until the provider
// answers (every queued message would otherwise collide).
messageSchema.index(
  { workspaceId: 1, providerMessageId: 1 },
  {
    unique: true,
    partialFilterExpression: { providerMessageId: { $type: 'string' } },
    name: 'messages_workspace_provider_msg_partial',
  },
);
messageSchema.index(
  { workspaceId: 1, status: 1, createdAt: -1 },
  { name: 'messages_workspace_status_created' },
);
messageSchema.index({ workspaceId: 1, createdAt: -1 }, { name: 'messages_workspace_created' });

export default mongoose.model('Message', messageSchema);
