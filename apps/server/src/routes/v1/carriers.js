// Carriers — API docs §9.1 (Phase 3 shape). Base /api/v1/carriers.
// There is no Carrier model in Phase 3, so there is no POST/PATCH and
// no adapter/status fields: GET returns the distinct carriers actually
// seen in this workspace's payouts and orders (see
// analyticsService.listCarriers for the shape and the `id` rule).
// Read-only; FINANCE_READ (Owner/Admin/Manager/Viewer).
import { Router } from 'express';
import { sendSuccess } from '../../../../../packages/shared/src/response.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { requireAuth } from '../../middleware/auth.js';
import { workspaceScope } from '../../middleware/workspaceScope.js';
import { requirePermission, PERMISSIONS } from '../../middleware/permissions.js';
import { listCarriers } from '../../services/analyticsService.js';

const router = Router();
router.use(requireAuth, workspaceScope);

router.get(
  '/',
  requirePermission(PERMISSIONS.FINANCE_READ),
  asyncHandler(async (req, res) => {
    const data = await listCarriers(req.workspaceId);
    return sendSuccess(res, data);
  }),
);

export default router;
