// Returns management — Phase 5 §5.3. Supersedes the Phase 3 finance-only
// endpoint POST /api/v1/finance/returns/:orderId (kept working): that
// endpoint records only the finance effect, while this module tracks the
// whole workflow and REUSES the same finance path
// (financeService.recordReturn) so the finance effect is applied exactly
// once per order — recordReturn's ledger idempotency keys dedupe any
// re-application, and Return.financeApplied guards retries here.
//
// Flow: requested → approved → received/restocked → exchanged/refunded
// (or requested/approved → rejected). Order status → returned + OrderEvent
// happen when the finance effect is applied (refund/exchange), via
// recordReturn. A return can only be requested from a delivered order —
// or from an already-returned order that has no active Return (e.g. a
// second item from the same order) — never from new/confirmed/shipped
// orders. Restock restores variant stock via StockMovement reason
// return_restock, only when restock=true and the return was approved.
import mongoose from 'mongoose';
import { ApiError } from '../../../../packages/shared/src/errors.js';
import { parsePagination, buildMeta } from '../../../../packages/shared/src/pagination.js';
import Return from '../models/Return.js';
import Order from '../models/Order.js';
import OrderEvent from '../models/OrderEvent.js';
import { adjustStock } from './productsService.js';
import { recordReturn, loadFinanceSettings } from './financeService.js';
import { createOrder } from './ordersService.js';
import { recomputeMetrics } from './customersService.js';
import { triggerAutomation } from './automationService.js';
import logger from '../utils/logger.js';
import { writeAudit } from '../utils/audit.js';

const ACTIVE_STATUSES = ['requested', 'approved', 'received', 'restocked'];
const REQUESTABLE_ORDER_STATUSES = ['delivered', 'returned'];

function pushHistory(ret, status, actor, note = '') {
  ret.history.push({
    status,
    at: new Date(),
    by: actor?.id ? new mongoose.Types.ObjectId(actor.id) : null,
    note,
  });
}

async function writeReturnEvent(
  workspaceId,
  order,
  { type, fromStatus, toStatus, actor, note, metadata = {} },
) {
  return OrderEvent.create({
    workspaceId,
    orderId: order._id,
    type,
    fromStatus,
    toStatus,
    actorId: actor?.id ? new mongoose.Types.ObjectId(actor.id) : null,
    actorName: actor?.name || '',
    source: 'manual',
    note,
    metadata,
  });
}

async function auditReturn(workspaceId, actor, action, ret, extra = {}, meta = {}) {
  await writeAudit({
    workspaceId,
    actor,
    action,
    entityType: 'Return',
    entityId: String(ret._id),
    after: { orderId: String(ret.orderId), status: ret.status, reason: ret.reason, ...extra },
    ...meta,
  });
}

export async function listReturns(workspaceId, query = {}) {
  const { page, limit, skip } = parsePagination(query);
  const filter = { workspaceId };
  if (query.status) filter.status = query.status;
  if (query.orderId) filter.orderId = query.orderId;
  if (query.reason) filter.reason = query.reason;
  const [items, total] = await Promise.all([
    Return.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    Return.countDocuments(filter),
  ]);
  return { items, meta: buildMeta({ page, limit, total }) };
}

export async function getReturn(workspaceId, returnId) {
  const ret = await Return.findOne({ _id: returnId, workspaceId }).lean();
  if (!ret) throw ApiError.notFound('Return not found', 'NOT_FOUND');
  return ret;
}

