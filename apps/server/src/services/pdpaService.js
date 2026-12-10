// PDPA data export + deletion — Morocco Law 09-08 (SECURITY.md, docs/PDPA_DATA.md).
// Backend-enforced, workspace-scoped, Phase 6 tasks 6.4.
//
// What this module does:
//  - buildWorkspaceExport: the merchant's whole workspace as one JSON
//    bundle (members, customers, products, orders + events, expenses,
//    ledger, payouts, returns, messages/logs, integrations, automations,
//    AI usage, import jobs, shipments, carriers, stores, audit logs).
//    Secrets are NEVER exported: integration credentials (ciphertext),
//    invite token hashes, user password hashes / refresh tokens.
//  - exportOrdersCsv / exportCustomersCsv: CSV variants for the two
//    collections merchants most often need in a spreadsheet.
//  - deleteWorkspaceData: Owner-only, confirmed by typing the exact
//    workspace name. Deletes every workspace-scoped collection and the
//    workspace itself. Audit logs are NOT deleted with the rest: they are
//    anonymised (actor name/email/IP and before/after payloads removed)
//    and retained for 90 days as the deletion audit trail, then purged by
//    the retention job (see docs/PDPA_DATA.md). User accounts are NOT
//    deleted by a workspace deletion — a user may own other workspaces.
//  - deleteAccount: deletes the requesting user's own account. Every
//    workspace they solely own is deleted with deleteWorkspaceData first;
//    their memberships elsewhere are removed; their sessions are revoked.
//    Platform-level audit rows for the deletion are written anonymised
//    (no name/email), so the trail proves the deletion happened without
//    keeping the personal data that was deleted.
import { ApiError } from '../../../../packages/shared/src/errors.js';
import AuditLog from '../models/AuditLog.js';
import AIUsage from '../models/AIUsage.js';
import AutomationRule from '../models/AutomationRule.js';
import AutomationRun from '../models/AutomationRun.js';
import AutomationTask from '../models/AutomationTask.js';
import Carrier from '../models/Carrier.js';
import CarrierPayout from '../models/CarrierPayout.js';
import Conversation from '../models/Conversation.js';
import Customer from '../models/Customer.js';
import Expense from '../models/Expense.js';
import ImportJob from '../models/ImportJob.js';
import Integration from '../models/Integration.js';
import JobRecord from '../models/JobRecord.js';
import LedgerEntry from '../models/LedgerEntry.js';
import Message from '../models/Message.js';
import Order from '../models/Order.js';
import OrderEvent from '../models/OrderEvent.js';
import Product from '../models/Product.js';
import ProductVariant from '../models/ProductVariant.js';
import Return from '../models/Return.js';
import Shipment from '../models/Shipment.js';
import StockMovement from '../models/StockMovement.js';
import Store from '../models/Store.js';
import User from '../models/User.js';
import WebhookEvent from '../models/WebhookEvent.js';
import WhatsAppTemplate from '../models/WhatsAppTemplate.js';
import Workspace from '../models/Workspace.js';
import WorkspaceInvitation from '../models/WorkspaceInvitation.js';
import WorkspaceMember from '../models/WorkspaceMember.js';
import { writeAudit } from '../utils/audit.js';
import { csvEscape, EXPORT_COLUMNS, orderToCsvRow } from './ordersService.js';

