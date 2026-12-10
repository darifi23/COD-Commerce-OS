// Shipments routes — API docs §9.1. Base /api/v1/shipments.
import { Router } from 'express';
import { sendSuccess } from '../../../../../packages/shared/src/response.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { requireAuth } from '../../middleware/auth.js';
import { workspaceScope } from '../../middleware/workspaceScope.js';
import { requirePermission, requireRole, PERMISSIONS } from '../../middleware/permissions.js';
import { validate } from '../../middleware/validate.js';
import {
  createShipmentSchema,
  cancelShipmentSchema,
  listQuerySchema,
} from '../../validation/integrations.js';
import {
  createShipment,
  listShipments,
  getShipment,
  getShipmentByTracking,
  cancelShipment,
  syncShipment,
  getShipmentLabel,
} from '../../services/shipmentsService.js';

const router = Router();
router.use(requireAuth, workspaceScope);

router.get(
  '/',
  requirePermission(PERMISSIONS.SHIPMENT_READ),
  validate(listQuerySchema, 'query'),
  asyncHandler(async (req, res) => sendSuccess(res, await listShipments(req.workspaceId, req.query))),
);

router.post(
  '/',
  requirePermission(PERMISSIONS.SHIPMENT_MANAGE),
  validate(createShipmentSchema),
  asyncHandler(async (req, res) => {
    const { shipment, order } = await createShipment(
      req.workspaceId,
      req.user,
      req.membership.role,
      req.body,
    );
    return sendSuccess(res, { shipment, order }, 201);
  }),
);

router.get(
  '/track/:trackingNumber',
  requirePermission(PERMISSIONS.SHIPMENT_READ),
  asyncHandler(async (req, res) =>
    sendSuccess(res, await getShipmentByTracking(req.workspaceId, req.params.trackingNumber)),
  ),
);

router.get(
  '/:id',
  requirePermission(PERMISSIONS.SHIPMENT_READ),
  asyncHandler(async (req, res) => sendSuccess(res, await getShipment(req.workspaceId, req.params.id))),
);

router.post(
  '/:id/cancel',
  requireRole('owner', 'admin', 'manager'),
  validate(cancelShipmentSchema),
  asyncHandler(async (req, res) => {
    const { shipment, order } = await cancelShipment(
      req.workspaceId,
      req.user,
      req.membership.role,
      req.params.id,
      req.body.reason || '',
    );
    return sendSuccess(res, { shipment, order });
  }),
);

router.post(
  '/:id/sync',
  requirePermission(PERMISSIONS.SHIPMENT_MANAGE),
  asyncHandler(async (req, res) =>
    sendSuccess(res, {
      shipment: await syncShipment(req.workspaceId, req.params.id, req.user),
    }),
  ),
);

// Shipping label (Sendit: GET /deliveries/getlabels). Returns the PDF
// bytes when the carrier returns one, else { labelUrl }.
router.get(
  '/:id/label',
  requirePermission(PERMISSIONS.SHIPMENT_READ),
  asyncHandler(async (req, res) => {
    const label = await getShipmentLabel(req.workspaceId, req.params.id);
    if (label?.pdf) {
      res.set('Content-Type', label.contentType || 'application/pdf');
      res.set('Content-Disposition', `attachment; filename="label-${req.params.id}.pdf"`);
      return res.status(200).send(label.pdf);
    }
    return sendSuccess(res, { label });
  }),
);

export default router;
