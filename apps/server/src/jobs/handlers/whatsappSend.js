// Handler: whatsapp.send — deliver one queued WhatsApp message.
// Payload: { workspaceId, messageId }. Idempotent: a message already in
// a terminal provider state (sent/delivered/read) is a no-op success.
// Consent was checked at enqueue time (whatsappService); the handler
// re-checks it before sending — consent revoked between enqueue and
// delivery must not send.
// On provider failure the handler throws so the queue retries per policy;
// the Message row records the failure (status 'queued' while retries
// remain, 'failed' on the final attempt) with the order context intact.
import Message from '../../models/Message.js';
import Customer from '../../models/Customer.js';
import { getWhatsAppAdapterForWorkspace } from '../../services/integrationsService.js';

export async function deliverWhatsAppMessage(payload, { attempt, maxAttempts }) {
  const { workspaceId, messageId } = payload ?? {};
  const message = await Message.findOne({ _id: messageId, workspaceId }).exec();
  if (!message) throw new Error(`WhatsApp message not found: ${messageId}`);
  if (['sent', 'delivered', 'read'].includes(message.status)) {
    return { skipped: true, reason: 'already sent', providerMessageId: message.providerMessageId };
  }
  const customer = message.customerId
    ? await Customer.findOne({ _id: message.customerId, workspaceId }).lean()
    : null;
  if (customer && customer.whatsappConsent !== 'granted') {
    message.status = 'failed';
    message.errorCode = 'CONSENT_REQUIRED';
    message.errorMessage = 'Customer consent is not granted';
    await message.save();
    return { skipped: true, reason: 'consent revoked before delivery' };
  }
  const adapter = await getWhatsAppAdapterForWorkspace(workspaceId);
  const to = customer?.phone;
  if (!to) throw new Error('WhatsApp message has no recipient phone');
  try {
    let result;
    if (message.type === 'template') {
      result = await adapter.sendTemplate({
        to,
        templateName: message.templateName,
        language: 'en',
        params: message.templateParams ?? [],
      });
    } else {
      result = await adapter.sendText({ to, body: message.body });
    }
    message.status = 'sent';
    message.providerMessageId = result.providerMessageId;
    message.costMinor = result.costMinor ?? 0;
    message.errorCode = null;
    message.errorMessage = null;
    await message.save();
    return { providerMessageId: result.providerMessageId, costMinor: message.costMinor };
  } catch (err) {
    const isFinal = attempt >= maxAttempts;
    message.status = isFinal ? 'failed' : 'queued';
    message.errorCode = err.code || 'PROVIDER_ERROR';
    message.errorMessage = String(err.message || 'WhatsApp send failed').slice(0, 500);
    await message.save();
    throw err;
  }
}

export default deliverWhatsAppMessage;