// Every workspace-scoped collection, in deletion order (children before
// parents where a reference exists). AuditLog is deliberately NOT in this
// list — it is anonymised and retained, see deleteWorkspaceData.
const WORKSPACE_COLLECTIONS = [
  { key: 'orderEvents', model: OrderEvent },
  { key: 'stockMovements', model: StockMovement },
  { key: 'shipments', model: Shipment },
  { key: 'messages', model: Message },
  { key: 'conversations', model: Conversation },
  { key: 'returns', model: Return },
  { key: 'ledgerEntries', model: LedgerEntry },
  { key: 'carrierPayouts', model: CarrierPayout },
  { key: 'expenses', model: Expense },
  { key: 'orders', model: Order },
  { key: 'customers', model: Customer },
  { key: 'productVariants', model: ProductVariant },
  { key: 'products', model: Product },
  { key: 'stores', model: Store },
  { key: 'carriers', model: Carrier },
  { key: 'integrations', model: Integration },
  { key: 'whatsappTemplates', model: WhatsAppTemplate },
  { key: 'automationTasks', model: AutomationTask },
  { key: 'automationRuns', model: AutomationRun },
  { key: 'automationRules', model: AutomationRule },
  { key: 'aiUsage', model: AIUsage },
  { key: 'jobRecords', model: JobRecord },
  { key: 'webhookEvents', model: WebhookEvent },
  { key: 'importJobs', model: ImportJob },
  { key: 'workspaceInvitations', model: WorkspaceInvitation },
  { key: 'workspaceMembers', model: WorkspaceMember },
];

function stripDoc(doc) {
  if (!doc || typeof doc !== 'object') return doc;
  const { __v, ...rest } = doc;
  return rest;
}

function publicUser(user) {
  if (!user) return null;
  return {
    id: String(user._id),
    name: user.name,
    email: user.email,
    locale: user.locale,
    timezone: user.timezone,
    status: user.status,
    createdAt: user.createdAt,
  };
}

/**
 * Build the full workspace export. Throws 404 when the workspace does not
 * exist. The caller (route) enforces Owner/Admin via requireRole; the
 * workspaceScope middleware already proved membership.
 */
export async function buildWorkspaceExport(workspaceId, actor, meta = {}) {
  const workspace = await Workspace.findById(workspaceId).lean();
  if (!workspace) throw ApiError.notFound('Workspace not found', 'NOT_FOUND');

  const data = {};
  const counts = {};
  for (const { key, model } of WORKSPACE_COLLECTIONS) {
    // WorkspaceMember rows are exported with the member's user profile
    // (name/email) joined in; invitations export without the token hash
    // (select:false on the model, and never included here).
    const rows = await model.find({ workspaceId }).lean();
    data[key] = rows.map(stripDoc);
    counts[key] = rows.length;
  }

  // Members: join user profiles (name/email are the members' own data and
  // belong in the export); never password hashes or refresh tokens.
  const memberUserIds = data.workspaceMembers.map((m) => m.userId);
  const users = await User.find({ _id: { $in: memberUserIds } })
    .select('name email locale timezone status createdAt')
    .lean();
  const usersById = new Map(users.map((u) => [String(u._id), publicUser(u)]));
  data.workspaceMembers = data.workspaceMembers.map((m) => ({
    ...m,
    user: usersById.get(String(m.userId)) || null,
  }));

  // Integrations: strip the encrypted credential ciphertext/reference —
  // credentials are secrets, not exportable data (SECURITY.md).
  data.integrations = data.integrations.map((row) => {
    const rest = { ...row };
    delete rest.credentialsCiphertext;
    delete rest.credentialsRef;
    return rest;
  });

  // Audit logs: the workspace's own trail, without IP addresses.
  const auditLogs = await AuditLog.find({ workspaceId }).sort({ createdAt: 1 }).lean();
  data.auditLogs = auditLogs.map((row) => {
    const rest = { ...row };
    delete rest.ip;
    return stripDoc(rest);
  });
  counts.auditLogs = auditLogs.length;

  // Lean docs carry `_id`; the export normalises the workspace header
  // to the API's public `id` shape (collection rows keep `_id` — they
  // are raw records, and `_id` is their stable key).
  const { _id: workspaceMongoId, ...workspaceRest } = stripDoc(workspace);
  const bundle = {
    exportedAt: new Date().toISOString(),
    format: 'cod-commerce-os-workspace-export/1',
    workspace: { id: String(workspaceMongoId), ...workspaceRest },
    counts,
    data,
  };

  await writeAudit({
    workspaceId,
    actor,
    action: 'pdpa.export',
    entityType: 'Workspace',
    entityId: String(workspaceId),
    after: { counts },
    ...meta,
  });
  return bundle;
}