export async function requestReturn(workspaceId, actor, data, meta = {}) {
  const order = await Order.findOne({ _id: data.orderId, workspaceId, deletedAt: null }).exec();
  if (!order) throw ApiError.notFound('Order not found', 'NOT_FOUND');
  if (!REQUESTABLE_ORDER_STATUSES.includes(order.status)) {
    throw ApiError.unprocessable(
      `Cannot request a return for an order in status '${order.status}' — only delivered orders can be returned`,
      'UNPROCESSABLE',
      [{ field: 'orderId', message: `Order status '${order.status}' cannot be returned` }],
    );
  }
  const active = await Return.findOne({
    workspaceId,
    orderId: order._id,
    status: { $in: ACTIVE_STATUSES },
  }).lean();
  if (active) {
    throw ApiError.conflict('This order already has an active return', 'CONFLICT', [
      { field: 'orderId', message: `Active return ${String(active._id)} already exists` },
    ]);
  }
  // Default items: every not-yet-returned line, in full.
  let items = data.items;
  if (!items || items.length === 0) {
    items = order.items
      .filter((l) => l.quantity - (l.returnedQuantity ?? 0) > 0)
      .map((l) => ({
        variantId: l.variantId,
        productId: l.productId,
        quantity: l.quantity - (l.returnedQuantity ?? 0),
      }));
  }
  if (items.length === 0) {
    throw ApiError.unprocessable('Order has no unreturned items left to return', 'UNPROCESSABLE', [
      { field: 'items', message: 'All items were already returned' },
    ]);
  }
  for (const item of items) {
    const line = order.items.find((l) => String(l.variantId) === String(item.variantId));
    if (!line) {
      throw ApiError.unprocessable(`Variant ${item.variantId} is not on this order`, 'UNPROCESSABLE', [
        { field: 'items', message: 'Variant is not on this order' },
      ]);
    }
    const remaining = line.quantity - (line.returnedQuantity ?? 0);
    if (!Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > remaining) {
      throw ApiError.unprocessable(
        `Return quantity for ${line.sku} must be between 1 and ${remaining}`,
        'UNPROCESSABLE',
        [{ field: 'items', message: `Quantity must be between 1 and ${remaining}` }],
      );
    }
  }
  const settings = await loadFinanceSettings(workspaceId);
  const ret = await Return.create({
    workspaceId,
    orderId: order._id,
    reason: data.reason,
    status: 'requested',
    items: items.map((i) => ({
      variantId: i.variantId,
      productId:
        i.productId ||
        order.items.find((l) => String(l.variantId) === String(i.variantId))?.productId ||
        null,
      quantity: i.quantity,
    })),
    restock: data.restock ?? true,
    returnShippingMinor: data.returnShippingMinor ?? settings.returnShippingMinor,
    notes: data.notes || '',
    requestedBy: actor?.id ? new mongoose.Types.ObjectId(actor.id) : null,
    history: [
      {
        status: 'requested',
        at: new Date(),
        by: actor?.id ? new mongoose.Types.ObjectId(actor.id) : null,
        note: data.notes || '',
      },
    ],
  });
  await writeReturnEvent(workspaceId, order, {
    type: 'note_added',
    actor,
    note: `Return requested (${data.reason}) — ${items.reduce((s, i) => s + i.quantity, 0)} item(s)`,
    metadata: { returnId: String(ret._id) },
  });
  await auditReturn(workspaceId, actor, 'returns.requested', ret, {}, meta);
  return ret;
}

function requireStatus(ret, allowed, action) {
  if (!allowed.includes(ret.status)) {
    throw ApiError.unprocessable(`Cannot ${action} a return in status '${ret.status}'`, 'UNPROCESSABLE', [
      { field: 'status', message: `Return is '${ret.status}'; ${action} requires: ${allowed.join(', ')}` },
    ]);
  }
}

export async function approveReturn(workspaceId, actor, returnId, meta = {}) {
  const ret = await Return.findOne({ _id: returnId, workspaceId });
  if (!ret) throw ApiError.notFound('Return not found', 'NOT_FOUND');
  requireStatus(ret, ['requested'], 'approve');
  ret.status = 'approved';
  pushHistory(ret, 'approved', actor);
  await ret.save();
  await auditReturn(workspaceId, actor, 'returns.approved', ret, {}, meta);
  return ret;
}

export async function rejectReturn(workspaceId, actor, returnId, data = {}, meta = {}) {
  const ret = await Return.findOne({ _id: returnId, workspaceId });
  if (!ret) throw ApiError.notFound('Return not found', 'NOT_FOUND');
  requireStatus(ret, ['requested', 'approved'], 'reject');
  ret.status = 'rejected';
  if (data.notes) ret.notes = data.notes;
  pushHistory(ret, 'rejected', actor, data.notes || '');
  await ret.save();
  await auditReturn(workspaceId, actor, 'returns.rejected', ret, {}, meta);
  return ret;
}

export async function receiveReturn(workspaceId, actor, returnId, data = {}, meta = {}) {
  const ret = await Return.findOne({ _id: returnId, workspaceId });
  if (!ret) throw ApiError.notFound('Return not found', 'NOT_FOUND');
  requireStatus(ret, ['approved'], 'receive');
  const order = await Order.findOne({ _id: ret.orderId, workspaceId, deletedAt: null }).exec();
  if (!order) throw ApiError.notFound('Order not found', 'NOT_FOUND');
  // Restock only when restock=true and the return was approved (this
  // method requires approved, so the guard is the flag itself).
  if (ret.restock) {
    for (const item of ret.items) {
      await adjustStock(workspaceId, {
        variantId: item.variantId,
        delta: item.quantity,
        reason: 'return_restock',
        referenceType: 'Return',
        referenceId: ret._id,
        actorId: actor?.id,
        note: `Restocked from return ${String(ret._id)} (order ${order.orderNumber})`,
      });
      const line = order.items.find((l) => String(l.variantId) === String(item.variantId));
      if (line) line.returnedQuantity = (line.returnedQuantity ?? 0) + item.quantity;
    }
    await order.save();
    ret.status = 'restocked';
  } else {
    ret.status = 'received';
  }
  pushHistory(ret, ret.status, actor, data.notes || '');
  await ret.save();
  await writeReturnEvent(workspaceId, order, {
    type: 'note_added',
    actor,
    note: ret.restock
      ? `Return received and restocked (${ret.items.reduce((s, i) => s + i.quantity, 0)} item(s))`
      : 'Return received (no restock)',
    metadata: { returnId: String(ret._id) },
  });
  await auditReturn(workspaceId, actor, 'returns.received', ret, { restocked: ret.restock }, meta);
  return ret;
}

