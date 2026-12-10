// WhatsApp service — Phase 4 §4.3. Template messages, consent gate,
// message logs, cost tracking (integer centimes), retry via the jobs
// queue. Sending is NEVER synchronous against the provider: the API
// validates + logs the message as `queued` and enqueues `whatsapp.send`;
// the handler (jobs/handlers/whatsappSend.js) performs the actual send
// and updates the Message row. A failed send therefore never loses the
// order context — the Message keeps its customer/order links and its
// error, and the job retries per policy before dead-lettering.
//
// Consent (PDPA Law 09-08, SECURITY.md): no template is sent unless the
// customer's `whatsappConsent` is 'granted'. The Customer model already
// carries whatsappConsent/consentedAt/consentSource (DATABASE_SCHEMA §7)
// — no new field was needed.
import { ApiError } from '../../../../packages/shared/src/errors.js';
import { normalizeMoroccanPhone } from '../../../../packages/shared/src/phone.js';
import Customer from '../models/Customer.js';
import Conversation from '../models/Conversation.js';
import Message from '../models/Message.js';
import WhatsAppTemplate from '../models/WhatsAppTemplate.js';
import Integration from '../models/Integration.js';
import { enqueue } from '../jobs/queue.js';
import { writeAudit } from '../utils/audit.js';
import { parsePagination, buildMeta } from '../../../../packages/shared/src/pagination.js';

