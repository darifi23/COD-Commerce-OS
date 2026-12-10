// Customer routes — DATABASE_SCHEMA.md §7, API docs §7.
// All routes are workspace-scoped via the x-workspace-id header.
import { Router } from 'express';
import { z } from 'zod';
import { sendSuccess } from '../../../../../packages/shared/src/response.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { requireAuth } from '../../middleware/auth.js';
import { workspaceScope } from '../../middleware/workspaceScope.js';
import { requireRole, requirePermission, PERMISSIONS } from '../../middleware/permissions.js';
import { validate } from '../../middleware/validate.js';
import { auditMeta } from '../../utils/audit.js';
import { canViewCosts } from '../../utils/costs.js';
import * as customersService from '../../services/customersService.js';
import {
  createCustomerSchema,
  updateCustomerSchema,
  customersQuerySchema,
  customerOrdersQuerySchema,
} from '../../validation/customers.js';

const router = Router();

router.use(requireAuth, workspaceScope);

const noteSchema = z.object({ text: z.string().trim().min(1, 'Note text is required').max(5000) });
const tagsSchema = z.object({
  tag: z.string().trim().min(1).max(50).optional(),
  tags: z.array(z.string().trim().min(1).max(50)).max(20).optional(),
});

router.get(
  '/',
  requirePermission(PERMISSIONS.CUSTOMER_READ),
  validate(customersQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const result = await customersService.listCustomers(req.workspaceId, req.query);
    return sendSuccess(res, result.customers, 200, result.meta);
  }),
);

router.post(
  '/',
  requirePermission(PERMISSIONS.CUSTOMER_MANAGE),
  validate(createCustomerSchema),
  asyncHandler(async (req, res) => {
    const customer = await customersService.createCustomer(
      req.workspaceId,
      req.user,
      req.body,
      auditMeta(req),
    );
    return sendSuccess(res, { customer }, 201);
  }),
);

router.get(
  '/:id',
  requirePermission(PERMISSIONS.CUSTOMER_READ),
  asyncHandler(async (req, res) => {
    const customer = await customersService.getCustomer(req.workspaceId, req.params.id);
    return sendSuccess(res, { customer });
  }),
);

router.get(
  '/:id/orders',
  requirePermission(PERMISSIONS.CUSTOMER_READ),
  validate(customerOrdersQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const showCosts = await canViewCosts(req.workspaceId, req.membership.role);
    const result = await customersService.listCustomerOrders(
      req.workspaceId,
      req.params.id,
      req.query,
      showCosts,
    );
    return sendSuccess(res, result.orders, 200, result.meta);
  }),
);

router.patch(
  '/:id',
  requirePermission(PERMISSIONS.CUSTOMER_MANAGE),
  validate(updateCustomerSchema),
  asyncHandler(async (req, res) => {
    const customer = await customersService.updateCustomer(
      req.workspaceId,
      req.user,
      req.params.id,
      req.body,
      auditMeta(req),
    );
    return sendSuccess(res, { customer });
  }),
);

router.delete(
  '/:id',
  requireRole('owner', 'admin'),
  asyncHandler(async (req, res) => {
    const result = await customersService.anonymiseCustomer(
      req.workspaceId,
      req.user,
      req.params.id,
      auditMeta(req),
    );
    return sendSuccess(res, result);
  }),
);

router.post(
  '/:id/notes',
  requirePermission(PERMISSIONS.CUSTOMER_MANAGE),
  validate(noteSchema),
  asyncHandler(async (req, res) => {
    const customer = await customersService.addCustomerNote(
      req.workspaceId,
      req.user,
      req.params.id,
      req.body.text,
      auditMeta(req),
    );
    return sendSuccess(res, { customer }, 201);
  }),
);

router.post(
  '/:id/tags',
  requirePermission(PERMISSIONS.CUSTOMER_MANAGE),
  validate(tagsSchema),
  asyncHandler(async (req, res) => {
    const tags = req.body.tags || (req.body.tag ? [req.body.tag] : []);
    const customer = await customersService.addCustomerTags(
      req.workspaceId,
      req.user,
      req.params.id,
      tags,
      auditMeta(req),
    );
    return sendSuccess(res, { customer });
  }),
);

router.delete(
  '/:id/tags/:tag',
  requirePermission(PERMISSIONS.CUSTOMER_MANAGE),
  asyncHandler(async (req, res) => {
    const customer = await customersService.removeCustomerTag(
      req.workspaceId,
      req.user,
      req.params.id,
      req.params.tag,
      auditMeta(req),
    );
    return sendSuccess(res, { customer });
  }),
);

export default router;
