// WhatsApp adapter interface — SYSTEM_ARCHITECTURE.md §5.2.
// Verified against the WhatsApp Cloud API on 2026-12-10 via web search
// (see metaCloud.js for the doc URLs and the endpoint shape):
//   POST https://graph.facebook.com/v27.0/<PHONE_NUMBER_ID>/messages
//   { messaging_product: 'whatsapp', to, type: 'template',
//     template: { name, language: { code }, components: [...] } }
//   → 200 { messages: [{ id: 'wamid.…' }], contacts: [...] }
// A 200 means Meta ACCEPTED the message, not that it was delivered;
// delivery/read receipts arrive later on the webhook, keyed by `wamid`.
// Business-initiated messages must be approved templates; free-form text
// is only allowed inside the 24-hour customer-service window (error
// 131047 outside it). Templates must be APPROVED before sending.
import { BaseAdapter } from '../base.js';

export class WhatsAppAdapter extends BaseAdapter {
  get provider() {
    return 'whatsapp';
  }

  /**
   * Send an approved template message.
   * @returns {Promise<{providerMessageId: string, status: string, costMinor: number}>}
   */
  async sendTemplate({ to, templateName, language: _language = 'en', params: _params = [] }) {
    throw new Error(
      `${this.adapterName} WhatsApp adapter does not implement sendTemplate(${templateName} → ${to})`,
    );
  }

  /** Send free-form text — only inside the 24h customer-service window. */
  async sendText({ to, body: _body }) {
    throw new Error(`${this.adapterName} WhatsApp adapter does not implement sendText(→ ${to})`);
  }

  /**
   * Normalise a Meta webhook payload (entry[].changes[].value) into
   * { statuses: [{ providerMessageId, status, timestamp }],
   *   inbound: [{ providerMessageId, from, body, timestamp }],
   *   phoneNumberId } — never the raw payload.
   */
  normaliseWebhookEvent(payload) {
    const statuses = [];
    const inbound = [];
    let phoneNumberId = null;
    for (const entry of payload?.entry ?? []) {
      for (const change of entry?.changes ?? []) {
        const value = change?.value ?? {};
        if (value?.metadata?.phone_number_id) phoneNumberId = value.metadata.phone_number_id;
        for (const s of value?.statuses ?? []) {
          statuses.push({
            providerMessageId: s.id,
            status: s.status,
            timestamp: s.timestamp ? new Date(Number(s.timestamp) * 1000) : new Date(),
            recipientId: s.recipient_id ?? null,
          });
        }
        for (const m of value?.messages ?? []) {
          inbound.push({
            providerMessageId: m.id,
            from: m.from,
            type: m.type,
            body: m.text?.body ?? m.button?.text ?? '',
            timestamp: m.timestamp ? new Date(Number(m.timestamp) * 1000) : new Date(),
          });
        }
      }
    }
    return { statuses, inbound, phoneNumberId };
  }
}

export default WhatsAppAdapter;
