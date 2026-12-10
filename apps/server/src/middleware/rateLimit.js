// Rate limiting — docs/API_DOCUMENTATION.md §1.7, SECURITY.md.
// Auth endpoints are stricter than the general API. Limits are env-tunable
// (RATE_LIMIT_AUTH_MAX / RATE_LIMIT_API_MAX). All 429s use the standard
// error envelope with code RATE_LIMITED and a Retry-After header.
import rateLimit from 'express-rate-limit';
import { env } from '../config/env.js';

function rateLimitBody() {
  return {
    success: false,
    data: null,
    meta: null,
    error: { code: 'RATE_LIMITED', message: 'Too many requests, please try again later' },
  };
}

export const apiLimiter = rateLimit({
  windowMs: env.RATE_LIMIT_API_WINDOW_MS,
  max: env.RATE_LIMIT_API_MAX,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: rateLimitBody(),
});

export const authLimiter = rateLimit({
  windowMs: env.RATE_LIMIT_AUTH_WINDOW_MS,
  max: env.RATE_LIMIT_AUTH_MAX,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: rateLimitBody(),
  // Key on IP + the login/reset email when present, so one attacker's
  // failures do not lock out other users sharing an IP.
  keyGenerator: (req) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.toLowerCase() : '';
    return email ? `${req.ip}:${email}` : req.ip;
  },
});

// Webhooks: higher burst than the general API (providers retry on
// non-2xx, so a tight limit would cause a retry storm). Signature
// verification, not the limiter, is the security control here.
export const webhookLimiter = rateLimit({
  windowMs: env.RATE_LIMIT_WEBHOOK_WINDOW_MS,
  max: env.RATE_LIMIT_WEBHOOK_MAX,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: rateLimitBody(),
});

export default { apiLimiter, authLimiter, webhookLimiter };
