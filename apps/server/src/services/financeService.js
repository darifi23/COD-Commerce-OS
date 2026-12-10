// Finance service — DATABASE_SCHEMA.md §18/§18.1/§19, API docs §10.
// Expenses, ledger (append-only), carrier payouts + COD reconciliation,
// finance settings, and return recording for finance purposes.
//
// Settlement rule (normative): a delivered order's paymentStatus moves
// collected → settled ONLY via an explicit matched CarrierPayout. Delivery
// alone never settles. A disputed payout reverses the settlement with
// reversal ledger entries; the original payout record is never edited.
import mongoose from 'mongoose';
import { ApiError } from '../../../../packages/shared/src/errors.js';
import { parsePagination, buildMeta } from '../../../../packages/shared/src/pagination.js';
import Expense from '../models/Expense.js';
import CarrierPayout from '../models/CarrierPayout.js';
import LedgerEntry from '../models/LedgerEntry.js';
import Order from '../models/Order.js';
import Shipment from '../models/Shipment.js';
import Workspace from '../models/Workspace.js';
import { writeLedgerEntry } from '../utils/ledger.js';
import { writeAudit } from '../utils/audit.js';
import { computeOrderProfit, loadFinanceSettings } from './profitService.js';

export { computeOrderProfit, loadFinanceSettings };

const OVERDUE_DAYS = 7;

// Bare YYYY-MM-DD end dates are INCLUSIVE (end of day), matching
// shipmentsService and the reconciliation summary below — a range ending
// today must include today's rows. `new Date('2026-12-10')` is midnight,
// so a plain $lte on it excluded the whole end day (Phase 6 E2E finding:
// the Reconciliation unsettled list hid today's delivered orders).
function endOfDayInclusive(value) {
  const end = new Date(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) end.setUTCHours(23, 59, 59, 999);
  return end;
}

function ledgerTypeForExpense(type) {
  if (type === 'advertising') return 'advertising_cost';
  if (type === 'fees') return 'fee';
  return 'other_expense';
}

function expenseToLedger({ workspaceId, expense, actorId, idempotencyKey = null }) {
  return writeLedgerEntry({
    workspaceId,
    expenseId: expense._id,
    orderId: expense.orderId || null,
    type: ledgerTypeForExpense(expense.type),
    amountMinor: -expense.amountMinor,
    currency: expense.currency,
    date: expense.date,
    idempotencyKey: idempotencyKey || `expense:${expense._id}:created`,
    source: 'expense',
    reference: String(expense._id),
    note: expense.description || expense.type,
    createdBy: actorId || null,
  });
}

async function reverseExpenseLedger({ workspaceId, expense, actorId, note }) {
  const original = await LedgerEntry.findOne({
    workspaceId,
    expenseId: expense._id,
    idempotencyKey: `expense:${expense._id}:created`,
  }).lean();
  if (!original) return null;
  return writeLedgerEntry({
    workspaceId,
    expenseId: expense._id,
    type: original.type,
    amountMinor: -original.amountMinor,
    currency: expense.currency,
    date: new Date(),
    status: 'posted',
    reversesEntryId: original._id,
    idempotencyKey: `expense:${expense._id}:reversed:${Date.now()}`,
    source: 'expense_reversal',
    reference: String(expense._id),
    note,
    createdBy: actorId || null,
  });
}

// ---- Finance settings ----

export function publicFinanceSettings(ws) {
  const s = ws?.settings ?? {};
  const f = s.finance ?? {};
  return {
    adsAllocation: s.adsAllocation ?? 'per_delivered_order',
    packagingMinor: f.packagingMinor ?? 500,
    outboundShippingMinor: f.outboundShippingMinor ?? 2500,
    returnShippingMinor: f.returnShippingMinor ?? 2500,
    feeFlatMinor: f.feeFlatMinor ?? 0,
    feePercentageBps: f.feePercentageBps ?? 0,
  };
}

export async function getFinanceSettings(workspaceId) {
  const ws = await Workspace.findById(workspaceId).select('settings').lean();
  if (!ws) throw ApiError.notFound('Workspace not found', 'NOT_FOUND');
  return publicFinanceSettings(ws);
}

