// Store routes — DATABASE_SCHEMA.md §4, API docs §5 (Phase 1 subset).
// All routes are workspace-scoped via the x-workspace-id header.
import { Router } from 'express';
import { sendSuccess } from '../../../../../packages/shared/src/response.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { requireAuth } from '../../middleware/auth.js';
import { workspaceScope } from '../../middleware/workspaceScope.js';
import { requireRole, requirePermission, PERMISSIONS } from '../../middleware/permissions.js';
import { validate } from '../../middleware/validate.js';
import { auditMeta } from '../../utils/audit.js';
import * as storeService from '../../services/storeService.js';
import { createStoreSchema, updateStoreSchema } from '../../validation/stores.js';
import { paginationQuerySchema } from '../../validation/workspaces.js';

const router = Router();

router.use(requireAuth, workspaceScope);

router.get(
  '/',
  validate(paginationQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const result = await storeService.listStores(req.workspaceId, req.query);
    return sendSuccess(res, result.stores, 200, result.meta);
  }),
);

router.post(
  '/',
  requirePermission(PERMISSIONS.STORE_MANAGE),
  validate(createStoreSchema),
  asyncHandler(async (req, res) => {
    const store = await storeService.createStore(req.workspaceId, req.user, req.body, auditMeta(req));
    return sendSuccess(res, { store }, 201);
  }),
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const store = await storeService.getStore(req.workspaceId, req.params.id);
    return sendSuccess(res, { store });
  }),
);

router.patch(
  '/:id',
  requirePermission(PERMISSIONS.STORE_MANAGE),
  validate(updateStoreSchema),
  asyncHandler(async (req, res) => {
    const store = await storeService.updateStore(
      req.workspaceId,
      req.user,
      req.params.id,
      req.body,
      auditMeta(req),
    );
    return sendSuccess(res, { store });
  }),
);

router.delete(
  '/:id',
  requireRole('owner', 'admin'),
  asyncHandler(async (req, res) => {
    const result = await storeService.deleteStore(req.workspaceId, req.user, req.params.id, auditMeta(req));
    return sendSuccess(res, result);
  }),
);

export default router;
