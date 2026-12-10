// Billing routes — API docs §12.5 (Phase 6 §6.6). Base /api/v1/billing.
// Reads: Owner/Admin (billing:read). Plan changes: Owner only
// (billing:manage) — changing the plan is a money decision.
// No payment provider is connected: every response carries
// provider 'manual' + paymentConfigured false, prices are null, and
// GET /billing/invoices returns [] honestly (no fake invoices).
import { Router } from 'express';
import { sendSuccess } from '../../../../../packages/shared/src/response.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { requireAuth } from '../../middleware/auth.js';
import { workspaceScope } from '../../middleware/workspaceScope.js';
import { requirePermission, PERMISSIONS } from '../../middleware/permissions.js';
import { validate } from '../../middleware/validate.js';
import { auditMeta } from '../../utils/audit.js';
import { publicSubscription } from '../../utils/serializers.js';
import * as billingService from '../../services/billingService.js';
import { changePlanSchema, billingUsageQuerySchema } from '../../validation/billing.js';

const router = Router();
router.use(requireAuth, workspaceScope);

const readBilling = requirePermission(PERMISSIONS.BILLING_READ);
const manageBilling = requirePermission(PERMISSIONS.BILLING_MANAGE);

router.get(
  '/subscription',
  readBilling,
  asyncHandler(async (req, res) => {
    const { subscription, usage } = await billingService.getSubscription(req.workspaceId);
    return sendSuccess(res, { subscription: publicSubscription(subscription, usage) });
  }),
);

router.get(
  '/plans',
  readBilling,
  asyncHandler(async (_req, res) => {
    // Every plan is labelled payment_not_configured until a provider is
    // chosen and prices are set by Waha — see billingService PLANS.
    const plans = billingService.listPlans().map((p) => ({ ...p, paymentStatus: 'payment_not_configured' }));
    return sendSuccess(res, { plans });
  }),
);

router.post(
  '/subscription/change-plan',
  manageBilling,
  validate(changePlanSchema),
  asyncHandler(async (req, res) => {
    const subscription = await billingService.changePlan(
      req.workspaceId,
      req.user,
      req.body.planId,
      auditMeta(req),
    );
    const usage = await billingService.getCurrentUsage(req.workspaceId);
    return sendSuccess(res, { subscription: publicSubscription(subscription, usage) });
  }),
);

router.get(
  '/usage',
  readBilling,
  validate(billingUsageQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const { subscription } = await billingService.getSubscription(req.workspaceId);
    const usage = await billingService.getUsageForRange(req.workspaceId, req.query);
    return sendSuccess(res, {
      usage: {
        orders: usage.orders,
        seats: usage.seats,
        stores: usage.stores,
        whatsappMessages: usage.whatsappMessages,
        aiCalls: usage.aiCalls,
        period: usage.period,
      },
      limits: subscription.limits,
      plan: subscription.plan,
    });
  }),
);

router.get(
  '/invoices',
  readBilling,
  asyncHandler(async (_req, res) => {
    // Honest empty: no billing provider is connected, so no invoice can
    // exist. This is [] by design, not a placeholder to fill with fakes.
    return sendSuccess(res, { invoices: [] });
  }),
);

export default router;