export const CUSTOMER_EXPORT_COLUMNS = [
  'id',
  'firstName',
  'lastName',
  'phone',
  'phoneSecondary',
  'email',
  'city',
  'address',
  'whatsappConsent',
  'tags',
  'totalOrders',
  'deliveredOrders',
  'totalDeliveredRevenueMinor',
  'createdAt',
];

export async function exportCustomersCsv(workspaceId) {
  const customers = await Customer.find({ workspaceId }).sort({ createdAt: 1 }).lean();
  const lines = [CUSTOMER_EXPORT_COLUMNS.join(',')];
  for (const c of customers) {
    lines.push(
      [
        String(c._id),
        c.firstName,
        c.lastName || '',
        c.phone,
        c.phoneSecondary || '',
        c.email || '',
        c.city || '',
        c.address || '',
        c.whatsappConsent,
        (c.tags ?? []).join(';'),
        c.metrics?.totalOrders ?? 0,
        c.metrics?.deliveredOrders ?? 0,
        c.metrics?.totalDeliveredRevenueMinor ?? 0,
        c.createdAt ? new Date(c.createdAt).toISOString() : '',
      ]
        .map(csvEscape)
        .join(','),
    );
  }
  return `${lines.join('\n')}\n`;
}

export async function exportOrdersCsv(workspaceId) {
  const orders = await Order.find({ workspaceId, deletedAt: null }).sort({ createdAt: 1 }).lean();
  const lines = [EXPORT_COLUMNS.join(',')];
  for (const order of orders) lines.push(orderToCsvRow(order));
  return `${lines.join('\n')}\n`;
}

async function anonymiseWorkspaceAuditLogs(workspaceId) {
  // Retention (docs/PDPA_DATA.md): audit rows survive deletion for 90 days
  // as the proof that the deletion happened — but every personal datum in
  // them is scrubbed at deletion time: actor name/email, IP, and the
  // before/after payloads (which can hold customer names/addresses).
  await AuditLog.updateMany(
    { workspaceId },
    {
      $set: {
        actorId: null,
        actorName: '[deleted]',
        actorEmail: '[deleted]',
        ip: '',
        userAgent: '',
        before: {},
        after: {},
      },
    },
  );
}

/**
 * Delete a workspace and all of its data. Owner-only (the route enforces
 * requireRole('owner'); the service re-checks workspace.ownerId so a
 * direct service call can never delete another owner's workspace).
 * Confirmation is the exact workspace name — a mistyped name is a 400
 * and nothing is deleted.
 */
