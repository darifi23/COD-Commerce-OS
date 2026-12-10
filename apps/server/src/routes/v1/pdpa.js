// PDPA routes — Morocco Law 09-08 (docs/PDPA_DATA.md, SECURITY.md).
// Base /api/v1/pdpa. All workspace routes are tenant-scoped through the
// x-workspace-id header (workspaceScope) and role-gated server-side:
// export is Owner/Admin, workspace deletion is Owner only. Account
// deletion is account-scoped (requireAuth only) and deletes only the
// requesting user's own account.
import { Router } from 'express';
import { sendSuccess } from '../../../../../packages/shared/src/response.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { requireAuth, clearCookieOptions, ACCESS_COOKIE, REFRESH_COOKIE } from '../../middleware/auth.js';
import { workspaceScope } from '../../middleware/workspaceScope.js';
import { requireRole } from '../../middleware/permissions.js';
import { validate } from '../../middleware/validate.js';
import { auditMeta, writeAudit } from '../../utils/audit.js';
import * as pdpaService from '../../services/pdpaService.js';
import { deleteWorkspaceSchema, deleteAccountSchema } from '../../validation/pdpa.js';

const router = Router();

const ownerAdmin = requireRole('owner', 'admin');
const ownerOnly = requireRole('owner');

// ---- Merchant data export (workspace-scoped) ----

router.get(
  '/export',
  requireAuth,
  workspaceScope,
  ownerAdmin,
  asyncHandler(async (req, res) => {
    const bundle = await pdpaService.buildWorkspaceExport(req.workspaceId, req.user, auditMeta(req));
    const stamp = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="workspace-export-${stamp}.json"`);
    return res.send(JSON.stringify(bundle, null, 2));
  }),
);

router.get(
  '/export/orders.csv',
  requireAuth,
  workspaceScope,
  ownerAdmin,
  asyncHandler(async (req, res) => {
    const csv = await pdpaService.exportOrdersCsv(req.workspaceId);
    await writeAudit({
      workspaceId: req.workspaceId,
      actor: req.user,
      action: 'pdpa.export',
      entityType: 'Workspace',
      entityId: String(req.workspaceId),
      after: { format: 'orders.csv' },
      ...auditMeta(req),
    });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="orders-export.csv"');
    return res.send(csv);
  }),
);

router.get(
  '/export/customers.csv',
  requireAuth,
  workspaceScope,
  ownerAdmin,
  asyncHandler(async (req, res) => {
    const csv = await pdpaService.exportCustomersCsv(req.workspaceId);
    await writeAudit({
      workspaceId: req.workspaceId,
      actor: req.user,
      action: 'pdpa.export',
      entityType: 'Workspace',
      entityId: String(req.workspaceId),
      after: { format: 'customers.csv' },
      ...auditMeta(req),
    });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="customers-export.csv"');
    return res.send(csv);
  }),
);

// ---- Workspace deletion (Owner only, confirmed by exact workspace name) ----

router.post(
  '/workspace/delete',
  requireAuth,
  workspaceScope,
  ownerOnly,
  validate(deleteWorkspaceSchema),
  asyncHandler(async (req, res) => {
    const result = await pdpaService.deleteWorkspaceData(req.workspaceId, req.user, auditMeta(req), {
      workspaceName: req.body.workspaceName,
    });
    return sendSuccess(res, result);
  }),
);

// ---- Account deletion (own account only, confirmed by exact account email) ----

router.post(
  '/account/delete',
  requireAuth,
  validate(deleteAccountSchema),
  asyncHandler(async (req, res) => {
    const result = await pdpaService.deleteAccount(req.user.id, req.user, auditMeta(req), {
      email: req.body.email,
    });
    res.cookie(ACCESS_COOKIE, '', clearCookieOptions());
    res.cookie(REFRESH_COOKIE, '', clearCookieOptions());
    return sendSuccess(res, result);
  }),
);

export default router;
