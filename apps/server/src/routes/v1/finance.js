// Finance routes — API docs §10. Base /api/v1/finance.
// Roles (Phase 3 brief + SYSTEM_ARCHITECTURE §6.3 matrix):
//  - finance read (profit, ledger, reconciliation, settings GET): Manager+
//    and Viewer (FINANCE_READ). Operator has no profit access.
//  - expenses create: Manager+ (FINANCE_MANAGE); expense PATCH/DELETE:
//    Owner/Admin only (§10.1).
//  - carrier payouts create / dispute / import: Owner/Admin only — stricter
//    than the §6.3 matrix ("Record expenses, reconcile payouts: Manager+");
//    settling money is the highest-risk finance action, so the Phase 3
//    brief restricts it. See the Phase 3 delivery report.
//  - finance settings PATCH: Owner/Admin only (§6.3).
//  - returns recording: Manager+ (§6.3 "Cancel / return orders").
// Static sub-paths (/ledger/export, /profit/by-*, /reconciliation/exceptions,
// /carrier-payouts/import) are registered BEFORE /:id routes.
import { Router } from 'express';
import multer from 'multer';
import { parse } from 'csv-parse/sync';
import { sendSuccess, sendError } from '../../../../../packages/shared/src/response.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { requireAuth } from '../../middleware/auth.js';
import { workspaceScope } from '../../middleware/workspaceScope.js';
import { requireRole, requirePermission, PERMISSIONS } from '../../middleware/permissions.js';
import { validate } from '../../middleware/validate.js';
import { auditMeta, writeAudit } from '../../utils/audit.js';
import { publicExpense, publicLedgerEntry, publicPayout } from '../../utils/serializers.js';
import * as financeService from '../../services/financeService.js';
import { importSenditStatement } from '../../services/senditService.js';
import { computeProfitReport, profitByDimension } from '../../services/profitService.js';
import Order from '../../models/Order.js';
import {
  createExpenseSchema,
  updateExpenseSchema,
  expensesQuerySchema,
  ledgerQuerySchema,
  createPayoutSchema,
  updatePayoutSchema,
  payoutsQuerySchema,
  profitQuerySchema,
  reconciliationQuerySchema,
  financeSettingsSchema,
  recordReturnSchema,
  payoutImportQuerySchema,
} from '../../validation/finance.js';

const router = Router();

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

function uploadCsv(req, res, next) {
  upload.single('file')(req, res, (err) => {
    if (err) return sendError(res, 400, err.message || 'Invalid file upload', 'VALIDATION_ERROR');
    next();
  });
}

router.use(requireAuth, workspaceScope);

const readFinance = requirePermission(PERMISSIONS.FINANCE_READ);
const manageFinance = requirePermission(PERMISSIONS.FINANCE_MANAGE);
const ownerAdmin = requireRole('owner', 'admin');

// ---- Finance settings ----

router.get(
  '/settings',
  readFinance,
  asyncHandler(async (req, res) => {
    const settings = await financeService.getFinanceSettings(req.workspaceId);
    return sendSuccess(res, { settings });
  }),
);

router.patch(
  '/settings',
  ownerAdmin,
  validate(financeSettingsSchema),
  asyncHandler(async (req, res) => {
    const settings = await financeService.updateFinanceSettings(
      req.workspaceId,
      req.user,
      req.body,
      auditMeta(req),
    );
    return sendSuccess(res, { settings });
  }),
);

// ---- Expenses ----

router.get(
  '/expenses',
  readFinance,
  validate(expensesQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const { items, meta } = await financeService.listExpenses(req.workspaceId, req.query);
    return sendSuccess(res, { expenses: items.map(publicExpense) }, 200, meta);
  }),
);

router.post(
  '/expenses',
  manageFinance,
  validate(createExpenseSchema),
  asyncHandler(async (req, res) => {
    const expense = await financeService.createExpense(req.workspaceId, req.user, req.body, auditMeta(req));
    return sendSuccess(res, { expense: publicExpense(expense) }, 201);
  }),
);

router.get(
  '/expenses/:id',
  readFinance,
  asyncHandler(async (req, res) => {
    const expense = await financeService.getExpense(req.workspaceId, req.params.id);
    return sendSuccess(res, { expense: publicExpense(expense) });
  }),
);

router.patch(
  '/expenses/:id',
  ownerAdmin,
  validate(updateExpenseSchema),
  asyncHandler(async (req, res) => {
    const expense = await financeService.updateExpense(
      req.workspaceId,
      req.user,
      req.params.id,
      req.body,
      auditMeta(req),
    );
    return sendSuccess(res, { expense: publicExpense(expense) });
  }),
);

router.delete(
  '/expenses/:id',
  ownerAdmin,
  asyncHandler(async (req, res) => {
    await financeService.voidExpense(req.workspaceId, req.user, req.params.id, auditMeta(req));
    return sendSuccess(res, { deleted: true });
  }),
);

// ---- Ledger (append-only: no PATCH/DELETE routes exist by design) ----

