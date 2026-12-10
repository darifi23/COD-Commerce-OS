// Analytics — API docs §11. Base /api/v1/analytics.
// Read-only aggregations from real Orders/profit data; FINANCE_READ
// (Owner/Admin/Manager/Viewer) — same gate as every other finance read.
// The doc says "Manager+"; the implemented gate is FINANCE_READ
// (see API docs §11, Phase 3 note).
import { Router } from 'express';
import { sendSuccess } from '../../../../../packages/shared/src/response.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { requireAuth } from '../../middleware/auth.js';
import { workspaceScope } from '../../middleware/workspaceScope.js';
import { requirePermission, PERMISSIONS } from '../../middleware/permissions.js';
import { validate } from '../../middleware/validate.js';
import {
  getAnalyticsOrders,
  getAnalyticsRevenue,
  getDeliveryPerformance,
  getAnalyticsCustomers,
} from '../../services/analyticsService.js';
import {
  getCohorts,
  getCitiesAnalytics,
  getProductsAnalytics,
  getCarriersAnalytics,
  naturalLanguageQuery,
} from '../../services/advancedAnalyticsService.js';
import {
  analyticsOrdersQuerySchema,
  analyticsRevenueQuerySchema,
  deliveryPerformanceQuerySchema,
  analyticsCustomersQuerySchema,
  advancedAnalyticsQuerySchema,
  naturalLanguageSchema,
} from '../../validation/analytics.js';

const router = Router();
router.use(requireAuth, workspaceScope);

const readFinance = requirePermission(PERMISSIONS.FINANCE_READ);

router.get(
  '/orders',
  readFinance,
  validate(analyticsOrdersQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const data = await getAnalyticsOrders(req.workspaceId, req.query);
    return sendSuccess(res, data);
  }),
);

router.get(
  '/revenue',
  readFinance,
  validate(analyticsRevenueQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const data = await getAnalyticsRevenue(req.workspaceId, req.query);
    return sendSuccess(res, data);
  }),
);

router.get(
  '/delivery-performance',
  readFinance,
  validate(deliveryPerformanceQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const data = await getDeliveryPerformance(req.workspaceId, req.query);
    return sendSuccess(res, data);
  }),
);

router.get(
  '/customers',
  readFinance,
  validate(analyticsCustomersQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const data = await getAnalyticsCustomers(req.workspaceId, req.query);
    return sendSuccess(res, data);
  }),
);

// ---- Phase 5 advanced analytics (§5.6) ----

router.get(
  '/cohorts',
  readFinance,
  validate(advancedAnalyticsQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const data = await getCohorts(req.workspaceId, req.query);
    return sendSuccess(res, data);
  }),
);

router.get(
  '/cities',
  readFinance,
  validate(advancedAnalyticsQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const data = await getCitiesAnalytics(req.workspaceId, req.query);
    return sendSuccess(res, data);
  }),
);

router.get(
  '/products',
  readFinance,
  validate(advancedAnalyticsQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const data = await getProductsAnalytics(req.workspaceId, req.query);
    return sendSuccess(res, data);
  }),
);

router.get(
  '/carriers',
  readFinance,
  validate(advancedAnalyticsQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const data = await getCarriersAnalytics(req.workspaceId, req.query);
    return sendSuccess(res, data);
  }),
);

router.post(
  '/natural-language',
  readFinance,
  validate(naturalLanguageSchema),
  asyncHandler(async (req, res) => {
    const data = await naturalLanguageQuery(req.workspaceId, req.body.query);
    return sendSuccess(res, data);
  }),
);

export default router;
