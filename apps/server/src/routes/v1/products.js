// Product routes — DATABASE_SCHEMA.md §5–6, API docs §6.
// All routes are workspace-scoped via the x-workspace-id header.
import { Router } from 'express';
import { sendSuccess } from '../../../../../packages/shared/src/response.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { requireAuth } from '../../middleware/auth.js';
import { workspaceScope } from '../../middleware/workspaceScope.js';
import { requireRole, requirePermission, PERMISSIONS } from '../../middleware/permissions.js';
import { validate } from '../../middleware/validate.js';
import { auditMeta } from '../../utils/audit.js';
import { canViewCosts } from '../../utils/costs.js';
import * as productsService from '../../services/productsService.js';
import {
  createProductSchema,
  updateProductSchema,
  variantInputSchema,
  updateVariantSchema,
  stockAdjustmentSchema,
  productsQuerySchema,
  performanceQuerySchema,
} from '../../validation/products.js';
import { paginationQuerySchema } from '../../validation/workspaces.js';

const router = Router();

router.use(requireAuth, workspaceScope);

async function showCosts(req) {
  return canViewCosts(req.workspaceId, req.membership.role);
}

router.get(
  '/',
  validate(productsQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const result = await productsService.listProducts(req.workspaceId, req.query, await showCosts(req));
    return sendSuccess(res, result.products, 200, result.meta);
  }),
);

router.post(
  '/',
  requirePermission(PERMISSIONS.PRODUCT_MANAGE),
  validate(createProductSchema),
  asyncHandler(async (req, res) => {
    const product = await productsService.createProduct(req.workspaceId, req.user, req.body, auditMeta(req));
    return sendSuccess(res, { product }, 201);
  }),
);

// Static sub-paths must come before /:id.
router.get(
  '/low-stock',
  requirePermission(PERMISSIONS.PRODUCT_MANAGE),
  validate(paginationQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const result = await productsService.listLowStock(req.workspaceId, req.query);
    return sendSuccess(res, result.variants, 200, result.meta);
  }),
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const product = await productsService.getProduct(req.workspaceId, req.params.id, await showCosts(req));
    return sendSuccess(res, { product });
  }),
);

router.patch(
  '/:id',
  requirePermission(PERMISSIONS.PRODUCT_MANAGE),
  validate(updateProductSchema),
  asyncHandler(async (req, res) => {
    const product = await productsService.updateProduct(
      req.workspaceId,
      req.user,
      req.params.id,
      req.body,
      auditMeta(req),
    );
    return sendSuccess(res, { product });
  }),
);

router.delete(
  '/:id',
  requireRole('owner', 'admin'),
  asyncHandler(async (req, res) => {
    const result = await productsService.deleteProduct(
      req.workspaceId,
      req.user,
      req.params.id,
      auditMeta(req),
    );
    return sendSuccess(res, result);
  }),
);

router.get(
  '/:id/performance',
  requirePermission(PERMISSIONS.PRODUCT_MANAGE),
  validate(performanceQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const performance = await productsService.getProductPerformance(
      req.workspaceId,
      req.params.id,
      req.query,
      await showCosts(req),
    );
    return sendSuccess(res, { performance });
  }),
);

router.post(
  '/:id/variants',
  requirePermission(PERMISSIONS.PRODUCT_MANAGE),
  validate(variantInputSchema),
  asyncHandler(async (req, res) => {
    const variant = await productsService.createVariant(
      req.workspaceId,
      req.user,
      req.params.id,
      req.body,
      auditMeta(req),
    );
    return sendSuccess(res, { variant }, 201);
  }),
);

router.patch(
  '/:id/variants/:variantId',
  requirePermission(PERMISSIONS.PRODUCT_MANAGE),
  validate(updateVariantSchema),
  asyncHandler(async (req, res) => {
    const variant = await productsService.updateVariant(
      req.workspaceId,
      req.user,
      req.params.id,
      req.params.variantId,
      req.body,
      auditMeta(req),
    );
    return sendSuccess(res, { variant });
  }),
);

router.delete(
  '/:id/variants/:variantId',
  requireRole('owner', 'admin'),
  asyncHandler(async (req, res) => {
    const result = await productsService.deleteVariant(
      req.workspaceId,
      req.user,
      req.params.id,
      req.params.variantId,
      auditMeta(req),
    );
    return sendSuccess(res, result);
  }),
);

router.get(
  '/:id/variants/:variantId/stock',
  validate(paginationQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const result = await productsService.listVariantStock(
      req.workspaceId,
      req.params.id,
      req.params.variantId,
      req.query,
    );
    return sendSuccess(res, result, 200, result.meta);
  }),
);

router.post(
  '/:id/variants/:variantId/stock',
  requirePermission(PERMISSIONS.PRODUCT_MANAGE),
  validate(stockAdjustmentSchema),
  asyncHandler(async (req, res) => {
    const { type, qtyDelta, reason, note } = req.body;
    // Verify the variant belongs to this product (404 otherwise).
    await productsService.getVariant(req.workspaceId, req.params.id, req.params.variantId);
    // API doc §6: `sale`/`return` are system-only and rejected here (422).
    // The schema reason enum has no `loss` — it maps to `correction`.
    const reasonMap = {
      restock: 'restock',
      adjustment: 'manual_adjustment',
      damage: 'damage',
      loss: 'correction',
    };
    const { variant, movement } = await productsService.adjustStock(req.workspaceId, {
      variantId: req.params.variantId,
      delta: qtyDelta,
      reason: reasonMap[type],
      referenceType: 'ProductVariant',
      referenceId: req.params.variantId,
      actorId: req.user.id,
      note: `${reason}${note ? ` — ${note}` : ''}`,
    });
    return sendSuccess(res, { movement, stockQuantity: variant.stockQuantity }, 201);
  }),
);

export default router;
