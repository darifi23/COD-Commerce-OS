// Order routes — DATABASE_SCHEMA.md §8, API docs §8.
// All routes are workspace-scoped via the x-workspace-id header.
// Static sub-paths (/export, /import, /duplicates, /bulk) are registered
// BEFORE /:id so Express never treats them as an order id.
import { Router } from 'express';
import multer from 'multer';
import { sendSuccess, sendError } from '../../../../../packages/shared/src/response.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { requireAuth } from '../../middleware/auth.js';
import { workspaceScope } from '../../middleware/workspaceScope.js';
import { requireRole, requirePermission, PERMISSIONS } from '../../middleware/permissions.js';
import { validate } from '../../middleware/validate.js';
import { auditMeta, writeAudit } from '../../utils/audit.js';
import { canViewCosts } from '../../utils/costs.js';
import { publicOrder, publicOrderEvent } from '../../utils/serializers.js';
import * as ordersService from '../../services/ordersService.js';
import * as importService from '../../services/importService.js';
import {
  rejectClientPrices,
  createOrderSchema,
  updateOrderSchema,
  transitionOrderSchema,
  bulkOrdersSchema,
  orderNoteSchema,
  resolveDuplicateSchema,
  ordersQuerySchema,
  importQuerySchema,
} from '../../validation/orders.js';
import { paginationQuerySchema } from '../../validation/workspaces.js';

const router = Router();

// Why multer: Express has no built-in multipart/form-data parsing. Multer
// is the standard middleware for it — memory storage keeps the CSV in RAM
// (5 MB cap) so nothing is written to disk for a Phase 2 import.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ok =
      file.originalname.toLowerCase().endsWith('.csv') ||
      file.mimetype === 'text/csv' ||
      file.mimetype === 'application/vnd.ms-excel';
    cb(ok ? null : new Error('Only .csv files are accepted'), ok);
  },
});

// Multer errors (too large, wrong type) become 400 VALIDATION_ERROR, never 500.
function uploadCsv(req, res, next) {
  upload.single('file')(req, res, (err) => {
    if (err) return sendError(res, 400, err.message || 'Invalid file upload', 'VALIDATION_ERROR');
    next();
  });
}

router.use(requireAuth, workspaceScope);

async function showCosts(req) {
  return canViewCosts(req.workspaceId, req.membership.role);
}

router.get(
  '/',
  requirePermission(PERMISSIONS.ORDER_READ),
  validate(ordersQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const result = await ordersService.listOrders(req.workspaceId, req.query, await showCosts(req));
    return sendSuccess(res, result.orders, 200, result.meta);
  }),
);

router.post(
  '/',
  requirePermission(PERMISSIONS.ORDER_MANAGE),
  rejectClientPrices,
  validate(createOrderSchema),
  asyncHandler(async (req, res) => {
    const { order, warnings } = await ordersService.createOrder(req.workspaceId, req.user, req.body, {
      auditMeta: auditMeta(req),
    });
    return sendSuccess(res, { order: publicOrder(order, await showCosts(req)), warnings }, 201);
  }),
);

// ---- Static sub-paths (before /:id) ----

router.get(
  '/export',
  requireRole('owner', 'admin', 'manager'),
  validate(ordersQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="orders-export.csv"');
    const cursor = ordersService.ordersCursor(req.workspaceId, req.query);
    res.write(`${ordersService.EXPORT_COLUMNS.join(',')}\n`);
    for await (const order of cursor) {
      res.write(`${ordersService.orderToCsvRow(order)}\n`);
    }
    await writeAudit({
      workspaceId: req.workspaceId,
      actor: req.user,
      action: 'order.exported',
      entityType: 'Order',
      // An export covers many orders, so there is no single order id: the
      // row is keyed to the workspace (entityId is required — an empty
      // string fails AuditLog validation and the row is lost).
      entityId: String(req.workspaceId),
      after: { filters: req.query },
      ...auditMeta(req),
    });
    res.end();
  }),
);