export async function updateFinanceSettings(workspaceId, actor, patch, meta = {}) {
  const ws = await Workspace.findById(workspaceId);
  if (!ws) throw ApiError.notFound('Workspace not found', 'NOT_FOUND');
  const before = publicFinanceSettings(ws);
  if (patch.adsAllocation !== undefined) ws.settings.adsAllocation = patch.adsAllocation;
  const f = ws.settings.finance ?? {};
  for (const key of [
    'packagingMinor',
    'outboundShippingMinor',
    'returnShippingMinor',
    'feeFlatMinor',
    'feePercentageBps',
  ]) {
    if (patch[key] !== undefined) f[key] = patch[key];
  }
  ws.settings.finance = f;
  await ws.save();
  const after = publicFinanceSettings(ws);
  await writeAudit({
    workspaceId,
    actor,
    action: 'finance.settings_changed',
    entityType: 'Workspace',
    entityId: String(workspaceId),
    before,
    after,
    ...meta,
  });
  return after;
}

// ---- Expenses ----

export async function listExpenses(workspaceId, query = {}) {
  const { page, limit, skip } = parsePagination(query);
  const filter = { workspaceId };
  if (query.type) filter.type = query.type;
  if (query.category) filter.type = query.category;
  if (query.status) filter.status = query.status;
  else filter.status = 'active';
  if (query.startDate || query.endDate) {
    filter.date = {};
    if (query.startDate) filter.date.$gte = new Date(query.startDate);
    if (query.endDate) filter.date.$lte = endOfDayInclusive(query.endDate);
  }
  const [items, total] = await Promise.all([
    Expense.find(filter).sort({ date: -1, createdAt: -1 }).skip(skip).limit(limit).lean(),
    Expense.countDocuments(filter),
  ]);
  return { items, meta: buildMeta({ page, limit, total }) };
}

export async function createExpense(workspaceId, actor, data, meta = {}) {
  const type = data.type || data.category;
  const amountMinor = data.amountMinor ?? data.amount;
  if (data.currency && data.currency !== 'MAD') {
    throw ApiError.unprocessable(
      'Only MAD is supported — a non-MAD amount without a conversion rate is rejected',
      'UNPROCESSABLE',
      [{ field: 'currency', message: 'Only MAD is supported in this phase' }],
    );
  }
  const expense = await Expense.create({
    workspaceId,
    type,
    category: data.category && data.category !== type ? data.category : data.category || '',
    amountMinor,
    currency: 'MAD',
    date: new Date(data.date),
    description: data.description || data.note || '',
    orderId: data.orderId || null,
    adPlatform: data.adPlatform || null,
    adCampaignRef: data.adCampaignRef || data.campaignRef || null,
    allocation: data.allocation || null,
    allocatedOrderIds: data.allocatedOrderIds || [],
    receiptKey: data.receiptFileId || data.receiptKey || null,
    createdBy: actor?.id || null,
    idempotencyKey: data.idempotencyKey || null,
  });
  await expenseToLedger({ workspaceId, expense, actorId: actor?.id });
  await writeAudit({
    workspaceId,
    actor,
    action: 'finance.expense_created',
    entityType: 'Expense',
    entityId: String(expense._id),
    after: { type, amountMinor, date: expense.date },
    ...meta,
  });
  return expense;
}

export async function getExpense(workspaceId, expenseId) {
  const expense = await Expense.findOne({ _id: expenseId, workspaceId }).lean();
  if (!expense) throw ApiError.notFound('Expense not found', 'NOT_FOUND');
  return expense;
}

