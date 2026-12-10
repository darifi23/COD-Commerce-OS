// Credential encryption — AES-256-GCM, key from env (SECURITY.md §Secrets,
// DATABASE_SCHEMA.md §21). The key comes from INTEGRATION_ENCRYPTION_KEY
// (preferred) or SECRETS_ENCRYPTION_KEY (the name used in the Phase 0
// schema doc). Accepted forms: 64 hex chars (32 bytes), 44-char base64
// (32 bytes), or any other string (SHA-256-hashed to 32 bytes — only for
// dev/test convenience, never for production). Generate with:
//   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
// Ciphertext format: base64(iv).base64(authTag).base64(ciphertext).
// Plaintext credentials are NEVER logged and NEVER returned by any API;
// only this module (via integrationsService) decrypts, in memory, per call.
import crypto from 'node:crypto';

let cachedTestKey = null;

function parseKey(raw) {
  if (/^[0-9a-fA-F]{64}$/.test(raw)) return Buffer.from(raw, 'hex');
  if (/^[A-Za-z0-9+/]{43}=$/.test(raw)) {
    const buf = Buffer.from(raw, 'base64');
    if (buf.length === 32) return buf;
  }
  // Dev/test fallback: hash an arbitrary string to 32 bytes.
  return crypto.createHash('sha256').update(raw).digest();
}

export function getEncryptionKey() {
  const raw = process.env.INTEGRATION_ENCRYPTION_KEY || process.env.SECRETS_ENCRYPTION_KEY;
  if (raw) return parseKey(raw);
  if (process.env.NODE_ENV === 'test') {
    // Tests run without a configured key (tests/setup.js sets one, but a
    // unit test importing this module directly must not crash). The key is
    // ephemeral to this process — ciphertext made with it cannot be
    // decrypted after a restart, which is exactly why production must set
    // the env var.
    if (!cachedTestKey) cachedTestKey = crypto.randomBytes(32);
    return cachedTestKey;
  }
  throw new Error('INTEGRATION_ENCRYPTION_KEY is not configured — set a 64-hex-char key (see .env.example)');
}

export function encryptCredentials(credentials) {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = JSON.stringify(credentials ?? {});
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv.toString('base64'), tag.toString('base64'), ciphertext.toString('base64')].join('.');
}

export function decryptCredentials(ciphertext) {
  if (!ciphertext) return {};
  const key = getEncryptionKey();
  const [ivB64, tagB64, dataB64] = String(ciphertext).split('.');
  if (!ivB64 || !tagB64 || !dataB64) throw new Error('Invalid credential ciphertext format');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  const plaintext = Buffer.concat([
    decipher.update(Buffer.from(dataB64, 'base64')),
    decipher.final(),
  ]).toString('utf8');
  return JSON.parse(plaintext);
}

/** True when the value looks like an AES-256-GCM ciphertext from this module. */
export function looksEncrypted(value) {
  return typeof value === 'string' && value.split('.').length === 3 && value.length > 40;
}

export default { getEncryptionKey, encryptCredentials, decryptCredentials, looksEncrypted };
