// Tenant isolation — SYSTEM_ARCHITECTURE.md §6.2.
// Deliberate hardening vs KDP: NO silent default workspace.
//  - Missing x-workspace-id header on a tenant route → 400 WORKSPACE_REQUIRED
//  - Unknown / non-member workspace → 403 FORBIDDEN (never data, never a
//    404 that leaks another workspace's existence)
//  - Membership must be active; invited/suspended memberships get no access.
// The header is the ONLY source: query/body workspaceId values are ignored
// here (and stripped by Zod validation downstream), so a client-sent
// workspaceId in the body can never override the verified one.
import mongoose from 'mongoose';
import { ApiError } from '../../../../packages/shared/src/errors.js';
import WorkspaceMember from '../models/WorkspaceMember.js';
import Workspace from '../models/Workspace.js';

export async function workspaceScope(req, _res, next) {
  try {
    if (!req.user) throw ApiError.unauthorized('Authentication required', 'UNAUTHENTICATED');
    const requested = req.headers['x-workspace-id'];
    if (!requested) {
      throw ApiError.badRequest(
        'A workspace is required for this request — send the x-workspace-id header',
        'WORKSPACE_REQUIRED',
      );
    }
    if (!mongoose.isValidObjectId(requested)) {
      throw ApiError.badRequest('Invalid workspace id', 'VALIDATION_ERROR', [
        { field: 'x-workspace-id', message: 'Invalid workspace id' },
      ]);
    }
    const membership = await WorkspaceMember.findOne({
      workspaceId: requested,
      userId: req.user.id,
      status: 'active',
    }).lean();
    if (!membership) {
      throw ApiError.forbidden('You are not a member of this workspace', 'FORBIDDEN');
    }
    const workspace = await Workspace.findById(requested).select('_id name slug status').lean();
    if (!workspace) {
      throw ApiError.forbidden('You are not a member of this workspace', 'FORBIDDEN');
    }
    req.workspaceId = String(membership.workspaceId);
    req.workspace = workspace;
    req.membership = {
      id: String(membership._id),
      role: membership.role,
      workspaceId: req.workspaceId,
      userId: String(membership.userId),
    };
    next();
  } catch (err) {
    next(err);
  }
}

export default workspaceScope;
