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
import {
  createCarrierSchema,
  updateCarrierSchema,
  senditTestParcelSchema,
  senditDistrictsQuerySchema,
  senditRatesQuerySchema,
} from '../../validation/integrations.js';
import {
  createCarrier,
  getCarrier,
  updateCarrier,
  listCarriersMerged,
} from '../../services/carriersService.js';
import {
  listSenditDistricts,
  lookupSenditRate,
  createTestParcel,
  getSenditWebhookUrl,
} from '../../services/senditService.js';
import { enqueueSenditDistrictsSync } from '../../services/integrationsService.js';

const router = Router();
router.use(requireAuth, workspaceScope);

// --- Sendit (first live carrier) — before /:id so 'sendit' is never
// treated as a carrier id. Rates come from the synced districts, never
// from a hardcoded tariff. ---
const senditRead = requirePermission(PERMISSIONS.SHIPMENT_READ, PERMISSIONS.INTEGRATION_READ);

router.get(
  '/sendit/districts',
  senditRead,
  validate(senditDistrictsQuerySchema, 'query'),
  asyncHandler(async (req, res) => sendSuccess(res, await listSenditDistricts(req.workspaceId, req.query))),
);

router.get(
  '/sendit/rates',
  senditRead,
  validate(senditRatesQuerySchema, 'query'),
  asyncHandler(async (req, res) =>
    sendSuccess(res, { rate: await lookupSenditRate(req.workspaceId, req.query) }),
  ),
);

router.post(
  '/sendit/districts/sync',
  requireRole('owner', 'admin'),
  asyncHandler(async (req, res) =>
    sendSuccess(res, await enqueueSenditDistrictsSync(req.workspaceId, req.user), 202),
  ),
);

router.post(
  '/sendit/test-parcel',
  requireRole('owner', 'admin'),
  validate(senditTestParcelSchema),
  asyncHandler(async (req, res) =>
    sendSuccess(res, { testParcel: await createTestParcel(req.workspaceId, req.user, req.body) }, 201),
  ),
);

router.get(
  '/sendit/webhook-url',
  requireRole('owner', 'admin'),
  asyncHandler(async (req, res) => sendSuccess(res, await getSenditWebhookUrl(req.workspaceId, req))),
);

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