router.get(
  '/ledger/export',
  readFinance,
  validate(ledgerQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const { items } = await financeService.listLedger(req.workspaceId, {
      ...req.query,
      page: '1',
      limit: '100',
    });
    const header =
      'id,workspaceId,orderId,expenseId,payoutId,type,amountMinor,direction,status,currency,date,source,reference,note,createdAt';
    const rows = items.map((e) => {
      const p = publicLedgerEntry(e);
      const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      return [
        p.id,
        p.workspaceId,
        p.orderId ?? '',
        p.expenseId ?? '',
        p.payoutId ?? '',
        p.type,
        p.amountMinor,
        p.direction,
        p.status,
        p.currency,
        p.date ? new Date(p.date).toISOString() : '',
        p.source ?? '',
        p.reference ?? '',
        esc(p.note),
        p.createdAt ? new Date(p.createdAt).toISOString() : '',
      ].join(',');
    });
    await writeAudit({
      workspaceId: req.workspaceId,
      actor: req.user,
      action: 'finance.ledger_exported',
      entityType: 'LedgerEntry',
      entityId: String(req.workspaceId),
      after: { filters: req.query },
      ...auditMeta(req),
    });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="ledger-export.csv"');
    return res.send(`${header}\n${rows.join('\n')}\n`);
  }),
);

router.get(
  '/ledger',
  readFinance,
  validate(ledgerQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const { items, meta } = await financeService.listLedger(req.workspaceId, req.query);
    return sendSuccess(res, { entries: items.map(publicLedgerEntry) }, 200, meta);
  }),
);

// ---- Profit report ----

router.get(
  '/profit/by-product',
  readFinance,
  validate(profitQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const rows = await profitByDimension(req.workspaceId, req.query, 'product');
    return sendSuccess(res, { rows }, 200, { adAllocationMode: req.query.adAllocationMode ?? null });
  }),
);

router.get(
  '/profit/by-city',
  readFinance,
  validate(profitQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const rows = await profitByDimension(req.workspaceId, req.query, 'city');
    return sendSuccess(res, { rows });
  }),
);

router.get(
  '/profit/by-carrier',
  readFinance,
  validate(profitQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const rows = await profitByDimension(req.workspaceId, req.query, 'carrier');
    return sendSuccess(res, { rows });
  }),
);

router.get(
  '/profit',
  readFinance,
  validate(profitQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const report = await computeProfitReport(req.workspaceId, req.query);
    return sendSuccess(res, report, 200, {
      adAllocationMode: report.advertising.allocationMode,
      computedAt: new Date().toISOString(),
    });
  }),
);

// ---- Reconciliation ----

router.get(
  '/reconciliation/exceptions',
  readFinance,
  validate(reconciliationQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const { items, meta } = await financeService.getReconciliationExceptions(req.workspaceId, req.query);
    return sendSuccess(res, { exceptions: items }, 200, meta);
  }),
);

router.get(
  '/reconciliation',
  readFinance,
  validate(reconciliationQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const summary = await financeService.getReconciliationSummary(req.workspaceId, req.query);
    return sendSuccess(res, summary, 200, { basis: 'settled_vs_expected' });
  }),
);

// ---- Carrier payouts ----

router.get(
  '/carrier-payouts',
  readFinance,
  validate(payoutsQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const { items, meta } = await financeService.listPayouts(req.workspaceId, req.query);
    return sendSuccess(res, { payouts: items.map(publicPayout) }, 200, meta);
  }),
);

