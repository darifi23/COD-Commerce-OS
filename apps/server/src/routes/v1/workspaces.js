// Workspace + team routes — docs/API_DOCUMENTATION.md §4.
// Invite route choice (task 1.5 allowed one): the canonical invite endpoint
// is POST /workspaces/:id/members (creates the invite); the API-doc alias
// POST /workspaces/:id/members/invite is also mounted. Accept is
// POST /workspaces/:id/members/accept { token } and, for emailed links,
// POST /api/v1/invites/:token/accept (mounted in app.js on the same handler).
import { Router } from 'express';
import mongoose from 'mongoose';
import { ApiError } from '../../../../../packages/shared/src/errors.js';
import { sendSuccess } from '../../../../../packages/shared/src/response.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { requireAuth } from '../../middleware/auth.js';
import { workspaceScope } from '../../middleware/workspaceScope.js';
import { requireRole, requirePermission, PERMISSIONS } from '../../middleware/permissions.js';
import { validate } from '../../middleware/validate.js';
import { auditMeta } from '../../utils/audit.js';
import * as workspaceService from '../../services/workspaceService.js';
import {
  createWorkspaceSchema,
  updateWorkspaceSchema,
  inviteMemberSchema,
  acceptInviteSchema,
  changeRoleSchema,
  paginationQuerySchema,
} from '../../validation/workspaces.js';

const router = Router();

function assertWorkspaceParam(req) {
  if (!mongoose.isValidObjectId(req.params.id)) {
    throw ApiError.notFound('Workspace not found', 'NOT_FOUND');
  }
  // The :id in the URL must be the workspace the membership was verified
  // for — a member of A cannot act on B by putting B's id in the URL.
  if (req.params.id !== req.workspaceId) {
    throw ApiError.forbidden('You are not a member of this workspace', 'FORBIDDEN');
  }
}

// --- Workspaces (no workspace scope: these resolve membership themselves) ---

router.post(
  '/',
  requireAuth,
  validate(createWorkspaceSchema),
  asyncHandler(async (req, res) => {
    const result = await workspaceService.createWorkspace(req.user, req.body, auditMeta(req));
    return sendSuccess(res, result, 201);
  }),
);

router.get(
  '/',
  requireAuth,
  asyncHandler(async (req, res) => {
    const workspaces = await workspaceService.listMyWorkspaces(req.user.id);
    return sendSuccess(res, { workspaces });
  }),
);

// Accept-invite is registered BEFORE the workspaceScope middleware below:
// the invitee is not a member yet, so membership cannot be verified.
router.post(
  '/:id/members/accept',
  requireAuth,
  validate(acceptInviteSchema),
  asyncHandler(async (req, res) => {
    const result = await workspaceService.acceptInvite(req.body.token, req.user, auditMeta(req));
    return sendSuccess(res, result);
  }),
);

// --- Workspace-scoped routes below (header + membership verified) ---

router.use('/:id', requireAuth, workspaceScope, (req, _res, next) => {
  assertWorkspaceParam(req);
  next();
});

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const workspace = await workspaceService.getWorkspace(req.workspaceId);
    return sendSuccess(res, { workspace });
  }),
);

router.patch(
  '/:id',
  requirePermission(PERMISSIONS.WORKSPACE_MANAGE),
  validate(updateWorkspaceSchema),
  asyncHandler(async (req, res) => {
    const workspace = await workspaceService.updateWorkspace(
      req.workspaceId,
      req.user,
      req.body,
      auditMeta(req),
    );
    return sendSuccess(res, { workspace });
  }),
);

router.get(
  '/:id/members',
  requireRole('owner', 'admin', 'manager'),
  validate(paginationQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const result = await workspaceService.listMembers(req.workspaceId, req.query);
    return sendSuccess(res, { members: result.members }, 200, result.meta);
  }),
);

async function inviteHandler(req, res) {
  const result = await workspaceService.inviteMember(req.workspaceId, req.user, req.body, auditMeta(req));
  return sendSuccess(res, result, 201);
}

router.post(
  '/:id/members',
  requirePermission(PERMISSIONS.TEAM_MANAGE),
  validate(inviteMemberSchema),
  asyncHandler(inviteHandler),
);

router.post(
  '/:id/members/invite',
  requirePermission(PERMISSIONS.TEAM_MANAGE),
  validate(inviteMemberSchema),
  asyncHandler(inviteHandler),
);

export async function acceptInviteHandler(req, res) {
  const token = req.params.token || req.body.token;
  if (!token)
    throw ApiError.badRequest('Invitation token is required', 'VALIDATION_ERROR', [
      { field: 'token', message: 'Invitation token is required' },
    ]);
  const result = await workspaceService.acceptInvite(token, req.user, auditMeta(req));
  return sendSuccess(res, result);
}

router.patch(
  '/:id/members/:userId',
  requirePermission(PERMISSIONS.TEAM_MANAGE),
  validate(changeRoleSchema),
  asyncHandler(async (req, res) => {
    const membership = await workspaceService.changeRole(
      req.workspaceId,
      req.user,
      req.params.userId,
      req.body.role,
      auditMeta(req),
    );
    return sendSuccess(res, { membership });
  }),
);

router.delete(
  '/:id/members/:userId',
  requirePermission(PERMISSIONS.TEAM_MANAGE),
  asyncHandler(async (req, res) => {
    const result = await workspaceService.removeMember(
      req.workspaceId,
      req.user,
      req.params.userId,
      auditMeta(req),
    );
    return sendSuccess(res, result);
  }),
);

export default router;