export function publicTemplate(t) {
  const row = typeof t.toObject === 'function' ? t.toObject() : t;
  return {
    id: String(row._id),
    workspaceId: String(row.workspaceId),
    name: row.name,
    language: row.language,
    category: row.category,
    body: row.body,
    variables: row.variables ?? [],
    status: row.status,
    providerTemplateId: row.providerTemplateId ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function publicMessage(m) {
  const row = typeof m.toObject === 'function' ? m.toObject() : m;
  return {
    id: String(row._id),
    workspaceId: String(row.workspaceId),
    conversationId: String(row.conversationId),
    customerId: row.customerId ? String(row.customerId) : null,
    orderId: row.orderId ? String(row.orderId) : null,
    direction: row.direction,
    type: row.type,
    body: row.body ?? '',
    templateName: row.templateName ?? null,
    templateParams: row.templateParams ?? [],
    status: row.status,
    providerMessageId: row.providerMessageId ?? null,
    costMinor: row.costMinor ?? 0,
    currency: row.currency ?? 'MAD',
    errorCode: row.errorCode ?? null,
    errorMessage: row.errorMessage ?? null,
    createdAt: row.createdAt,
  };
}

export async function listTemplates(workspaceId) {
  const rows = await WhatsAppTemplate.find({ workspaceId }).sort({ createdAt: 1 }).lean();
  return rows.map(publicTemplate);
}

export async function createTemplate(workspaceId, actor, data) {
  const template = await WhatsAppTemplate.create({
    workspaceId,
    name: data.name,
    language: data.language || 'en',
    category: data.category || 'utility',
    body: data.body,
    variables: data.variables || [],
    status: 'pending',
  });
  await writeAudit({
    workspaceId,
    actor,
    action: 'whatsapp.template_created',
    entityType: 'WhatsAppTemplate',
    entityId: String(template._id),
    after: { name: template.name, language: template.language, category: template.category },
  });
  return publicTemplate(template);
}

export async function getOrCreateConversation(workspaceId, customerId, orderId = null) {
  let conversation = await Conversation.findOne({
    workspaceId,
    customerId,
    channel: 'whatsapp',
    ...(orderId ? { orderId } : { orderId: null }),
  }).exec();
  if (!conversation) {
    conversation = await Conversation.create({
      workspaceId,
      customerId,
      orderId: orderId || null,
      channel: 'whatsapp',
      status: 'open',
    });
  }
  return conversation;
}

async function resolveCustomer(workspaceId, { customerId, phone }) {
  if (customerId) {
    const customer = await Customer.findOne({ _id: customerId, workspaceId, deletedAt: null }).exec();
    if (!customer) throw ApiError.notFound('Customer not found', 'NOT_FOUND');
    return customer;
  }
  const normalized = normalizeMoroccanPhone(phone || '');
  if (!normalized) {
    throw ApiError.unprocessable('Invalid Moroccan phone number', 'UNPROCESSABLE', [
      { field: 'phone', message: 'Invalid Moroccan phone number' },
    ]);
  }
  const customer = await Customer.findOne({ workspaceId, phone: normalized, deletedAt: null }).exec();
  if (!customer) throw ApiError.notFound('Customer not found', 'NOT_FOUND');
  return customer;
}

export async function sendTemplateMessage(workspaceId, actor, data) {
  // The WhatsApp integration must exist AND be connected (health check
  // passed) before anything is sent — never send on an unverified setup.
  const integration = await Integration.findOne({ workspaceId, provider: 'whatsapp' }).lean();
  if (!integration) {
    throw ApiError.unprocessable('No WhatsApp integration configured for this workspace', 'UNPROCESSABLE', [
      { field: 'provider', message: 'Connect WhatsApp first' },
    ]);
  }
  if (integration.status !== 'connected') {
    throw ApiError.unprocessable(
      `WhatsApp integration is not connected (status: ${integration.status}) — run a health check first`,
      'UNPROCESSABLE',
      [{ field: 'provider', message: 'Integration not connected' }],
    );
  }
  const customer = await resolveCustomer(workspaceId, data);
  // Consent gate — checked BEFORE any send, and re-checked by the job
  // handler at delivery time (consent may be revoked in between).
  if (customer.whatsappConsent !== 'granted') {
    throw new ApiError(422, 'Customer has not granted WhatsApp consent', 'CONSENT_REQUIRED', [
      { field: 'whatsappConsent', message: `Consent is '${customer.whatsappConsent}', not 'granted'` },
    ]);
  }
  const template = await WhatsAppTemplate.findOne({
    workspaceId,
    name: data.template,
    language: data.language || 'en',
  }).exec();
  if (!template) throw ApiError.notFound(`WhatsApp template not found: ${data.template}`, 'NOT_FOUND');
  const conversation = await getOrCreateConversation(workspaceId, customer._id, data.orderId || null);
  const body = `${template.name}: ${(data.params || []).join(' ')}`.trim();
  const message = await Message.create({
    workspaceId,
    conversationId: conversation._id,
    customerId: customer._id,
    orderId: data.orderId || null,
    direction: 'outbound',
    type: 'template',
    body,
    templateName: template.name,
    templateParams: data.params || [],
    status: 'queued',
    costMinor: 0,
    currency: 'MAD',
    sentBy: actor?.id || null,
  });
  conversation.lastMessageAt = new Date();
  conversation.lastMessagePreview = body.slice(0, 200);
  await conversation.save();
  const job = await enqueue(
    'whatsapp.send',
    { workspaceId, messageId: String(message._id) },
    { workspaceId, attempts: 3, idempotencyKey: `wa:${message._id}` },
  );
  await writeAudit({
    workspaceId,
    actor,
    action: 'whatsapp.message_sent',
    entityType: 'Message',
    entityId: String(message._id),
    after: { template: template.name, customerId: String(customer._id), jobId: String(job._id) },
  });
  return { message: publicMessage(message), jobId: String(job._id) };
}

export async function listMessages(workspaceId, query = {}) {
  const { page, limit, skip } = parsePagination(query);
  const filter = { workspaceId };
  if (query.customerId) filter.customerId = query.customerId;
  if (query.status) filter.status = query.status;
  if (query.orderId) filter.orderId = query.orderId;
  const [items, total] = await Promise.all([
    Message.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    Message.countDocuments(filter),
  ]);
  return { messages: items.map(publicMessage), meta: buildMeta({ page, limit, total }) };
}

export default {
  publicTemplate,
  publicMessage,
  listTemplates,
  createTemplate,
  sendTemplateMessage,
  listMessages,
};