export async function updateExpense(workspaceId, actor, expenseId, patch, meta = {}) {
  const expense = await Expense.findOne({ _id: expenseId, workspaceId });
  if (!expense) throw ApiError.notFound('Expense not found', 'NOT_FOUND');
  if (expense.status === 'voided') {
    throw ApiError.unprocessable('A voided expense cannot be edited', 'UNPROCESSABLE', [
      { field: 'status', message: 'Expense is voided' },
    ]);
  }
  const before = { type: expense.type, amountMinor: expense.amountMinor, date: expense.date };
  const newAmount = patch.amountMinor ?? patch.amount;
  const amountChanged = newAmount !== undefined && newAmount !== expense.amountMinor;
  const typeChanged = patch.type !== undefined && patch.type !== expense.type;
  if (amountChanged || typeChanged) {
    // Original preserved via a reversal ledger entry, not overwritten (§10.1).
    await reverseExpenseLedger({
      workspaceId,
      expense,
      actorId: actor?.id,
      note: 'Expense edited — reversal of original',
    });
  }
  if (patch.type !== undefined) expense.type = patch.type;
  if (patch.category !== undefined) expense.category = patch.category;
  if (newAmount !== undefined) expense.amountMinor = newAmount;
  if (patch.date !== undefined) expense.date = new Date(patch.date);
  if (patch.description !== undefined) expense.description = patch.description;
  if (patch.note !== undefined) expense.description = patch.note;
  await expense.save();
  if (amountChanged || typeChanged) {
    // New entry after the edit — a fresh idempotency key, otherwise the
    // creation key would dedupe it away (the bug this guards).
    await expenseToLedger({
      workspaceId,
      expense,
      actorId: actor?.id,
      idempotencyKey: `expense:${expense._id}:edited:${Date.now()}`,
    });
  }
  await writeAudit({
    workspaceId,
    actor,
    action: 'finance.expense_updated',
    entityType: 'Expense',
    entityId: String(expense._id),
    before,
    after: { type: expense.type, amountMinor: expense.amountMinor, date: expense.date },
    ...meta,
  });
  return expense;
}

export async function voidExpense(workspaceId, actor, expenseId, meta = {}) {
  const expense = await Expense.findOne({ _id: expenseId, workspaceId });
  if (!expense) throw ApiError.notFound('Expense not found', 'NOT_FOUND');
  if (expense.status === 'voided') {
    throw ApiError.unprocessable('Expense is already voided', 'UNPROCESSABLE', [
      { field: 'status', message: 'Expense is already voided' },
    ]);
  }
  expense.status = 'voided';
  await expense.save();
  await reverseExpenseLedger({ workspaceId, expense, actorId: actor?.id, note: 'Expense voided — reversal' });
  await writeAudit({
    workspaceId,
    actor,
    action: 'finance.expense_voided',
    entityType: 'Expense',
    entityId: String(expense._id),
    before: { status: 'active' },
    after: { status: 'voided' },
    ...meta,
  });
  return expense;
}

// ---- Ledger (read-only) ----

export async function listLedger(workspaceId, query = {}) {
  const { page, limit, skip } = parsePagination(query);
  const filter = { workspaceId };
  if (query.type) filter.type = query.type;
  if (query.orderId) filter.orderId = query.orderId;
  if (query.startDate || query.endDate) {
    filter.date = {};
    if (query.startDate) filter.date.$gte = new Date(query.startDate);
    if (query.endDate) filter.date.$lte = endOfDayInclusive(query.endDate);
  }
  const [items, total] = await Promise.all([
    LedgerEntry.find(filter).sort({ date: -1, createdAt: -1 }).skip(skip).limit(limit).lean(),
    LedgerEntry.countDocuments(filter),
  ]);
  return { items, meta: buildMeta({ page, limit, total }) };
}

// ---- Carrier payouts + reconciliation ----

export async function listPayouts(workspaceId, query = {}) {
  const { page, limit, skip } = parsePagination(query);
  const filter = { workspaceId };
  if (query.carrierName) filter.carrierName = query.carrierName;
  if (query.carrierId) filter.carrierId = query.carrierId;
  if (query.status) filter.status = query.status;
  if (query.startDate || query.endDate) {
    filter.payoutDate = {};
    if (query.startDate) filter.payoutDate.$gte = new Date(query.startDate);
    if (query.endDate) filter.payoutDate.$lte = endOfDayInclusive(query.endDate);
  }
  const [items, total] = await Promise.all([
    CarrierPayout.find(filter).sort({ payoutDate: -1, createdAt: -1 }).skip(skip).limit(limit).lean(),
    CarrierPayout.countDocuments(filter),
  ]);
  return { items, meta: buildMeta({ page, limit, total }) };
}

