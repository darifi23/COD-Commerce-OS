// MOCK WhatsApp adapter — the DEFAULT adapter until a workspace has
// verified real WhatsApp Business credentials (Phase 4 brief §4.3).
// Labelled `mock` everywhere it appears; it makes NO network calls and
// logs every send to the Messages collection via whatsappService (the
// service, not this adapter, owns the DB write).
//
// Health-check rules (documented, deterministic — tests rely on them):
//   - phoneNumberId and accessToken must both be non-empty strings;
//   - accessToken must be at least 8 characters (a short/garbage token
//     such as 'bad' fails the check → integration stays `not_connected`).
// Send rules:
//   - accessToken starting with 'fail' simulates a provider failure
//     (throws — the jobs queue retries per policy, then dead-letters).
//   - otherwise returns a deterministic-looking `wamid.mock_…` id and a
//     SIMULATED template cost of 50 centimes (0.50 MAD). That cost is a
//     mock placeholder, NOT Meta's real per-message pricing.
// Template messages are the only business-initiated sends; sendText is
// provided for completeness and is also simulated.
import crypto from 'node:crypto';
import { WhatsAppAdapter } from './base.js';

export const MOCK_TEMPLATE_COST_MINOR = 50;

export class MockWhatsAppAdapter extends WhatsAppAdapter {
  get adapterName() {
    return 'mock';
  }

  async healthCheck() {
    const { phoneNumberId, accessToken } = this.credentials ?? {};
    if (!phoneNumberId || typeof phoneNumberId !== 'string') {
      return { ok: false, error: 'Mock WhatsApp health check failed: phoneNumberId is missing' };
    }
    if (!accessToken || typeof accessToken !== 'string' || accessToken.length < 8) {
      return { ok: false, error: 'Mock WhatsApp health check failed: access token is missing or invalid' };
    }
    return { ok: true, detail: 'Mock WhatsApp adapter: credentials look valid (no live call made)' };
  }

  async sendTemplate({ to, templateName, language = 'en', params = [] }) {
    if (
      typeof this.credentials?.accessToken === 'string' &&
      this.credentials.accessToken.startsWith('fail')
    ) {
      const err = new Error('Mock WhatsApp provider failure (simulated)');
      err.code = 'PROVIDER_ERROR';
      err.providerCode = 'mock_send_failed';
      throw err;
    }
    const seed = `${to}|${templateName}|${language}|${params.join(',')}|${Date.now()}`;
    const providerMessageId = `wamid.mock_${crypto.createHash('sha256').update(seed).digest('hex').slice(0, 24)}`;
    return { providerMessageId, status: 'sent', costMinor: MOCK_TEMPLATE_COST_MINOR };
  }

  async sendText({ to, body: _body }) {
    if (
      typeof this.credentials?.accessToken === 'string' &&
      this.credentials.accessToken.startsWith('fail')
    ) {
      const err = new Error('Mock WhatsApp provider failure (simulated)');
      err.code = 'PROVIDER_ERROR';
      err.providerCode = 'mock_send_failed';
      throw err;
    }
    const seed = `${to}|text|${Date.now()}`;
    const providerMessageId = `wamid.mock_${crypto.createHash('sha256').update(seed).digest('hex').slice(0, 24)}`;
    return { providerMessageId, status: 'sent', costMinor: 0 };
  }
}

export default MockWhatsAppAdapter;