export async function deleteWorkspaceData(workspaceId, actor, meta = {}, { workspaceName } = {}) {
  const workspace = await Workspace.findById(workspaceId);
  if (!workspace) throw ApiError.notFound('Workspace not found', 'NOT_FOUND');
  if (String(workspace.ownerId) !== String(actor.id)) {
    throw ApiError.forbidden('Only the workspace owner can delete the workspace', 'FORBIDDEN');
  }
  if (!workspaceName || workspaceName !== workspace.name) {
    throw ApiError.badRequest(
      'To confirm deletion, send the exact workspace name in workspaceName',
      'VALIDATION_ERROR',
      [{ field: 'workspaceName', message: 'Workspace name does not match' }],
    );
  }

  // Audit trail first: the request itself is recorded, then anonymised
  // with the rest of the workspace's audit rows below.
  await writeAudit({
    workspaceId,
    actor,
    action: 'pdpa.deletion_requested',
    entityType: 'Workspace',
    entityId: String(workspaceId),
    after: { workspaceName: workspace.name },
    ...meta,
  });

  const deletedCounts = {};
  for (const { key, model } of WORKSPACE_COLLECTIONS) {
    const res = await model.deleteMany({ workspaceId });
    deletedCounts[key] = res.deletedCount ?? 0;
  }
  await Workspace.deleteOne({ _id: workspaceId });
  deletedCounts.workspace = 1;

  // Anonymise (do not delete) the audit trail, then record completion as
  // an already-anonymised row — actor fields are '[deleted]', so no
  // personal data is written back in.
  await anonymiseWorkspaceAuditLogs(workspaceId);
  await writeAudit({
    workspaceId,
    actor: { id: null, name: '[deleted]', email: '[deleted]' },
    action: 'pdpa.deletion_completed',
    entityType: 'Workspace',
    entityId: String(workspaceId),
    after: { deletedCounts },
    ...meta,
    // Anonymised by construction: no IP / user-agent may leak back in
    // through the request metadata.
    ip: '',
    userAgent: '',
  });

  return { deleted: true, workspaceId: String(workspaceId), workspaceName: workspace.name, deletedCounts };
}

/**
 * Delete the requesting user's own account. Every workspace they own is
 * deleted first (same routine as a workspace deletion, so the same
 * guarantees apply); memberships in workspaces owned by others are
 * removed; pending invitations addressed to their email are deleted;
 * sessions are revoked. The audit row is written anonymised.
 */
export async function deleteAccount(userId, actor, meta = {}, { email } = {}) {
  const user = await User.findById(userId);
  if (!user) throw ApiError.notFound('Account not found', 'NOT_FOUND');
  if (!email || email.toLowerCase() !== user.email.toLowerCase()) {
    throw ApiError.badRequest(
      'To confirm account deletion, send your exact account email in email',
      'VALIDATION_ERROR',
      [{ field: 'email', message: 'Email does not match the account email' }],
    );
  }

  const ownedWorkspaces = await Workspace.find({ ownerId: userId }).select('_id name').lean();
  const deletedWorkspaces = [];
  for (const ws of ownedWorkspaces) {
    const result = await deleteWorkspaceData(String(ws._id), actor, meta, { workspaceName: ws.name });
    deletedWorkspaces.push({ workspaceId: result.workspaceId, workspaceName: ws.name });
  }

  const memberships = await WorkspaceMember.deleteMany({ userId });
  const invitations = await WorkspaceInvitation.deleteMany({ email: user.email.toLowerCase() });

  // Revoke every session (marks refresh tokens revoked; the access cookie
  // is cleared by the route). Do it before deleting the user row so the
  // audit write inside has a user to attribute — then anonymise that row.
  user.refreshTokens.forEach((t) => {
    if (!t.revokedAt) {
      t.revokedAt = new Date();
      t.revokedReason = 'revoked';
    }
  });
  await user.save();
  await User.deleteOne({ _id: userId });

  await writeAudit({
    workspaceId: null,
    actor: { id: null, name: '[deleted]', email: '[deleted]' },
    action: 'account.deleted',
    entityType: 'User',
    entityId: String(userId),
    after: {
      deletedWorkspaces: deletedWorkspaces.map((w) => w.workspaceId),
      membershipsRemoved: memberships.deletedCount ?? 0,
      invitationsRemoved: invitations.deletedCount ?? 0,
    },
    ...meta,
    // Anonymised by construction: no IP / user-agent may leak back in
    // through the request metadata.
    ip: '',
    userAgent: '',
  });

  return {
    deleted: true,
    userId: String(userId),
    deletedWorkspaces,
    membershipsRemoved: memberships.deletedCount ?? 0,
    invitationsRemoved: invitations.deletedCount ?? 0,
  };
}

export default {
  buildWorkspaceExport,
  exportCustomersCsv,
  exportOrdersCsv,
  deleteWorkspaceData,
  deleteAccount,
};