export async function getPayout(workspaceId, payoutId) {
  const payout = await CarrierPayout.findOne({ _id: payoutId, workspaceId }).lean();
  if (!payout) throw ApiError.notFound('Carrier payout not found', 'NOT_FOUND');
  return payout;
}

async function settleAllocations({ workspaceId, actor, payout, allocations }) {
  // allocations: [{ order, amountMinor }] — already validated.
  for (const { order, amountMinor } of allocations) {
    const beforeSettled = order.settledMinor ?? 0;
    order.settledMinor = beforeSettled + amountMinor;
    if (order.settledMinor >= (order.deliveredCodMinor ?? 0) && (order.deliveredCodMinor ?? 0) > 0) {
      order.paymentStatus = 'settled';
    }
    await order.save();
    await writeLedgerEntry({
      workspaceId,
      orderId: order._id,
      payoutId: payout._id,
      type: 'settled_cod',
      amountMinor,
      currency: payout.currency,
      date: payout.payoutDate,
      idempotencyKey: `payout:${payout._id}:order:${order._id}`,
      source: 'carrier_payout',
      reference: payout.payoutReference,
      note: `Settled ${amountMinor} for ${order.orderNumber}`,
      createdBy: actor?.id || null,
    });
  }
}

export async function createPayout(workspaceId, actor, data, meta = {}) {
  const amountMinor = data.amountMinor ?? data.totalAmount;
  if (!Number.isInteger(amountMinor) || amountMinor <= 0) {
    throw ApiError.unprocessable(
      'Payout amount must be a positive integer number of centimes',
      'UNPROCESSABLE',
      [{ field: 'amountMinor', message: 'Payout amount must be a positive integer' }],
    );
  }
  if (data.currency && data.currency !== 'MAD') {
    throw ApiError.unprocessable(
      'Only MAD is supported — a non-MAD amount without a conversion rate is rejected',
      'UNPROCESSABLE',
      [{ field: 'currency', message: 'Only MAD is supported in this phase' }],
    );
  }
  const allocations = data.allocations || [];
  if (!Array.isArray(allocations) || allocations.length === 0) {
    throw ApiError.unprocessable('At least one allocation is required', 'UNPROCESSABLE', [
      { field: 'allocations', message: 'At least one allocation is required' },
    ]);
  }
  const allocationSum = allocations.reduce((s, a) => s + (a.amountMinor ?? a.amount ?? 0), 0);
  if (allocationSum !== amountMinor) {
    throw ApiError.unprocessable(
      `Sum of allocations (${allocationSum}) must equal the payout amount (${amountMinor})`,
      'UNPROCESSABLE',
      [{ field: 'allocations', message: 'Allocations must sum to the payout amount' }],
    );
  }
  const existing = await CarrierPayout.findOne({ workspaceId, payoutReference: data.payoutReference }).lean();
  if (existing) {
    throw ApiError.conflict(`A payout with reference '${data.payoutReference}' already exists`, 'CONFLICT', [
      { field: 'payoutReference', message: 'Payout reference must be unique per workspace' },
    ]);
  }
  // Validate every allocation BEFORE writing anything: delivered, unsettled
  // (or partially settled) orders only; never settle more than delivered.
  const resolved = [];
  const seenOrderIds = new Set();
  for (const alloc of allocations) {
    const amount = alloc.amountMinor ?? alloc.amount;
    if (!Number.isInteger(amount) || amount <= 0) {
      throw ApiError.unprocessable('Each allocation amount must be a positive integer', 'UNPROCESSABLE', [
        { field: 'allocations', message: 'Each allocation amount must be a positive integer' },
      ]);
    }
    const orderId = String(alloc.orderId);
    if (seenOrderIds.has(orderId)) {
      throw ApiError.unprocessable(`Order ${orderId} appears twice in the allocations`, 'UNPROCESSABLE', [
        { field: 'allocations', message: 'Duplicate order in allocations' },
      ]);
    }
    seenOrderIds.add(orderId);
    const order = await Order.findOne({ _id: alloc.orderId, workspaceId, deletedAt: null });
    if (!order) throw ApiError.notFound(`Order ${orderId} not found`, 'NOT_FOUND');
    // Test parcels never enter finance: an order shipped as a Sendit
    // test parcel ("TEST — NE PAS RAMASSER", 1 MAD) can never be settled.
    const testShipment = await Shipment.findOne({
      workspaceId,
      orderId: order._id,
      isTest: true,
      deletedAt: null,
    })
      .select('_id')
      .lean();
    if (testShipment) {
      throw ApiError.unprocessable(
        `Order ${order.orderNumber} was shipped as a test parcel — test parcels never enter finance`,
        'UNPROCESSABLE',
        [{ field: 'allocations', message: 'Test parcels are never settled' }],
      );
    }
    if (order.status !== 'delivered') {
      throw ApiError.unprocessable(
        `Order ${order.orderNumber} is '${order.status}', not delivered — only delivered orders can be settled`,
        'UNPROCESSABLE',
        [{ field: 'allocations', message: 'Only delivered orders can be settled' }],
      );
    }
    if (!['collected', 'settled'].includes(order.paymentStatus)) {
      throw ApiError.unprocessable(
        `Order ${order.orderNumber} payment status is '${order.paymentStatus}' — only collected orders can be settled`,
        'UNPROCESSABLE',
        [{ field: 'allocations', message: 'Only collected orders can be settled' }],
      );
    }
    const outstanding = (order.deliveredCodMinor ?? 0) - (order.settledMinor ?? 0);
    if (amount > outstanding) {
      throw ApiError.unprocessable(
        `Order ${order.orderNumber}: allocation ${amount} exceeds outstanding ${outstanding}`,
        'UNPROCESSABLE',
        [{ field: 'allocations', message: 'Allocation exceeds the order outstanding balance' }],
      );
    }
    resolved.push({ order, amountMinor: amount });
  }
  const expectedAmountMinor = resolved.reduce((s, r) => s + (r.order.deliveredCodMinor ?? 0), 0);
  const feesMinor = data.feesMinor ?? 0;
  const payout = await CarrierPayout.create({
    workspaceId,
    carrierName: data.carrierName,
    carrierId: data.carrierId || null,
    payoutReference: data.payoutReference,
    payoutDate: new Date(data.payoutDate),
    periodStart: data.periodStart ? new Date(data.periodStart) : null,
    periodEnd: data.periodEnd ? new Date(data.periodEnd) : null,
    status: 'received',
    amountMinor,
    expectedAmountMinor,
    receivedAmountMinor: amountMinor,
    feesMinor,
    currency: 'MAD',
    lines: resolved.map(({ order, amountMinor: receivedMinor }) => ({
      orderId: order._id,
      orderNumber: order.orderNumber,
      expectedMinor: order.deliveredCodMinor ?? 0,
      receivedMinor,
      status: 'matched',
    })),
    outstandingMinor: Math.max(0, expectedAmountMinor - amountMinor - feesMinor),
    note: data.note || '',
    reconciledBy: actor?.id ? new mongoose.Types.ObjectId(actor.id) : null,
    reconciledAt: new Date(),
    createdBy: actor?.id || null,
  });
  await settleAllocations({ workspaceId, actor, payout, allocations: resolved });
  await writeAudit({
    workspaceId,
    actor,
    action: 'finance.payout_reconciled',
    entityType: 'CarrierPayout',
    entityId: String(payout._id),
    after: { payoutReference: payout.payoutReference, amountMinor, carrierName: payout.carrierName },
    ...meta,
  });
  return payout;
}

