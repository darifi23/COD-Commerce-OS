// Jobs routes — Phase 4 §4.2 observability. Base /api/v1/jobs.
// Owner/Admin/Manager only (job payloads can carry order context).
import { Router } from 'express';
import { sendSuccess } from '../../../../../packages/shared/src/response.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { requireAuth } from '../../middleware/auth.js';
import { workspaceScope } from '../../middleware/workspaceScope.js';
import { requirePermission, PERMISSIONS } from '../../middleware/permissions.js';
import { validate } from '../../middleware/validate.js';
import { listQuerySchema } from '../../validation/integrations.js';
import { listJobs, getJob } from '../../services/jobsService.js';

const router = Router();
router.use(requireAuth, workspaceScope);

router.get(
  '/',
  requirePermission(PERMISSIONS.JOB_READ),
  validate(listQuerySchema, 'query'),
  asyncHandler(async (req, res) => sendSuccess(res, await listJobs(req.workspaceId, req.query))),
);

router.get(
  '/:id',
  requirePermission(PERMISSIONS.JOB_READ),
  asyncHandler(async (req, res) => sendSuccess(res, { job: await getJob(req.workspaceId, req.params.id) })),
);

export default router;
