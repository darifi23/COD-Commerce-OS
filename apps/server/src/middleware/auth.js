// Authentication middleware — SYSTEM_ARCHITECTURE.md §6.1.
// Access JWT (15 min) in http-only cookie `cco_token`, Bearer fallback for
// API clients. Refresh is a rotating opaque token in cookie `cco_refresh`
// (see services/authService.js). Cookies: httpOnly, Secure + SameSite=None
// when COOKIE_SECURE=true or in production, otherwise non-secure +
// SameSite=Lax (dev only).
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { ApiError } from '../../../../packages/shared/src/errors.js';
import User from '../models/User.js';

export const ACCESS_COOKIE = 'cco_token';
export const REFRESH_COOKIE = 'cco_refresh';

// Cookie security policy — the staging root cause (2026-12-10): the server
// ran with NODE_ENV != 'production', so cookies were emitted SameSite=Lax
// without Secure; browsers withhold a Lax cookie on cross-site fetch
// (Vercel frontend -> Railway backend), so the user looked logged in
// while every authenticated API call got 401.
// Rule: a cookie is Secure when the deployer says so (COOKIE_SECURE=true)
// OR the environment is production; SameSite=None is only ever emitted
// together with Secure=true (browsers reject None without Secure).
// COOKIE_SECURE=true therefore fixes cross-site cookies on any
// non-production deploy (e.g. Railway staging) without flipping NODE_ENV.
export function cookieSecure() {
  return env.COOKIE_SECURE === true || env.NODE_ENV === 'production';
}

function baseCookieOptions() {
  const secure = cookieSecure();
  return {
    httpOnly: true,
    secure,
    sameSite: secure ? 'none' : 'lax',
    path: '/',
  };
}

export function accessCookieOptions() {
  return {
    ...baseCookieOptions(),
    maxAge: 15 * 60 * 1000,
  };
}

export function refreshCookieOptions() {
  return {
    ...baseCookieOptions(),
    maxAge: env.JWT_REFRESH_EXPIRES_DAYS * 24 * 60 * 60 * 1000,
  };
}

export function clearCookieOptions() {
  // Clear must match the attributes the cookie was set with (Secure /
  // SameSite / path) or the browser will not remove it.
  return {
    ...baseCookieOptions(),
    maxAge: 0,
  };
}

export function signAccessToken(userId, sessionId) {
  return jwt.sign({ sub: String(userId), sid: String(sessionId), type: 'access' }, env.JWT_ACCESS_SECRET, {
    expiresIn: env.JWT_ACCESS_EXPIRES_IN,
  });
}

function tokenFromRequest(req) {
  if (req.cookies?.[ACCESS_COOKIE]) return req.cookies[ACCESS_COOKIE];
  const h = req.headers.authorization;
  if (h?.startsWith('Bearer ')) return h.slice(7);
  return null;
}

export async function requireAuth(req, _res, next) {
  try {
    const token = tokenFromRequest(req);
    if (!token) throw ApiError.unauthorized('Authentication required', 'UNAUTHENTICATED');
    let payload;
    try {
      payload = jwt.verify(token, env.JWT_ACCESS_SECRET);
    } catch {
      throw ApiError.unauthorized('Invalid or expired token', 'UNAUTHENTICATED');
    }
    if (payload.type !== 'access') {
      throw ApiError.unauthorized('Invalid token type', 'UNAUTHENTICATED');
    }
    const user = await User.findById(payload.sub)
      .select('_id name email role status passwordChangedAt refreshTokens')
      .lean();
    if (!user) throw ApiError.unauthorized('Account not found', 'UNAUTHENTICATED');
    if (user.status !== 'active') {
      throw ApiError.unauthorized('Account is not active', 'UNAUTHENTICATED');
    }
    // [FIX 6.1] Access tokens are only valid while their session lives.
    // Before this, logout / revokeSession / password-change (other
    // sessions) revoked only the refresh token, so the 15-minute access
    // token kept working until expiry. Now the session subdocument must
    // exist, be unrevoked and unexpired — otherwise the token is dead
    // immediately, not after its 15 minutes.
    if (!payload.sid) {
      throw ApiError.unauthorized('Invalid token: no session', 'UNAUTHENTICATED');
    }
    const session = (user.refreshTokens || []).find((t) => String(t._id) === String(payload.sid));
    if (!session || session.revokedAt || new Date(session.expiresAt) <= new Date()) {
      throw ApiError.unauthorized('Session revoked or expired', 'UNAUTHENTICATED');
    }
    // Tokens issued before the last password change are invalid.
    if (user.passwordChangedAt && payload.iat * 1000 < new Date(user.passwordChangedAt).getTime()) {
      throw ApiError.unauthorized('Token invalidated by password change', 'UNAUTHENTICATED');
    }
    req.user = {
      id: String(user._id),
      name: user.name,
      email: user.email,
      platformRole: user.role,
    };
    req.sessionId = payload.sid || null;
    next();
  } catch (err) {
    next(err);
  }
}

export default {
  requireAuth,
  signAccessToken,
  accessCookieOptions,
  refreshCookieOptions,
  clearCookieOptions,
};