export async function updatePayout(workspaceId, actor, payoutId, patch, meta = {}) {
  const payout = await CarrierPayout.findOne({ _id: payoutId, workspaceId });
  if (!payout) throw ApiError.notFound('Carrier payout not found', 'NOT_FOUND');
  if (patch.status === 'disputed' && payout.status !== 'disputed') {
    // Dispute reverses the settlement: orders go back to collected with
    // reversal ledger entries; the payout record itself is never edited.
    for (const line of payout.lines) {
      if (line.status !== 'matched') continue;
      const order = await Order.findOne({ _id: line.orderId, workspaceId });
      if (!order) continue;
      const settledEntry = await LedgerEntry.findOne({
        workspaceId,
        payoutId: payout._id,
        orderId: order._id,
        type: 'settled_cod',
        idempotencyKey: `payout:${payout._id}:order:${order._id}`,
      }).lean();
      order.settledMinor = Math.max(0, (order.settledMinor ?? 0) - line.receivedMinor);
      if (order.paymentStatus === 'settled') order.paymentStatus = 'collected';
      await order.save();
      await writeLedgerEntry({
        workspaceId,
        orderId: order._id,
        payoutId: payout._id,
        type: 'settled_cod',
        amountMinor: -line.receivedMinor,
        currency: payout.currency,
        date: new Date(),
        status: 'posted',
        reversesEntryId: settledEntry?._id || null,
        idempotencyKey: `payout:${payout._id}:order:${order._id}:reversed`,
        source: 'carrier_payout_dispute',
        reference: payout.payoutReference,
        note: `Payout disputed — settlement of ${line.receivedMinor} reversed for ${order.orderNumber}`,
        createdBy: actor?.id || null,
      });
    }
    payout.status = 'disputed';
  } else if (patch.status === 'received' || patch.status === 'confirmed') {
    payout.status = 'received';
  } else if (patch.status !== undefined) {
    throw ApiError.unprocessable(`Invalid payout status: ${patch.status}`, 'UNPROCESSABLE', [
      { field: 'status', message: 'Status must be received or disputed' },
    ]);
  }
  if (patch.note !== undefined) payout.note = patch.note;
  await payout.save();
  await writeAudit({
    workspaceId,
    actor,
    action: 'finance.payout_updated',
    entityType: 'CarrierPayout',
    entityId: String(payout._id),
    after: { status: payout.status },
    ...meta,
  });
  return payout;
}