router.post(
  '/import',
  requireRole('owner', 'admin', 'manager'),
  uploadCsv,
  validate(importQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    if (!req.file) return sendError(res, 400, 'A CSV file is required (field: file)', 'VALIDATION_ERROR');
    const importJob = await importService.createImportJob(req.workspaceId, req.user, req.file, {
      storeId: req.query.storeId || req.body?.storeId || null,
      defaultSource: req.query.defaultSource || req.body?.defaultSource || 'csv',
    });
    // 202 per the API contract; Phase 2 processes synchronously in-process
    // (see importService.js), so the job is already finished on return.
    return sendSuccess(res, { importJob }, 202);
  }),
);

router.get(
  '/import/template',
  requireRole('owner', 'admin', 'manager'),
  asyncHandler(async (_req, res) => {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="orders-import-template.csv"');
    return res.send(importService.templateCsv());
  }),
);

router.get(
  '/duplicates',
  requireRole('owner', 'admin', 'manager'),
  validate(paginationQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const result = await ordersService.listDuplicates(req.workspaceId, req.query, await showCosts(req));
    return sendSuccess(res, result.orders, 200, result.meta);
  }),
);

router.post(
  '/bulk',
  requireRole('owner', 'admin', 'manager'),
  validate(bulkOrdersSchema),
  asyncHandler(async (req, res) => {
    const result = await ordersService.bulkOrders(req.workspaceId, req.user, req.membership.role, req.body);
    if (req.body.action === 'export') {
      const csv = await ordersService.exportOrdersCsv(req.workspaceId, req.body.orderIds);
      return sendSuccess(res, { ...result, csv });
    }
    return sendSuccess(res, result);
  }),
);

// ---- /:id routes ----

router.get(
  '/:id',
  requirePermission(PERMISSIONS.ORDER_READ),
  asyncHandler(async (req, res) => {
    const result = await ordersService.getOrder(req.workspaceId, req.params.id, await showCosts(req));
    return sendSuccess(res, result);
  }),
);

router.patch(
  '/:id',
  requirePermission(PERMISSIONS.ORDER_MANAGE),
  rejectClientPrices,
  validate(updateOrderSchema),
  asyncHandler(async (req, res) => {
    const order = await ordersService.updateOrder(req.workspaceId, req.user, req.params.id, req.body);
    return sendSuccess(res, { order: publicOrder(order, await showCosts(req)) });
  }),
);

router.post(
  '/:id/transition',
  requirePermission(PERMISSIONS.ORDER_MANAGE),
  validate(transitionOrderSchema),
  asyncHandler(async (req, res) => {
    const { order, event } = await ordersService.transitionOrder(
      req.workspaceId,
      req.user,
      req.membership.role,
      req.params.id,
      req.body.to,
      req.body.note || '',
    );
    return sendSuccess(res, {
      order: publicOrder(order, await showCosts(req)),
      event: publicOrderEvent(event),
    });
  }),
);

router.get(
  '/:id/events',
  requirePermission(PERMISSIONS.ORDER_READ),
  validate(paginationQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const result = await ordersService.listOrderEvents(req.workspaceId, req.params.id, req.query);
    return sendSuccess(res, result.events, 200, result.meta);
  }),
);

router.post(
  '/:id/notes',
  requirePermission(PERMISSIONS.ORDER_MANAGE),
  validate(orderNoteSchema),
  asyncHandler(async (req, res) => {
    const { note, order } = await ordersService.addOrderNote(
      req.workspaceId,
      req.user,
      req.params.id,
      req.body.text,
    );
    return sendSuccess(
      res,
      { note: publicOrderEvent(note), order: publicOrder(order, await showCosts(req)) },
      201,
    );
  }),
);

router.post(
  '/:id/duplicates/resolve',
  requireRole('owner', 'admin', 'manager'),
  validate(resolveDuplicateSchema),
  asyncHandler(async (req, res) => {
    const order = await ordersService.resolveDuplicate(
      req.workspaceId,
      req.user,
      req.membership.role,
      req.params.id,
      req.body.resolution,
      req.body.duplicateOfId,
    );
    return sendSuccess(res, { order: publicOrder(order, await showCosts(req)) });
  }),
);

export default router;