/**
 * Apply the finance effect of a return exactly once. If the order is
 * already 'returned' (e.g. via the Phase 3 finance endpoint) the finance
 * effect was already applied there — skip re-applying and mark the Return
 * accordingly. Otherwise delegate to financeService.recordReturn, whose
 * ledger idempotency keys make a retry a no-op.
 */
async function applyReturnFinance(workspaceId, actor, ret, order, meta = {}) {
  if (ret.financeApplied) return order;
  if (order.status === 'returned') {
    ret.financeApplied = true;
    return order;
  }
  const fromStatus = order.status;
  const updated = await recordReturn(
    workspaceId,
    actor,
    order._id,
    { returnShippingCostMinor: ret.returnShippingMinor },
    meta,
  );
  ret.financeApplied = true;
  await recomputeMetrics(workspaceId, updated.customerId);
  await writeReturnEvent(workspaceId, updated, {
    type: 'returned',
    fromStatus,
    toStatus: 'returned',
    actor,
    note: `Order returned (return ${String(ret._id)}) — delivered revenue reversed, return shipping ${ret.returnShippingMinor} costed once`,
    metadata: { returnId: String(ret._id) },
  });
  return updated;
}

export async function refundReturn(workspaceId, actor, returnId, meta = {}) {
  const ret = await Return.findOne({ _id: returnId, workspaceId });
  if (!ret) throw ApiError.notFound('Return not found', 'NOT_FOUND');
  requireStatus(ret, ['received', 'restocked'], 'refund');
  const order = await Order.findOne({ _id: ret.orderId, workspaceId, deletedAt: null }).exec();
  if (!order) throw ApiError.notFound('Order not found', 'NOT_FOUND');
  const updatedOrder = await applyReturnFinance(workspaceId, actor, ret, order, meta);
  ret.status = 'refunded';
  pushHistory(ret, 'refunded', actor);
  await ret.save();
  await auditReturn(workspaceId, actor, 'returns.refunded', ret, {}, meta);
  // Phase 5 automation: order_returned fires after the refund write.
  try {
    await triggerAutomation(workspaceId, 'order_returned', updatedOrder, {
      eventId: `return:${ret._id}:refunded`,
      actor,
    });
  } catch (err) {
    logger.error('Automation trigger failed (order_returned)', { message: err.message });
  }
  return ret;
}

export async function exchangeReturn(workspaceId, actor, returnId, meta = {}) {
  const ret = await Return.findOne({ _id: returnId, workspaceId });
  if (!ret) throw ApiError.notFound('Return not found', 'NOT_FOUND');
  requireStatus(ret, ['received', 'restocked'], 'exchange');
  const order = await Order.findOne({ _id: ret.orderId, workspaceId, deletedAt: null }).exec();
  if (!order) throw ApiError.notFound('Order not found', 'NOT_FOUND');
  // Same finance effect as a refund (returned = 0 revenue, return
  // shipping costed once, settlement reversed if settled): the original
  // COD is reversed and a fresh COD is due on the replacement order.
  const updatedOrder = await applyReturnFinance(workspaceId, actor, ret, order, meta);
  try {
    await triggerAutomation(workspaceId, 'order_returned', updatedOrder, {
      eventId: `return:${ret._id}:exchanged`,
      actor,
    });
  } catch (err) {
    logger.error('Automation trigger failed (order_returned)', { message: err.message });
  }
  const { order: replacement } = await createOrder(
    workspaceId,
    actor,
    {
      storeId: order.storeId,
      customer: {
        name: `${order.customerSnapshot.firstName} ${order.customerSnapshot.lastName || ''}`.trim(),
        phone: order.customerSnapshot.phoneRaw || order.customerSnapshot.phone,
        email: order.customerSnapshot.email || undefined,
        city: order.customerSnapshot.city || order.city,
        address: order.customerSnapshot.address || order.address,
      },
      items: ret.items.map((i) => ({ variantId: String(i.variantId), quantity: i.quantity })),
      notes: `Exchange replacement for ${order.orderNumber} (return ${String(ret._id)})`,
    },
    { source: 'manual' },
  );
  ret.replacementOrderId = replacement._id;
  ret.status = 'exchanged';
  pushHistory(ret, 'exchanged', actor, `Replacement order ${replacement.orderNumber}`);
  await ret.save();
  await auditReturn(
    workspaceId,
    actor,
    'returns.exchanged',
    ret,
    { replacementOrderId: String(replacement._id), replacementOrderNumber: replacement.orderNumber },
    meta,
  );
  return { ret, replacement };
}

export default {
  listReturns,
  getReturn,
  requestReturn,
  approveReturn,
  rejectReturn,
  receiveReturn,
  refundReturn,
  exchangeReturn,
};
