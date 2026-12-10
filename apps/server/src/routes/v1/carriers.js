// Carriers — API docs §9.1. Base /api/v1/carriers.
// Phase 3 shape is preserved for GET /: distinct carriers actually seen
// in this workspace's payouts and orders. Phase 4 adds Carrier
// configuration rows (POST/PATCH/GET by id, Owner/Admin for writes) and
// the labelled Mock Carrier once a mock Carrier row exists — see
// services/carriersService.listCarriersMerged.
import { Router } from 'express';
import { sendSuccess } from '../../../../../packages/shared/src/response.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { requireAuth } from '../../middleware/auth.js';
import { workspaceScope } from '../../middleware/workspaceScope.js';
import { requirePermission, requireRole, PERMISSIONS } from '../../middleware/permissions.js';
import { validate } from '../../middleware/validate.js';
import { createCarrierSchema, updateCarrierSchema } from '../../validation/integrations.js';
import {
  createCarrier,
  getCarrier,
  updateCarrier,
  listCarriersMerged,
} from '../../services/carriersService.js';

const router = Router();
router.use(requireAuth, workspaceScope);

router.get(
  '/',
  requirePermission(PERMISSIONS.FINANCE_READ),
  asyncHandler(async (req, res) => {
    const data = await listCarriersMerged(req.workspaceId);
    return sendSuccess(res, data);
  }),
);

router.post(
  '/',
  requireRole('owner', 'admin'),
  validate(createCarrierSchema),
  asyncHandler(async (req, res) =>
    sendSuccess(res, { carrier: await createCarrier(req.workspaceId, req.user, req.body) }, 201),
  ),
);

router.get(
  '/:id',
  requirePermission(PERMISSIONS.FINANCE_READ),
  asyncHandler(async (req, res) =>
    sendSuccess(res, { carrier: await getCarrier(req.workspaceId, req.params.id) }),
  ),
);

router.patch(
  '/:id',
  requireRole('owner', 'admin'),
  validate(updateCarrierSchema),
  asyncHandler(async (req, res) =>
    sendSuccess(res, {
      carrier: await updateCarrier(req.workspaceId, req.user, req.params.id, req.body),
    }),
  ),
);

export default router;
