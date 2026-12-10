// AuditLogs — DATABASE_SCHEMA.md §23. Append-only record of sensitive
// operations. Written by services, read by Owner/Admin only.
// No update or delete API exists. workspaceId is null only for
// platform-level actions (e.g. a user registering, before any workspace exists).
import mongoose from 'mongoose';

const { Schema } = mongoose;

const AUDIT_ACTIONS = [
  'auth.register',
  'auth.login',
  'auth.logout',
  'auth.password_reset_requested',
  'auth.password_reset',
  'auth.password_changed',
  'auth.session_revoked',
  'auth.sessions_revoked',
  'workspace.created',
  'workspace.updated',
  'team.invite_sent',
  'team.invite_accepted',
  'team.role_changed',
  'team.member_removed',
  'store.created',
  'store.updated',
  'store.deleted',
  // Phase 2 actions (products, customers, orders, stock, imports).
  'product.created',
  'product.updated',
  'product.deleted',
  'product.variant.created',
  'product.variant.updated',
  'product.variant.deleted',
  'stock.adjusted',
  'customer.created',
  'customer.updated',
  'customer.note.added',
  'customer.tags.added',
  'customer.tag.removed',
  'customer.anonymised',
  'order.created',
  'order.transition',
  'order.bulk',
  'order.exported',
  'order.import.completed',
  'order.import.deleted',
  // Phase 3 actions (finance). DATABASE_SCHEMA.md §22 lists
  // 'finance.payout_reconciled' and 'settings.changed' as stable strings;
  // the finance.* names below are the Phase 3 set.
  'finance.settings_changed',
  'finance.expense_created',
  'finance.expense_updated',
  'finance.expense_voided',
  'finance.payout_reconciled',
  'finance.payout_updated',
  'finance.order_returned',
  'finance.ledger_exported',
  // Phase 4 actions (integrations, WhatsApp, shipments, webhooks).
  'integration.created',
  'integration.updated',
  'integration.connected',
  'integration.disconnected',
  'integration.health_check_failed',
  'integration.sync_started',
  'whatsapp.template_created',
  'whatsapp.message_sent',
  'whatsapp.message_failed',
  'shipment.created',
  'shipment.cancelled',
  'shipment.synced',
  // Phase 5 actions (automation, returns, AI).
  'automation.rule_created',
  'automation.rule_updated',
  'automation.rule_deleted',
  'automation.rule_enabled',
  'automation.rule_disabled',
  'automation.task_updated',
  'returns.requested',
  'returns.approved',
  'returns.rejected',
  'returns.received',
  'returns.refunded',
  'returns.exchanged',
  'ai.settings_changed',
  // Phase 6 actions (PDPA Law 09-08 data export + deletion).
  'pdpa.export',
  'pdpa.deletion_requested',
  'pdpa.deletion_completed',
  'account.deleted',
  // Phase 6 actions (billing/subscriptions).
  'billing.plan_changed',
  // Sendit carrier actions (written by integrationsService /
  // senditService; missing these from the enum used to silently drop
  // the rows — writeAudit never throws, so the enum validation error
  // was only logged server-side).
  'sendit.districts_sync_started',
  'sendit.test_parcel_created',
];

const auditLogSchema = new Schema(
  {
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', default: null },
    actorId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    actorName: { type: String, default: '' },
    actorEmail: { type: String, default: '' },
    action: { type: String, required: true, enum: AUDIT_ACTIONS },
    entityType: { type: String, required: true },
    entityId: { type: String, required: true },
    // Changed fields only. Never passwords, tokens, ciphertext, or full
    // customer addresses unless the action is about the address itself.
    before: { type: Schema.Types.Mixed, default: {} },
    after: { type: Schema.Types.Mixed, default: {} },
    ip: { type: String, default: '' },
    userAgent: { type: String, default: '' },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

auditLogSchema.index({ workspaceId: 1, createdAt: -1 }, { name: 'audit_workspace_created' });
auditLogSchema.index(
  { workspaceId: 1, entityType: 1, entityId: 1, createdAt: -1 },
  { name: 'audit_workspace_entity_created' },
);
auditLogSchema.index(
  { workspaceId: 1, action: 1, createdAt: -1 },
  { name: 'audit_workspace_action_created' },
);
auditLogSchema.index(
  { workspaceId: 1, actorId: 1, createdAt: -1 },
  { name: 'audit_workspace_actor_created' },
);

export { AUDIT_ACTIONS };
export default mongoose.model('AuditLog', auditLogSchema);
