// Webhook signature verification — SECURITY.md, SYSTEM_ARCHITECTURE §6.6.
//
// WhatsApp (Meta): every POST carries `X-Hub-Signature-256: sha256=<hex>`,
// an HMAC-SHA256 of the RAW request body keyed with the Meta App Secret.
// Verified 2026-12-10 via web search:
//   - https://fedme.dev/blog/whatsapp-cloud-api-webhooks-at-scale
//   - https://dev.to/wapgrowai_org/handling-whatsapp-cloud-api-webhooks-in-nodejs-signatures-retries-and-duplicate-events-4dci
//   - https://omni.z-api.io/academy/articles/whatsapp-webhook-signature-verification-x-hub-signature-256/
//   (official reference: Meta for Developers, WhatsApp Cloud API —
//   developers.facebook.com/docs/whatsapp/cloud-api)
// The raw bytes must be hashed BEFORE any JSON parser touches them —
// re-encoding the parsed object changes whitespace/escaping and breaks
// the hash. app.js stashes `req.rawBody` via the express.json `verify`
// callback for exactly this reason. Comparison is constant-time, with a
// length check first (crypto.timingSafeEqual throws on unequal lengths).
//
// Generic carrier HMAC: `sha256=<hex>` or bare hex in a provider header,
// same construction, secret from the carrier integration / env.
import crypto from 'node:crypto';

export function hmacSha256Hex(secret, rawBody) {
  const body = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody ?? ''), 'utf8');
  return crypto.createHmac('sha256', secret).update(body).digest('hex');
}

/**
 * Verify an HMAC-SHA256 signature header against the raw body.
 * Accepts `sha256=<hex>` (Meta style) or a bare hex digest.
 * Returns false (never throws) for a missing/ malformed header or secret.
 */
export function verifyHmacSha256Signature(rawBody, signatureHeader, secret) {
  if (!secret || !signatureHeader) return false;
  const received = String(signatureHeader).startsWith('sha256=')
    ? String(signatureHeader).slice('sha256='.length)
    : String(signatureHeader);
  if (!/^[0-9a-fA-F]+$/.test(received)) return false;
  const expectedHex = hmacSha256Hex(secret, rawBody);
  const receivedBuf = Buffer.from(received.toLowerCase(), 'utf8');
  const expectedBuf = Buffer.from(expectedHex, 'utf8');
  if (receivedBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(receivedBuf, expectedBuf);
}

/** WhatsApp-specific alias: header `X-Hub-Signature-256`, secret = App Secret. */
export function verifyWhatsAppSignature(rawBody, signatureHeader, appSecret) {
  return verifyHmacSha256Signature(rawBody, signatureHeader, appSecret);
}

/** Sign a payload (test helper / outbound verification): `sha256=<hex>`. */
export function signPayload(secret, rawBody) {
  return `sha256=${hmacSha256Hex(secret, rawBody)}`;
}

export default { hmacSha256Hex, verifyHmacSha256Signature, verifyWhatsAppSignature, signPayload };
