// Webhook processing — Phase 4 §4.5, API docs §12.3, SECURITY.md.
// Rules (all providers):
//   1. Raw body is preserved for signature verification (app.js stashes
//      req.rawBody via the express.json `verify` callback; JSON is parsed
//      only AFTER verification passes).
//   2. A failed signature check → 401, logged, never processed.
//   3. Idempotency: the provider event id is claimed atomically in
//      WebhookEvent BEFORE processing; a repeat delivery returns
//      200 { duplicate: true } and creates no second OrderEvent or
//      status change.
//   4. Processing failures return 500 so the provider retries;
//      unknown tracking numbers return 200 { processed: false } (a 404
//      would cause a retry storm).
//   5. A carrier delivery NEVER settles money — it can move an order to
//      `delivered` (paymentStatus 'collected'); only an explicit
//      CarrierPayout settles (Phase 3 rule).
import crypto from 'node:crypto';
import { env } from '../config/env.js';
import { ApiError } from '../../../../packages/shared/src/errors.js';
import { normalizeMoroccanPhone } from '../../../../packages/shared/src/phone.js';
import WebhookEvent from '../models/WebhookEvent.js';
import Shipment from '../models/Shipment.js';
import Message from '../models/Message.js';
import Customer from '../models/Customer.js';
import { WhatsAppAdapter } from '../adapters/whatsapp/base.js';
import { MockCarrierAdapter, normaliseMockStatus } from '../adapters/carriers/mock.js';
import { verifyHmacSha256Signature } from '../utils/webhookSignature.js';
import {
  findWhatsAppIntegrationByPhoneNumberId,
  listWhatsAppAppSecrets,
  listCarrierWebhookSecrets,
} from './integrationsService.js';
import { getOrCreateConversation } from './whatsappService.js';
import { applyCarrierStatus } from './shipmentsService.js';
import logger from '../utils/logger.js';

const waAdapter = new WhatsAppAdapter();
const mockCarrier = new MockCarrierAdapter();

/**
 * Atomically claim a provider event. Returns { isNew, record } — true
 * only for the first claim; a repeat delivery returns isNew: false.
 * The pre-check + unique index together make the claim race-safe: two
 * concurrent deliveries of the same event cannot both claim it.
 */
export async function claimWebhookEvent(provider, workspaceKey, eventId, payload = {}) {
  const existing = await WebhookEvent.findOne({ provider, workspaceKey, eventId }).lean();
  if (existing) return { isNew: false, record: existing };
  try {
    const record = await WebhookEvent.create({
      provider,
      workspaceKey,
      eventId,
      workspaceId: workspaceKey !== 'global' ? workspaceKey : null,
      status: 'processed',
      payload,
    });
    return { isNew: true, record };
  } catch (err) {
    if (err?.code === 11000) {
      const record = await WebhookEvent.findOne({ provider, workspaceKey, eventId }).lean();
      return { isNew: false, record };
    }
    throw err;
  }
}

// ---------------------------------------------------------------------------
// WhatsApp
// ---------------------------------------------------------------------------

export async function verifyWhatsAppWebhook(rawBody, signature) {
  const secrets = [];
  if (process.env.WHATSAPP_APP_SECRET) secrets.push(process.env.WHATSAPP_APP_SECRET);
  secrets.push(...(await listWhatsAppAppSecrets()));
  if (secrets.length === 0) {
    // [FIX 6.1] Fail CLOSED in production: an unsigned webhook must never
    // be accepted where real merchant data is at stake. The dev/test
    // fallback (accept + warn) remains only outside production, so local
    // development and the mock flows still work without a Meta app.
    if (env.NODE_ENV === 'production') {
      logger.warn('WhatsApp webhook rejected: no app secret configured (production fail-closed)');
      return false;
    }
    logger.warn('WhatsApp webhook accepted without signature verification (no app secret configured)');
    return true;
  }
  if (!signature) return false;
  return secrets.some((secret) => verifyHmacSha256Signature(rawBody, signature, secret));
}

