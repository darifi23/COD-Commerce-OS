// Auth routes — docs/API_DOCUMENTATION.md §2.
// Public: register, login, forgot-password, reset-password.
// Auth: logout, refresh (refresh cookie), me, change-password, sessions.
// Cookies: access `cco_token` (15 min), refresh `cco_refresh` (7 days,
// rotating, single-use). Login/register never reveal whether an email exists.
import { Router } from 'express';
import { env } from '../../config/env.js';
import { sendSuccess } from '../../../../../packages/shared/src/response.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import {
  requireAuth,
  accessCookieOptions,
  refreshCookieOptions,
  clearCookieOptions,
  ACCESS_COOKIE,
  REFRESH_COOKIE,
} from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { authLimiter } from '../../middleware/rateLimit.js';
import { auditMeta } from '../../utils/audit.js';
import * as authService from '../../services/authService.js';
import {
  registerSchema,
  loginSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
  changePasswordSchema,
} from '../../validation/auth.js';

const router = Router();

function setAuthCookies(res, { accessToken, refreshToken }) {
  res.cookie(ACCESS_COOKIE, accessToken, accessCookieOptions());
  res.cookie(REFRESH_COOKIE, refreshToken, refreshCookieOptions());
}

function clearAuthCookies(res) {
  res.cookie(ACCESS_COOKIE, '', clearCookieOptions());
  res.cookie(REFRESH_COOKIE, '', clearCookieOptions());
}

router.post(
  '/register',
  authLimiter,
  validate(registerSchema),
  asyncHandler(async (req, res) => {
    const result = await authService.register(req.body, auditMeta(req));
    setAuthCookies(res, result);
    return sendSuccess(
      res,
      { user: result.user, workspace: result.workspace, membership: result.membership },
      201,
    );
  }),
);

router.post(
  '/login',
  authLimiter,
  validate(loginSchema),
  asyncHandler(async (req, res) => {
    const result = await authService.login(req.body, auditMeta(req));
    setAuthCookies(res, result);
    return sendSuccess(res, { user: result.user, workspaces: result.workspaces });
  }),
);

router.post(
  '/logout',
  requireAuth,
  asyncHandler(async (req, res) => {
    const result = await authService.logout(req.user.id, req.cookies?.[REFRESH_COOKIE], auditMeta(req));
    clearAuthCookies(res);
    return sendSuccess(res, result);
  }),
);

router.post(
  '/refresh',
  asyncHandler(async (req, res) => {
    const result = await authService.refresh(req.cookies?.[REFRESH_COOKIE], auditMeta(req));
    setAuthCookies(res, result);
    return sendSuccess(res, { refreshed: true });
  }),
);

router.get(
  '/me',
  requireAuth,
  asyncHandler(async (req, res) => {
    const result = await authService.getMe(req.user.id);
    return sendSuccess(res, { ...result, currentWorkspaceId: req.headers['x-workspace-id'] || null });
  }),
);

router.post(
  '/forgot-password',
  authLimiter,
  validate(forgotPasswordSchema),
  asyncHandler(async (req, res) => {
    const result = await authService.forgotPassword(req.body.email, auditMeta(req));
    // The raw reset token is returned ONLY in test env, for testability.
    // In dev/prod the caller gets the same generic message and no token:
    // the link reaches the user via a configured email provider (Phase 1
    // has none — see the Phase 1 report). The token is never logged.
    const data = { message: result.message };
    if (env.NODE_ENV === 'test' && result.resetToken) data.resetToken = result.resetToken;
    return sendSuccess(res, data);
  }),
);

router.post(
  '/reset-password',
  authLimiter,
  validate(resetPasswordSchema),
  asyncHandler(async (req, res) => {
    const result = await authService.resetPassword(req.body.token, req.body.newPassword, auditMeta(req));
    return sendSuccess(res, result);
  }),
);

router.post(
  '/change-password',
  requireAuth,
  validate(changePasswordSchema),
  asyncHandler(async (req, res) => {
    const result = await authService.changePassword(
      req.user.id,
      req.body.currentPassword,
      req.body.newPassword,
      req.sessionId,
      auditMeta(req),
    );
    return sendSuccess(res, result);
  }),
);

router.get(
  '/sessions',
  requireAuth,
  asyncHandler(async (req, res) => {
    const result = await authService.listSessions(req.user.id, req.sessionId);
    return sendSuccess(res, result);
  }),
);

router.delete(
  '/sessions/:sessionId',
  requireAuth,
  asyncHandler(async (req, res) => {
    const result = await authService.revokeSession(req.user.id, req.params.sessionId, auditMeta(req));
    // Revoking the current session logs this device out too.
    if (req.params.sessionId === req.sessionId) clearAuthCookies(res);
    return sendSuccess(res, result);
  }),
);

// Revoke all sessions except the current one (API docs §2).
router.delete(
  '/sessions',
  requireAuth,
  asyncHandler(async (req, res) => {
    const result = await authService.revokeAllSessions(req.user.id, req.sessionId, auditMeta(req));
    return sendSuccess(res, result);
  }),
);

// Revoke ALL sessions including the current one (task 1.4).
router.post(
  '/revoke-all',
  requireAuth,
  asyncHandler(async (req, res) => {
    const result = await authService.revokeAllSessions(req.user.id, null, auditMeta(req));
    clearAuthCookies(res);
    return sendSuccess(res, result);
  }),
);

export default router;
