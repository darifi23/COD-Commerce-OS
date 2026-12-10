// Import job routes — DATABASE_SCHEMA.md §8.4, API docs §8.5.
// All routes are workspace-scoped via the x-workspace-id header.
// Deleting a job deletes the job record + stored raw rows, never the
// orders it created.
import { Router } from 'express';
import { sendSuccess } from '../../../../../packages/shared/src/response.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { requireAuth } from '../../middleware/auth.js';
import { workspaceScope } from '../../middleware/workspaceScope.js';
import { requireRole } from '../../middleware/permissions.js';
import { validate } from '../../middleware/validate.js';
import { auditMeta } from '../../utils/audit.js';
import * as importService from '../../services/importService.js';
import { paginationQuerySchema } from '../../validation/workspaces.js';

const router = Router();

router.use(requireAuth, workspaceScope);

router.get(
  '/',
  requireRole('owner', 'admin', 'manager'),
  validate(paginationQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const result = await importService.listImportJobs(req.workspaceId, req.query);
    return sendSuccess(res, result.importJobs, 200, result.meta);
  }),
);

router.get(
  '/:id',
  requireRole('owner', 'admin', 'manager'),
  asyncHandler(async (req, res) => {
    const importJob = await importService.getImportJob(req.workspaceId, req.params.id);
    return sendSuccess(res, { importJob });
  }),
);

router.post(
  '/:id/reprocess',
  requireRole('owner', 'admin', 'manager'),
  asyncHandler(async (req, res) => {
    const importJob = await importService.reprocessImportJob(req.workspaceId, req.user, req.params.id);
    return sendSuccess(res, { importJob }, 202);
  }),
);

router.delete(
  '/:id',
  requireRole('owner', 'admin'),
  asyncHandler(async (req, res) => {
    const result = await importService.deleteImportJob(
      req.workspaceId,
      req.user,
      req.params.id,
      auditMeta(req),
    );
    return sendSuccess(res, result);
  }),
);

export default router;