export async function getReconciliationSummary(workspaceId, query = {}) {
  const filter = { workspaceId, deletedAt: null };
  if (query.carrierId) filter.carrierId = query.carrierId;
  if (query.carrierName) filter.carrierName = query.carrierName;
  if (query.startDate || query.endDate) {
    filter.createdAt = {};
    if (query.startDate) filter.createdAt.$gte = new Date(query.startDate);
    if (query.endDate) {
      const end = new Date(query.endDate);
      if (/^\d{4}-\d{2}-\d{2}$/.test(query.endDate)) end.setUTCHours(23, 59, 59, 999);
      filter.createdAt.$lte = end;
    }
  }
  const orders = await Order.find(filter)
    .select(
      'status paymentStatus codAmountMinor expectedCodMinor deliveredCodMinor settledMinor carrierId deliveredAt orderNumber',
    )
    .lean();
  const delivered = orders.filter((o) => o.status === 'delivered');
  const expectedCodMinor = orders
    .filter((o) => o.status !== 'cancelled')
    .reduce((s, o) => s + (o.expectedCodMinor ?? o.codAmountMinor ?? 0), 0);
  const deliveredCodMinor = delivered.reduce((s, o) => s + (o.deliveredCodMinor ?? 0), 0);
  const settledMinor = delivered.reduce((s, o) => s + (o.settledMinor ?? 0), 0);
  const outstandingMinor = deliveredCodMinor - settledMinor;
  const overdueCutoff = new Date(Date.now() - OVERDUE_DAYS * 24 * 60 * 60 * 1000);
  const overdueMinor = delivered
    .filter(
      (o) =>
        (o.settledMinor ?? 0) < (o.deliveredCodMinor ?? 0) &&
        o.deliveredAt &&
        new Date(o.deliveredAt) < overdueCutoff,
    )
    .reduce((s, o) => s + ((o.deliveredCodMinor ?? 0) - (o.settledMinor ?? 0)), 0);
  const byCarrierMap = new Map();
  for (const o of delivered) {
    const key = o.carrierId ? String(o.carrierId) : 'unassigned';
    if (!byCarrierMap.has(key)) {
      byCarrierMap.set(key, {
        carrierId: o.carrierId ? String(o.carrierId) : null,
        carrierName: null,
        expectedCodMinor: 0,
        deliveredCodMinor: 0,
        settledMinor: 0,
        outstandingMinor: 0,
      });
    }
    const g = byCarrierMap.get(key);
    g.expectedCodMinor += o.expectedCodMinor ?? o.codAmountMinor ?? 0;
    g.deliveredCodMinor += o.deliveredCodMinor ?? 0;
    g.settledMinor += o.settledMinor ?? 0;
    g.outstandingMinor = g.deliveredCodMinor - g.settledMinor;
  }
  // Carrier names come from payouts (no Carrier model in Phase 3).
  const payouts = await CarrierPayout.find({ workspaceId }).select('carrierName carrierId').lean();
  const nameByCarrierId = new Map(
    payouts.filter((p) => p.carrierId).map((p) => [String(p.carrierId), p.carrierName]),
  );
  for (const g of byCarrierMap.values()) {
    if (g.carrierId && nameByCarrierId.has(g.carrierId)) g.carrierName = nameByCarrierId.get(g.carrierId);
  }
  const exceptions = buildExceptions(orders, overdueCutoff);
  return {
    period: {
      startDate: query.startDate ?? null,
      endDate: query.endDate ?? null,
      timezone: 'Africa/Casablanca',
    },
    currency: 'MAD',
    expectedCodMinor,
    deliveredCodMinor,
    settledMinor,
    outstandingMinor,
    overdueMinor,
    overdueThresholdDays: OVERDUE_DAYS,
    byCarrier: [...byCarrierMap.values()],
    exceptions,
  };
}

