// Reconciliation routes — alias of the finance reconciliation endpoints
// under /api/v1/reconciliation (the task brief's alternate base; the API
// docs §10.3 canonical paths live under /api/v1/finance/reconciliation).
import { Router } from 'express';
import { sendSuccess } from '../../../../../packages/shared/src/response.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { requireAuth } from '../../middleware/auth.js';
import { workspaceScope } from '../../middleware/workspaceScope.js';
import { requirePermission, PERMISSIONS } from '../../middleware/permissions.js';
import { validate } from '../../middleware/validate.js';
import * as financeService from '../../services/financeService.js';
import { reconciliationQuerySchema } from '../../validation/finance.js';

const router = Router();
router.use(requireAuth, workspaceScope);

const readFinance = requirePermission(PERMISSIONS.FINANCE_READ);

router.get(
  '/exceptions',
  readFinance,
  validate(reconciliationQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const { items, meta } = await financeService.getReconciliationExceptions(req.workspaceId, req.query);
    return sendSuccess(res, { exceptions: items }, 200, meta);
  }),
);

router.get(
  '/',
  readFinance,
  validate(reconciliationQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const summary = await financeService.getReconciliationSummary(req.workspaceId, req.query);
    return sendSuccess(res, summary, 200, { basis: 'settled_vs_expected' });
  }),
);

export default router;
