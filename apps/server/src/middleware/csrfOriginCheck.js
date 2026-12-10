// CSRF defence for cookie-authenticated mutations — SECURITY.md.
// SameSite cookies are the first line; state-changing requests that carry
// the auth cookie must also present an Origin/Referer matching CLIENT_URL
// when one is present. Bearer-authenticated calls are exempt (no ambient
// credentials). Requests with no Origin/Referer (curl, supertest, mobile)
// are allowed — the check only rejects a *mismatched* origin.
// (API_DOCUMENTATION.md §1.3 used to describe a double-submit CSRF token;
// the Origin/Referer check is what SECURITY.md fixes for Phase 1, so that
// is what is implemented. See the Phase 1 report for the deviation note.)
import { corsOrigins } from '../config/cors.js';
import { ApiError } from '../../../../packages/shared/src/errors.js';
import { ACCESS_COOKIE } from './auth.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function csrfOriginCheck(req, _res, next) {
  if (SAFE_METHODS.has(req.method)) return next();
  if (!req.cookies?.[ACCESS_COOKIE]) return next(); // Bearer / public route
  const origin = req.headers.origin || req.headers.referer;
  if (!origin) return next();
  let originHost;
  try {
    originHost = new URL(origin).origin;
  } catch {
    return next(ApiError.forbidden('Invalid Origin header', 'CSRF_ERROR'));
  }
  if (!corsOrigins().includes(originHost)) {
    return next(ApiError.forbidden('Origin does not match the allowed client origin', 'CSRF_ERROR'));
  }
  next();
}

export default csrfOriginCheck;
