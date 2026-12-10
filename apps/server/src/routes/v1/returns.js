// Returns routes — Phase 5 §5.3. Base /api/v1/returns.
// This module SUPERSEDES the Phase 3 finance-only endpoint
// POST /api/v1/finance/returns/:orderId (kept working): the finance
// effect is shared, so a return is never double-counted.
// Roles: manage (Owner/Admin/Manager, returns:manage); read (returns:read).
import { Router } from 'express';
import { sendSuccess } from '../../../../../packages/shared/src/response.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { requireAuth } from '../../middleware/auth.js';
import { workspaceScope } from '../../middleware/workspaceScope.js';
import { requirePermission, PERMISSIONS } from '../../middleware/permissions.js';
import { validate } from '../../middleware/validate.js';
import { auditMeta } from '../../utils/audit.js';
import { publicReturn } from '../../utils/serializers.js';
import { publicOrder } from '../../utils/serializers.js';
import * as returnsService from '../../services/returnsService.js';
import { requestReturnSchema, returnsQuerySchema, returnNoteSchema } from '../../validation/returns.js';

const router = Router();
router.use(requireAuth, workspaceScope);

const manageReturns = requirePermission(PERMISSIONS.RETURNS_MANAGE);
const readReturns = requirePermission(PERMISSIONS.RETURNS_READ);

router.get(
  '/',
  readReturns,
  validate(returnsQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const { items, meta } = await returnsService.listReturns(req.workspaceId, req.query);
    return sendSuccess(res, { returns: items.map(publicReturn) }, 200, meta);
  }),
);

router.post(
  '/',
  manageReturns,
  validate(requestReturnSchema),
  asyncHandler(async (req, res) => {
    const ret = await returnsService.requestReturn(req.workspaceId, req.user, req.body, auditMeta(req));
    return sendSuccess(res, { return: publicReturn(ret) }, 201);
  }),
);

router.get(
  '/:id',
  readReturns,
  asyncHandler(async (req, res) => {
    const ret = await returnsService.getReturn(req.workspaceId, req.params.id);
    return sendSuccess(res, { return: publicReturn(ret) });
  }),
);

router.post(
  '/:id/approve',
  manageReturns,
  asyncHandler(async (req, res) => {
    const ret = await returnsService.approveReturn(req.workspaceId, req.user, req.params.id, auditMeta(req));
    return sendSuccess(res, { return: publicReturn(ret) });
  }),
);

router.post(
  '/:id/reject',
  manageReturns,
  validate(returnNoteSchema),
  asyncHandler(async (req, res) => {
    const ret = await returnsService.rejectReturn(
      req.workspaceId,
      req.user,
      req.params.id,
      req.body,
      auditMeta(req),
    );
    return sendSuccess(res, { return: publicReturn(ret) });
  }),
);

router.post(
  '/:id/receive',
  manageReturns,
  validate(returnNoteSchema),
  asyncHandler(async (req, res) => {
    const ret = await returnsService.receiveReturn(
      req.workspaceId,
      req.user,
      req.params.id,
      req.body,
      auditMeta(req),
    );
    return sendSuccess(res, { return: publicReturn(ret) });
  }),
);

router.post(
  '/:id/refund',
  manageReturns,
  asyncHandler(async (req, res) => {
    const ret = await returnsService.refundReturn(req.workspaceId, req.user, req.params.id, auditMeta(req));
    return sendSuccess(res, { return: publicReturn(ret) });
  }),
);

router.post(
  '/:id/exchange',
  manageReturns,
  asyncHandler(async (req, res) => {
    const { ret, replacement } = await returnsService.exchangeReturn(
      req.workspaceId,
      req.user,
      req.params.id,
      auditMeta(req),
    );
    return sendSuccess(res, {
      return: publicReturn(ret),
      replacementOrder: publicOrder(replacement, true),
    });
  }),
);

export default router;