export function verifyWhatsAppChallenge(query) {
  const verifyToken = process.env.WHATSAPP_VERIFY_TOKEN;
  if (query['hub.mode'] !== 'subscribe') return null;
  if (!verifyToken || query['hub.verify_token'] !== verifyToken) return null;
  return query['hub.challenge'] ?? null;
}

const OPTOUT_WORDS = new Set(['stop', 'unsubscribe', 'arrêt', 'arret', 'stoppez', 'desinscrire']);

export async function processWhatsAppWebhook(rawBody, signature) {
  const verified = await verifyWhatsAppWebhook(rawBody, signature);
  if (!verified) {
    logger.warn('WhatsApp webhook rejected: invalid signature');
    throw ApiError.unauthorized('Invalid webhook signature', 'UNAUTHENTICATED');
  }
  let payload;
  try {
    payload = JSON.parse(Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody));
  } catch {
    throw ApiError.badRequest('Invalid webhook JSON', 'VALIDATION_ERROR');
  }
  const { statuses, inbound, phoneNumberId } = waAdapter.normaliseWebhookEvent(payload);
  const integration = await findWhatsAppIntegrationByPhoneNumberId(phoneNumberId);
  const workspaceId = integration ? String(integration.row.workspaceId) : null;
  const workspaceKey = workspaceId || 'global';
  let duplicateCount = 0;
  let statusesUpdated = 0;
  let inboundCreated = 0;

  for (const s of statuses) {
    if (!s.providerMessageId) continue;
    const eventId = `status:${s.providerMessageId}:${s.status}`;
    const { isNew } = await claimWebhookEvent('whatsapp', workspaceKey, eventId, { status: s.status });
    if (!isNew) {
      duplicateCount += 1;
      continue;
    }
    const message = await Message.findOne({ providerMessageId: s.providerMessageId }).exec();
    if (!message) continue;
    const statusMap = { sent: 'sent', delivered: 'delivered', read: 'read', failed: 'failed' };
    const next = statusMap[s.status];
    if (next && message.status !== next) {
      // Statuses only move forward (queued → sent → delivered → read);
      // a stale 'sent' arriving after 'delivered' must not regress it.
      const order = { queued: 0, sent: 1, delivered: 2, read: 3, failed: 3 };
      if ((order[next] ?? 0) >= (order[message.status] ?? 0) || next === 'failed') {
        message.status = next;
        if (next === 'failed') message.errorMessage = 'Provider reported delivery failure';
        await message.save();
        statusesUpdated += 1;
      }
    }
  }

  for (const m of inbound) {
    if (!m.providerMessageId) continue;
    const eventId = `inbound:${m.providerMessageId}`;
    const { isNew } = await claimWebhookEvent('whatsapp', workspaceKey, eventId, { from: m.from });
    if (!isNew) {
      duplicateCount += 1;
      continue;
    }
    if (!workspaceId) continue; // No workspace resolved — cannot store the message.
    const phone = normalizeMoroccanPhone(`+${String(m.from).replace(/^\+/, '')}`) || `+${m.from}`;
    let customer = await Customer.findOne({ workspaceId, phone, deletedAt: null }).exec();
    if (!customer) {
      customer = await Customer.create({
        workspaceId,
        firstName: 'WhatsApp User',
        lastName: '',
        phone,
        phoneRaw: m.from,
        whatsappConsent: 'unknown',
        consentSource: 'whatsapp',
      });
    }
    const body = String(m.body || '').trim();
    if (OPTOUT_WORDS.has(body.toLowerCase())) {
      customer.whatsappConsent = 'denied';
      customer.consentedAt = new Date();
      customer.consentSource = 'whatsapp';
      await customer.save();
    }
    const conversation = await getOrCreateConversation(workspaceId, customer._id);
    await Message.create({
      workspaceId,
      conversationId: conversation._id,
      customerId: customer._id,
      direction: 'inbound',
      type: m.type === 'text' ? 'text' : 'text',
      body,
      status: 'delivered',
      providerMessageId: m.providerMessageId,
      costMinor: 0,
    });
    conversation.lastMessageAt = new Date();
    conversation.lastMessagePreview = body.slice(0, 200);
    conversation.unreadCount += 1;
    await conversation.save();
    inboundCreated += 1;
  }

  return { processed: true, duplicate: duplicateCount > 0, duplicateCount, statusesUpdated, inboundCreated };
}