router.post(
  '/carrier-payouts/import',
  ownerAdmin,
  uploadCsv,
  validate(payoutImportQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    if (!req.file) return sendError(res, 400, 'A CSV file is required', 'VALIDATION_ERROR');
    const text = req.file.buffer.toString('utf-8');
    let records;
    try {
      records = parse(text, { columns: true, skip_empty_lines: true, trim: true });
    } catch (err) {
      return sendError(res, 400, `Invalid CSV: ${err.message}`, 'VALIDATION_ERROR');
    }
    const carrierName = req.query.carrierName || req.body?.carrierName || 'Unknown carrier';
    const payoutDate = req.query.payoutDate || req.body?.payoutDate || new Date().toISOString().slice(0, 10);
    const byReference = new Map();
    const exceptions = [];
    for (const [i, row] of records.entries()) {
      const payoutReference = row.payoutReference || row.payout_reference || row.reference;
      const orderNumber = row.orderNumber || row.order_number || row.order;
      const amountMinor = Number.parseInt(row.amountMinor || row.amount_minor || row.amount, 10);
      if (!payoutReference || !orderNumber || !Number.isInteger(amountMinor) || amountMinor <= 0) {
        exceptions.push({
          type: 'unmatched_payout_line',
          row: i + 2,
          orderNumber: orderNumber || null,
          expected: null,
          settled: null,
          reason: 'Missing payoutReference, orderNumber or a positive integer amountMinor',
        });
        continue;
      }
      if (!byReference.has(payoutReference)) byReference.set(payoutReference, []);
      byReference.get(payoutReference).push({ orderNumber, amountMinor });
    }
    const created = [];
    for (const [payoutReference, lines] of byReference.entries()) {
      const allocations = [];
      for (const line of lines) {
        const order = await Order.findOne({
          workspaceId: req.workspaceId,
          orderNumber: line.orderNumber,
          deletedAt: null,
        })
          .select('_id orderNumber status paymentStatus deliveredCodMinor settledMinor')
          .lean();
        if (!order || order.status !== 'delivered') {
          exceptions.push({
            type: 'unmatched_payout_line',
            orderNumber: line.orderNumber,
            expected: order?.deliveredCodMinor ?? null,
            settled: null,
            reason: order ? `Order is '${order.status}', not delivered` : 'No such order in this workspace',
          });
          continue;
        }
        const outstanding = (order.deliveredCodMinor ?? 0) - (order.settledMinor ?? 0);
        if (line.amountMinor > outstanding) {
          exceptions.push({
            type: 'over_paid',
            orderId: String(order._id),
            orderNumber: line.orderNumber,
            expected: outstanding,
            settled: line.amountMinor,
            reason: `Line amount exceeds outstanding ${outstanding}`,
          });
          continue;
        }
        allocations.push({ orderId: String(order._id), amountMinor: line.amountMinor });
      }
      if (allocations.length === 0) continue;
      const total = allocations.reduce((s, a) => s + a.amountMinor, 0);
      try {
        const payout = await financeService.createPayout(
          req.workspaceId,
          req.user,
          { carrierName, payoutReference, payoutDate, amountMinor: total, allocations },
          auditMeta(req),
        );
        created.push(publicPayout(payout));
      } catch (err) {
        exceptions.push({
          type: 'unmatched_payout_line',
          orderNumber: null,
          expected: null,
          settled: null,
          reason: `Payout ${payoutReference}: ${err.message}`,
        });
      }
    }
    return sendSuccess(
      res,
      { payouts: created, exceptions, matched: created.length, unmatched: exceptions.length },
      202,
    );
  }),
);

router.post(
  '/carrier-payouts',
  ownerAdmin,
  validate(createPayoutSchema),
  asyncHandler(async (req, res) => {
    const payout = await financeService.createPayout(req.workspaceId, req.user, req.body, auditMeta(req));
    return sendSuccess(res, { payout: publicPayout(payout) }, 201);
  }),
);

// Sendit remittance-statement import. Sendit has NO settlement API —
// this CSV is the settlement source. Lines match by delivery code
// (Sendit code) or order reference and settle exactly like the manual
// CarrierPayout flow: partial / full / double-settle lines are
// rejected and reported as exceptions, never settled silently.
// Columns: deliveryCode|code|trackingNumber, orderReference|orderNumber,
// amountMinor|amount_mad, payoutReference, payoutDate (query/body).
router.post(
  '/carrier-payouts/import/sendit',
  ownerAdmin,
  uploadCsv,
  validate(payoutImportQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    if (!req.file) return sendError(res, 400, 'A CSV file is required', 'VALIDATION_ERROR');
    const text = req.file.buffer.toString('utf-8');
    const payoutDate = req.query.payoutDate || req.body?.payoutDate || null;
    const result = await importSenditStatement(req.workspaceId, req.user, { csvText: text, payoutDate });
    return sendSuccess(res, result, 202);
  }),
);

router.get(
  '/carrier-payouts/:id',
  readFinance,
  asyncHandler(async (req, res) => {
    const payout = await financeService.getPayout(req.workspaceId, req.params.id);
    return sendSuccess(res, { payout: publicPayout(payout), allocations: publicPayout(payout).allocations });
  }),
);

router.patch(
  '/carrier-payouts/:id',
  ownerAdmin,
  validate(updatePayoutSchema),
  asyncHandler(async (req, res) => {
    const payout = await financeService.updatePayout(
      req.workspaceId,
      req.user,
      req.params.id,
      req.body,
      auditMeta(req),
    );
    return sendSuccess(res, { payout: publicPayout(payout) });
  }),
);

// ---- Returns (finance recording) ----
// SUPERSEDED by the Phase 5 Returns module (/api/v1/returns — full
// workflow: request → approve → receive/restock → exchange/refund, with
// Return records). This endpoint is KEPT WORKING for backwards
// compatibility: it records only the finance effect of a return, via the
// same financeService.recordReturn the Returns module reuses, so the two
// paths can never double-count each other (shared ledger idempotency
// keys). New integrations should use /api/v1/returns.
router.post(
  '/returns/:orderId',
  manageFinance,
  validate(recordReturnSchema),
  asyncHandler(async (req, res) => {
    const order = await financeService.recordReturn(
      req.workspaceId,
      req.user,
      req.params.orderId,
      req.body,
      auditMeta(req),
    );
    return sendSuccess(
      res,
      {
        order: {
          id: String(order._id),
          orderNumber: order.orderNumber,
          status: order.status,
          paymentStatus: order.paymentStatus,
          deliveredCodMinor: order.deliveredCodMinor,
          settledMinor: order.settledMinor,
          returnShippingCostMinor: order.returnShippingCostMinor,
        },
      },
      200,
    );
  }),
);

export default router;