function buildExceptions(orders, overdueCutoff) {
  const exceptions = [];
  for (const o of orders) {
    if (o.status !== 'delivered') continue;
    const delivered = o.deliveredCodMinor ?? 0;
    const settled = o.settledMinor ?? 0;
    if (settled > delivered) {
      exceptions.push({
        type: 'over_paid',
        orderId: String(o._id),
        orderNumber: o.orderNumber,
        expected: delivered,
        settled,
        reason: `Settled ${settled - delivered} more than delivered COD`,
      });
    } else if (settled > 0 && settled < delivered) {
      exceptions.push({
        type: 'short_paid',
        orderId: String(o._id),
        orderNumber: o.orderNumber,
        expected: delivered,
        settled,
        reason: `Settled ${delivered - settled} less than delivered COD`,
      });
    } else if (settled === 0 && delivered > 0 && o.deliveredAt && new Date(o.deliveredAt) < overdueCutoff) {
      exceptions.push({
        type: 'overdue_unsettled',
        orderId: String(o._id),
        orderNumber: o.orderNumber,
        expected: delivered,
        settled,
        reason: `Delivered COD unsettled for more than ${OVERDUE_DAYS} days`,
      });
    }
  }
  return exceptions;
}

export async function getReconciliationExceptions(workspaceId, query = {}) {
  const summary = await getReconciliationSummary(workspaceId, query);
  const unmatched = await CarrierPayout.find({ workspaceId, 'lines.status': { $ne: 'matched' } })
    .select('payoutReference lines')
    .lean();
  const extra = [];
  for (const p of unmatched) {
    for (const line of p.lines) {
      if (line.status !== 'matched') {
        extra.push({
          type: 'unmatched_payout_line',
          orderId: String(line.orderId),
          orderNumber: line.orderNumber,
          expected: line.expectedMinor,
          settled: line.receivedMinor,
          reason: `Payout ${p.payoutReference} line status: ${line.status}`,
        });
      }
    }
  }
  const all = [...summary.exceptions, ...extra];
  const { page, limit } = parsePagination(query);
  const start = (page - 1) * limit;
  return { items: all.slice(start, start + limit), meta: buildMeta({ page, limit, total: all.length }) };
}

// ---- Returns (finance recording) ----
// The full Returns module (Return records, restock, exchanges) is Phase 5.
// This records the finance effect of a return today: status → returned,
// delivered COD zeroed for profit, return shipping costed exactly once.
// If the order was already settled, the settlement is reversed with an
// explicit ledger entry (TESTING_STRATEGY case 3); the original payout
// record is never edited.

