// REAL WhatsApp Cloud API adapter (Meta) — Phase 4 §4.3.
//
// Verified 2026-12-10 via web search (do NOT rebuild from memory —
// provider APIs drift; re-verify before going live):
//   - Send endpoint + template body shape:
//     https://theautomate.ai/blog/send-whatsapp-template-message-api/
//     (Graph API v26.0 at the time of that article; v27.0 is the latest
//     per Meta's changelog of 4 Nov 2026 —
//     https://theautomate.ai/blog/whatsapp-api-rust/)
//   - Template-only outside the 24h window, opt-in required, error
//     131047 (window closed) / 132001 (unknown template/language):
//     https://whatsapp.resmi.id/en/artikel/cara-kirim-pesan-template-whatsapp-cloud-api-contoh-request
//   - Webhook signature (X-Hub-Signature-256, HMAC-SHA256 over raw body,
//     app secret) + GET handshake (hub.mode=subscribe, hub.verify_token,
//     hub.challenge):
//     https://fedme.dev/blog/whatsapp-cloud-api-webhooks-at-scale
//   - Official reference: Meta for Developers — WhatsApp Cloud API,
//     developers.facebook.com/docs/whatsapp/cloud-api
//
// Request: POST https://graph.facebook.com/<version>/<PHONE_NUMBER_ID>/messages
//   Headers: Authorization: Bearer <ACCESS_TOKEN>, Content-Type: application/json
//   Body (template): { messaging_product: 'whatsapp', to: '<digits, no +>',
//     type: 'template', template: { name, language: { code },
//     components: [{ type: 'body', parameters: [{ type: 'text', text }] }] } }
// Response 200: { messages: [{ id: 'wamid.…' }], contacts: [{ input, wa_id }] }
//   — accepted, NOT delivered; delivery comes via webhook.
// Health check: GET https://graph.facebook.com/<version>/<PHONE_NUMBER_ID>
//   with the token (returns the number's profile when the token is valid).
//
// BLOCKER: no WhatsApp Business app / phone number / access token exists
// for Waha yet, so this adapter has NEVER been exercised against Meta.
// It is only constructed when an integration's adapter is 'meta_cloud'
// AND its health check passes; the mock adapter is the default.
import { WhatsAppAdapter } from './base.js';
import { verifyWhatsAppSignature } from '../../utils/webhookSignature.js';
import { ApiError } from '../../../../../packages/shared/src/errors.js';

const DEFAULT_VERSION = process.env.WHATSAPP_GRAPH_API_VERSION || 'v27.0';

function providerError(status, bodyText, fallback) {
  let detail = fallback;
  try {
    const parsed = JSON.parse(bodyText);
    const err = parsed?.error;
    if (err) detail = `Meta error ${err.code ?? ''}: ${err.message ?? fallback}`.trim();
  } catch {
    // Keep the fallback; never include the raw body (it may echo secrets).
  }
  return new ApiError(502, detail, 'PROVIDER_ERROR', [{ field: 'provider', message: detail }]);
}

export class MetaCloudWhatsAppAdapter extends WhatsAppAdapter {
  get adapterName() {
    return 'meta_cloud';
  }

  get graphVersion() {
    return this.config?.graphApiVersion || DEFAULT_VERSION;
  }

  get phoneNumberId() {
    return this.credentials?.phoneNumberId || this.config?.phoneNumberId;
  }

  get accessToken() {
    return this.credentials?.accessToken;
  }

  messagesUrl() {
    return `https://graph.facebook.com/${this.graphVersion}/${this.phoneNumberId}/messages`;
  }

  async healthCheck() {
    if (!this.phoneNumberId || !this.accessToken) {
      return { ok: false, error: 'Meta Cloud API health check failed: phoneNumberId/accessToken missing' };
    }
    try {
      const res = await fetch(
        `https://graph.facebook.com/${this.graphVersion}/${this.phoneNumberId}?fields=display_phone_number,verified_name`,
        { headers: { Authorization: `Bearer ${this.accessToken}` }, signal: AbortSignal.timeout(10000) },
      );
      if (!res.ok) {
        return { ok: false, error: `Meta Cloud API health check failed: HTTP ${res.status}` };
      }
      const data = await res.json();
      return {
        ok: true,
        detail: `Meta Cloud API reachable (number: ${data.display_phone_number ?? 'unknown'})`,
      };
    } catch (err) {
      return { ok: false, error: `Meta Cloud API health check failed: ${err.message}` };
    }
  }

  buildTemplateBody({ to, templateName, language = 'en', params = [] }) {
    const body = {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: String(to).replace(/^\+/, '').replace(/[\s-]/g, ''),
      type: 'template',
      template: { name: templateName, language: { code: language } },
    };
    if (params.length) {
      body.template.components = [
        { type: 'body', parameters: params.map((text) => ({ type: 'text', text: String(text) })) },
      ];
    }
    return body;
  }

  async callMessages(payload) {
    const res = await fetch(this.messagesUrl(), {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15000),
    });
    const text = await res.text();
    if (!res.ok) throw providerError(res.status, text, `WhatsApp send failed (HTTP ${res.status})`);
    const data = JSON.parse(text);
    const providerMessageId = data?.messages?.[0]?.id;
    if (!providerMessageId) throw providerError(res.status, text, 'WhatsApp send returned no message id');
    return providerMessageId;
  }

  async sendTemplate({ to, templateName, language = 'en', params = [] }) {
    const providerMessageId = await this.callMessages(
      this.buildTemplateBody({ to, templateName, language, params }),
    );
    // Meta does not return the message price in the send response; cost
    // is reconciled from the provider's billing/webhook data (0 here).
    return { providerMessageId, status: 'sent', costMinor: 0 };
  }

  async sendText({ to, body }) {
    const providerMessageId = await this.callMessages({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: String(to).replace(/^\+/, '').replace(/[\s-]/g, ''),
      type: 'text',
      text: { preview_url: false, body },
    });
    return { providerMessageId, status: 'sent', costMinor: 0 };
  }

  verifyWebhookSignature(rawBody, signature) {
    return verifyWhatsAppSignature(rawBody, signature, this.credentials?.appSecret);
  }
}

export default MetaCloudWhatsAppAdapter;
