// Token helpers: crypto-random tokens are stored as SHA-256 hashes only.
// The raw token is never stored and never logged.
import crypto from 'node:crypto';

export function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function randomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('hex');
}

export default { sha256, randomToken };