// ---------------------------------------------------------------------------
// Carriers
// ---------------------------------------------------------------------------

export async function verifyCarrierWebhook(provider, rawBody, signature) {
  const secrets = [];
  if (process.env.CARRIER_WEBHOOK_SECRET) secrets.push(process.env.CARRIER_WEBHOOK_SECRET);
  secrets.push(...(await listCarrierWebhookSecrets()));
  if (secrets.length === 0) {
    // [FIX 6.1] Fail CLOSED in production — see verifyWhatsAppWebhook.
    if (env.NODE_ENV === 'production') {
      logger.warn(`Carrier webhook (${provider}) rejected: no secret configured (production fail-closed)`);
      return false;
    }
    logger.warn(
      `Carrier webhook (${provider}) accepted without signature verification (no secret configured)`,
    );
    return true;
  }
  if (!signature) return false;
  return secrets.some((secret) => verifyHmacSha256Signature(rawBody, signature, secret));
}

export async function processCarrierWebhook(provider, rawBody, signature) {
  if (provider !== 'mock') {
    // No live carrier adapter exists in Phase 4 — an unknown provider
    // cannot be verified, so it is rejected, not processed.
    logger.warn(`Carrier webhook rejected: unknown provider ${provider}`);
    throw ApiError.unauthorized(`Unknown carrier provider: ${provider}`, 'UNAUTHENTICATED');
  }
  const verified = await verifyCarrierWebhook(provider, rawBody, signature);
  if (!verified) {
    logger.warn('Carrier webhook rejected: invalid signature');
    throw ApiError.unauthorized('Invalid webhook signature', 'UNAUTHENTICATED');
  }
  let payload;
  try {
    payload = JSON.parse(Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody));
  } catch {
    throw ApiError.badRequest('Invalid webhook JSON', 'VALIDATION_ERROR');
  }
  const event = mockCarrier.normaliseWebhookEvent(payload);
  const status = normaliseMockStatus(event.status);
  if (!event.trackingNumber) {
    return { processed: false, duplicate: false, reason: 'No trackingNumber in payload' };
  }
  if (!status) {
    return { processed: false, duplicate: false, reason: `Unknown carrier status: ${event.status}` };
  }
  const shipment = await Shipment.findOne({ trackingNumber: event.trackingNumber, deletedAt: null }).exec();
  if (!shipment) {
    // 200, not 404 — carriers retry on non-2xx; a retry storm helps no one.
    logger.warn(`Carrier webhook for unknown tracking number: ${event.trackingNumber}`);
    return { processed: false, duplicate: false, reason: 'Unknown tracking number' };
  }
  const workspaceKey = String(shipment.workspaceId);
  const eventId =
    event.eventId ||
    `sha256:${crypto
      .createHash('sha256')
      .update(Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody)))
      .digest('hex')}`;
  const { isNew } = await claimWebhookEvent('carrier', workspaceKey, eventId, {
    trackingNumber: event.trackingNumber,
    status,
  });
  if (!isNew) {
    return { processed: true, duplicate: true, trackingNumber: event.trackingNumber };
  }
  const result = await applyCarrierStatus(workspaceKey, shipment, status, {
    actor: null,
    source: 'carrier_webhook',
    eventId,
  });
  return {
    processed: true,
    duplicate: false,
    trackingNumber: event.trackingNumber,
    shipmentStatus: result.shipment.status,
    changed: result.changed,
  };
}

export default {
  claimWebhookEvent,
  verifyWhatsAppWebhook,
  verifyWhatsAppChallenge,
  processWhatsAppWebhook,
  verifyCarrierWebhook,
  processCarrierWebhook,
};
