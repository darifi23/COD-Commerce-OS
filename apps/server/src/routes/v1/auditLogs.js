// Audit-log read — DATABASE_SCHEMA.md §23: append-only, readable by
// Owner/Admin only. (API docs §12.6 says Manager+; the schema is the
// stricter rule and wins — see the Phase 1 report.)
import { Router } from 'express';
import { sendSuccess } from '../../../../../packages/shared/src/response.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { requireAuth } from '../../middleware/auth.js';
import { workspaceScope } from '../../middleware/workspaceScope.js';
import { requireRole } from '../../middleware/permissions.js';
import { validate } from '../../middleware/validate.js';
import AuditLog from '../../models/AuditLog.js';
import { parsePagination, buildMeta } from '../../../../../packages/shared/src/pagination.js';
import { paginationQuerySchema } from '../../validation/workspaces.js';

const router = Router();

router.use(requireAuth, workspaceScope, requireRole('owner', 'admin'));

router.get(
  '/',
  validate(paginationQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query);
    const filter = { workspaceId: req.workspaceId };
    if (typeof req.query.action === 'string') filter.action = req.query.action;
    if (typeof req.query.entityType === 'string') filter.entityType = req.query.entityType;
    const [logs, total] = await Promise.all([
      AuditLog.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      AuditLog.countDocuments(filter),
    ]);
    const data = logs.map((l) => ({
      id: String(l._id),
      workspaceId: String(l.workspaceId),
      actorId: l.actorId ? String(l.actorId) : null,
      actorName: l.actorName,
      actorEmail: l.actorEmail,
      action: l.action,
      entityType: l.entityType,
      entityId: l.entityId,
      before: l.before,
      after: l.after,
      ip: l.ip,
      createdAt: l.createdAt,
    }));
    return sendSuccess(res, { logs: data }, 200, buildMeta({ page, limit, total }));
  }),
);

export default router;
