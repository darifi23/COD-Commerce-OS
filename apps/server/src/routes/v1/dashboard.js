// Dashboard overview — API docs §11. Base /api/v1/dashboard.
// Read-only; FINANCE_READ (Owner/Admin/Manager/Viewer) — same gate as
// every other finance read. The doc says "Member"; the implemented gate
// is FINANCE_READ (see API docs §11, Phase 3 note).
import { Router } from 'express';
import { sendSuccess } from '../../../../../packages/shared/src/response.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { requireAuth } from '../../middleware/auth.js';
import { workspaceScope } from '../../middleware/workspaceScope.js';
import { requirePermission, PERMISSIONS } from '../../middleware/permissions.js';
import { validate } from '../../middleware/validate.js';
import { getDashboardOverview } from '../../services/analyticsService.js';
import { dashboardQuerySchema } from '../../validation/analytics.js';

const router = Router();
router.use(requireAuth, workspaceScope);

router.get(
  '/overview',
  requirePermission(PERMISSIONS.FINANCE_READ),
  validate(dashboardQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const overview = await getDashboardOverview(req.workspaceId, req.query);
    return sendSuccess(res, overview, 200, { basis: 'delivered' });
  }),
);

export default router;