export async function recordReturn(workspaceId, actor, orderId, data = {}, meta = {}) {
  const order = await Order.findOne({ _id: orderId, workspaceId, deletedAt: null });
  if (!order) throw ApiError.notFound('Order not found', 'NOT_FOUND');
  if (order.status === 'returned') {
    throw ApiError.unprocessable('Order is already returned', 'UNPROCESSABLE', [
      { field: 'status', message: 'Order is already returned' },
    ]);
  }
  if (!['delivered', 'shipped', 'in_transit', 'delivery_problem'].includes(order.status)) {
    throw ApiError.unprocessable(`Cannot return an order in status '${order.status}'`, 'UNPROCESSABLE', [
      { field: 'status', message: `Cannot return an order in status '${order.status}'` },
    ]);
  }
  const settings = await loadFinanceSettings(workspaceId);
  const fromStatus = order.status;
  const returnShippingCostMinor = data.returnShippingCostMinor ?? settings.returnShippingMinor;
  const wasSettled = (order.settledMinor ?? 0) > 0;
  const wasDelivered = order.status === 'delivered';
  const settledAmount = order.settledMinor ?? 0;
  const deliveredAmount = order.deliveredCodMinor ?? 0;

  if (wasDelivered && deliveredAmount > 0) {
    const deliveredEntry = await LedgerEntry.findOne({
      workspaceId,
      orderId: order._id,
      type: 'delivered_cod',
      idempotencyKey: `order:${order._id}:delivered`,
    }).lean();
    await writeLedgerEntry({
      workspaceId,
      orderId: order._id,
      type: 'delivered_cod',
      amountMinor: -deliveredAmount,
      currency: order.currency,
      date: new Date(),
      status: 'posted',
      reversesEntryId: deliveredEntry?._id || null,
      idempotencyKey: `order:${order._id}:returned:delivered-reversal`,
      source: 'return',
      note: `Return of ${order.orderNumber} — delivered COD reversed`,
      createdBy: actor?.id || null,
    });
  }
  if (wasSettled) {
    const settledEntries = await LedgerEntry.find({
      workspaceId,
      orderId: order._id,
      type: 'settled_cod',
      amountMinor: { $gt: 0 },
    }).lean();
    for (const entry of settledEntries) {
      await writeLedgerEntry({
        workspaceId,
        orderId: order._id,
        payoutId: entry.payoutId || null,
        type: 'settled_cod',
        amountMinor: -entry.amountMinor,
        currency: order.currency,
        date: new Date(),
        status: 'posted',
        reversesEntryId: entry._id,
        idempotencyKey: `order:${order._id}:returned:settled-reversal:${entry._id}`,
        source: 'return',
        note: `Return of ${order.orderNumber} after settlement — settlement reversed`,
        createdBy: actor?.id || null,
      });
    }
  }
  await writeLedgerEntry({
    workspaceId,
    orderId: order._id,
    type: 'return_shipping_cost',
    amountMinor: -returnShippingCostMinor,
    currency: order.currency,
    date: new Date(),
    idempotencyKey: `order:${order._id}:returned:return-shipping`,
    source: 'return',
    note: `Return shipping for ${order.orderNumber}`,
    createdBy: actor?.id || null,
  });
  order.status = 'returned';
  order.returnedAt = new Date();
  order.returnShippingCostMinor = returnShippingCostMinor;
  order.deliveredCodMinor = 0;
  order.settledMinor = 0;
  order.paymentStatus = wasSettled ? 'refunded' : 'cod_pending';
  order.shippingStatus = 'returned_to_sender';
  await order.save();
  await writeAudit({
    workspaceId,
    actor,
    action: 'finance.order_returned',
    entityType: 'Order',
    entityId: String(order._id),
    before: { status: fromStatus, settledMinor: settledAmount },
    after: { status: 'returned', returnShippingCostMinor, paymentStatus: order.paymentStatus },
    ...meta,
  });
  return order;
}

export default {
  computeOrderProfit,
  loadFinanceSettings,
  publicFinanceSettings,
  getFinanceSettings,
  updateFinanceSettings,
  listExpenses,
  createExpense,
  getExpense,
  updateExpense,
  voidExpense,
  listLedger,
  listPayouts,
  getPayout,
  createPayout,
  updatePayout,
  getReconciliationSummary,
  getReconciliationExceptions,
  recordReturn,
};
