// Order service — DATABASE_SCHEMA.md §8, PRODUCT_REQUIREMENTS.md §6.
// Money is snapshotted from variants at creation; the client never sends
// prices (a client-supplied price is rejected with 422 — see the
// rejectClientPrices middleware on the create route). Stock is reserved at
// creation (reason order_created) and released on cancel.
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { ApiError } from '../../../../packages/shared/src/errors.js';
import { normalizeMoroccanPhone } from '../../../../packages/shared/src/phone.js';
import {
  allowedTransitionsFrom,
  canTransition,
  isEditableStatus,
} from '../../../../packages/shared/src/orderStatus.js';
import Order from '../models/Order.js';
import OrderEvent from '../models/OrderEvent.js';
import ProductVariant from '../models/ProductVariant.js';
import Store from '../models/Store.js';
import Workspace from '../models/Workspace.js';
import { upsertByPhone, recomputeMetrics, splitName } from './customersService.js';
import { adjustStock } from './productsService.js';
import { triggerAutomation } from './automationService.js';
import { checkOrderLimit } from './billingService.js';
import logger from '../utils/logger.js';
import { writeAudit } from '../utils/audit.js';
import { writeLedgerEntry } from '../utils/ledger.js';
import { publicOrder, publicOrderEvent } from '../utils/serializers.js';
import { parsePagination, buildMeta } from '../../../../packages/shared/src/pagination.js';

const DUPLICATE_WINDOW_MS = 24 * 60 * 60 * 1000;

export function dayStringInTimezone(date, timezone = 'Africa/Casablanca') {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

/** DATABASE_SCHEMA.md §8.3 — SHA-256 of
 *  workspaceId | phone | sorted(variantId:qty) | totalMinor | YYYY-MM-DD */
export function computeDuplicateKey(workspaceId, phone, items, totalMinor, dateString) {
  const parts = items
    .map((i) => `${i.variantId}:${i.quantity}`)
    .sort()
    .join(',');
  return crypto
    .createHash('sha256')
    .update(`${workspaceId}|${phone}|${parts}|${totalMinor}|${dateString}`)
    .digest('hex');
}

async function nextOrderNumber(workspaceId) {
  const ws = await Workspace.findOneAndUpdate(
    { _id: workspaceId },
    { $inc: { 'settings.orderNumberNext': 1 } },
    { new: true, select: 'settings.orderNumberPrefix settings.orderNumberNext' },
  ).exec();
  if (!ws) throw ApiError.notFound('Workspace not found', 'NOT_FOUND');
  // $inc already advanced the counter; the sequence used is the pre-inc value.
  const sequence = ws.settings.orderNumberNext - 1;
  const prefix = ws.settings.orderNumberPrefix || 'CMD';
  return `${prefix}-${String(sequence).padStart(6, '0')}`;
}

async function resolveStore(workspaceId, storeId) {
  if (storeId) {
    const store = await Store.findOne({ _id: storeId, workspaceId, deletedAt: null }).lean();
    if (!store) throw ApiError.notFound('Store not found', 'NOT_FOUND');
    if (store.status !== 'active') {
      throw ApiError.unprocessable('Store is archived and accepts no new orders', 'UNPROCESSABLE', [
        { field: 'storeId', message: 'Store is archived' },
      ]);
    }
    return store;
  }
  const store =
    (await Store.findOne({ workspaceId, isDefault: true, status: 'active', deletedAt: null }).lean()) ||
    (await Store.findOne({ workspaceId, status: 'active', deletedAt: null }).sort({ createdAt: 1 }).lean());
  if (!store) {
    throw ApiError.unprocessable('No active store in this workspace — create one first', 'UNPROCESSABLE', [
      { field: 'storeId', message: 'No active store' },
    ]);
  }
  return store;
}

async function loadLines(workspaceId, itemsInput) {
  const lines = [];
  for (const item of itemsInput) {
    const variant = await ProductVariant.findOne({
      _id: item.variantId,
      workspaceId,
      deletedAt: null,
    }).lean();
    if (!variant) throw ApiError.notFound(`Variant not found: ${item.variantId}`, 'NOT_FOUND');
    if (variant.status !== 'active') {
      throw ApiError.unprocessable(
        `Variant ${variant.sku} is archived and cannot be ordered`,
        'UNPROCESSABLE',
        [{ field: 'variantId', message: 'Variant is archived' }],
      );
    }
    lines.push({
      productId: variant.productId,
      variantId: variant._id,
      sku: variant.sku,
      name: variant.name,
      attributesSnapshot: variant.attributes ?? {},
      quantity: item.quantity,
      unitPriceMinor: variant.sellingPriceMinor,
      unitCostMinor: variant.costPriceMinor,
      discountMinor: 0,
      lineTotalMinor: variant.sellingPriceMinor * item.quantity,
      currency: variant.currency || 'MAD',
      returnedQuantity: 0,
    });
  }
  return lines;
}

async function findDuplicate(workspaceId, { externalOrderId, duplicateKey }) {
  if (externalOrderId) {
    const byExternal = await Order.findOne({ workspaceId, externalOrderId, deletedAt: null }).lean();
    if (byExternal) return { order: byExternal, kind: 'external' };
  }
  const since = new Date(Date.now() - DUPLICATE_WINDOW_MS);
  const byKey = await Order.findOne({
    workspaceId,
    duplicateKey,
    createdAt: { $gte: since },
    deletedAt: null,
  }).lean();
  if (byKey) return { order: byKey, kind: 'duplicate_key' };
  return null;
}

async function writeOrderEvent(
  workspaceId,
  order,
  { type, fromStatus = null, toStatus = null, actor = null, source = 'manual', note = '', metadata = {} },
) {
  return OrderEvent.create({
    workspaceId,
    orderId: order._id,
    type,
    fromStatus,
    toStatus,
    actorId: actor?.id ? new mongoose.Types.ObjectId(actor.id) : null,
    actorName: actor?.name || '',
    source,
    note,
    metadata,
  });
}

async function reserveStock(workspaceId, order, actor) {
  const reserved = [];
  try {
    for (const line of order.items) {
      await adjustStock(workspaceId, {
        variantId: line.variantId,
        delta: -line.quantity,
        reason: 'order_created',
        referenceType: 'Order',
        referenceId: order._id,
        actorId: actor?.id,
        note: `Reserved for ${order.orderNumber}`,
      });
      reserved.push(line);
    }
  } catch (err) {
    // Roll back the lines already reserved, then surface the failure.
    for (const line of reserved) {
      try {
        await adjustStock(workspaceId, {
          variantId: line.variantId,
          delta: line.quantity,
          reason: 'correction',
          referenceType: 'Order',
          referenceId: order._id,
          actorId: actor?.id,
          note: `Rollback: order ${order.orderNumber} could not be created (${err.message})`,
        });
      } catch {
        // Rollback failure is logged by adjustStock's audit path; the
        // original error is the one the caller must see.
      }
    }
    throw err;
  }
}

async function releaseStock(workspaceId, order, actor, reason = 'order_cancelled') {
  for (const line of order.items) {
    await adjustStock(workspaceId, {
      variantId: line.variantId,
      delta: line.quantity,
      reason,
      referenceType: 'Order',
      referenceId: order._id,
      actorId: actor?.id,
      note: `Released from ${order.orderNumber} (${reason})`,
    });
  }
}

export async function createOrder(workspaceId, actor, data, opts = {}) {
  // Phase 6 §6.6 — plan limit, enforced in the service (not the route
  // or the UI) so a direct API call cannot exceed it. This also covers
  // CSV imports and exchange replacement orders, which create orders
  // through this same function.
  await checkOrderLimit(workspaceId);
  const store = await resolveStore(workspaceId, data.storeId);
  const phone = normalizeMoroccanPhone(data.customer.phone);
  if (!phone)
    throw ApiError.unprocessable('Invalid Moroccan phone number', 'UNPROCESSABLE', [
      { field: 'customer.phone', message: 'Invalid Moroccan phone number' },
    ]);
  const customer = await upsertByPhone(workspaceId, {
    name: data.customer.name,
    phone: data.customer.phone,
    phoneRaw: data.customer.phone,
    email: data.customer.email,
    city: data.customer.city,
    address: data.customer.address,
    consentSource: opts.source === 'csv' ? 'import' : 'order_form',
  });
  const lines = await loadLines(workspaceId, data.items);
  const subtotalMinor = lines.reduce((sum, l) => sum + l.lineTotalMinor, 0);
  const discountMinor = data.discountMinor ?? 0;
  if (discountMinor > subtotalMinor) {
    throw ApiError.unprocessable('Discount cannot exceed the subtotal', 'UNPROCESSABLE', [
      { field: 'discountMinor', message: 'Discount exceeds subtotal' },
    ]);
  }
  const shippingFeeMinor = data.shippingFeeMinor ?? 0;
  const totalMinor = subtotalMinor - discountMinor + shippingFeeMinor;
  const productCostMinor = lines.reduce((sum, l) => sum + l.unitCostMinor * l.quantity, 0);
  const ws = await Workspace.findById(workspaceId).select('timezone').lean();
  const duplicateKey = computeDuplicateKey(
    workspaceId,
    phone,
    lines,
    totalMinor,
    dayStringInTimezone(new Date(), ws?.timezone || 'Africa/Casablanca'),
  );

  // Duplicate detection (§8.3). Same externalOrderId → hard reject (the
  // sparse unique index is the backstop if this check races).
  const duplicate = await findDuplicate(workspaceId, {
    externalOrderId: data.externalOrderId || null,
    duplicateKey,
  });
  if (duplicate?.kind === 'external') {
    throw new ApiError(409, 'An order with this externalOrderId already exists', 'DUPLICATE_ORDER', [
      { field: 'externalOrderId', message: 'Duplicate order', orderId: String(duplicate.order._id) },
    ]);
  }
  const warnings = [];
  let duplicateOfOrderId = null;
  if (duplicate) {
    duplicateOfOrderId = duplicate.order._id;
    warnings.push({
      code: 'POSSIBLE_DUPLICATE',
      orderId: String(duplicate.order._id),
      orderNumber: duplicate.order.orderNumber,
      message: 'A similar order was created in the last 24 hours',
    });
  }

  const orderNumber = await nextOrderNumber(workspaceId);
  const { firstName, lastName } = splitName(data.customer.name);
  const source = opts.source || data.source || 'manual';
  const order = await Order.create({
    workspaceId,
    storeId: store._id,
    customerId: customer._id,
    orderNumber,
    externalOrderId: data.externalOrderId || null,
    source,
    status: 'new',
    paymentStatus: 'cod_pending',
    shippingStatus: 'not_shipped',
    customerSnapshot: {
      firstName,
      lastName,
      phone,
      phoneRaw: data.customer.phone,
      email: data.customer.email || null,
      city: data.customer.city,
      address: data.customer.address,
      notes: data.customer.notes || '',
    },
    city: data.customer.city,
    address: data.customer.address,
    notes: data.notes || '',
    customerNotes: data.customerNotes || '',
    items: lines,
    subtotalMinor,
    discountMinor,
    shippingFeeMinor,
    totalMinor,
    currency: 'MAD',
    codAmountMinor: totalMinor,
    productCostMinor,
    expectedCodMinor: totalMinor,
    duplicateKey,
    duplicateOfOrderId,
    duplicateResolution: duplicateOfOrderId ? 'pending' : null,
    importId: opts.importId || null,
    importRowNumber: opts.importRowNumber ?? null,
    tags: data.tags || [],
  });
  try {
    await reserveStock(workspaceId, order, actor);
  } catch (err) {
    // The order never became visible; remove it (the order-number gap is
    // acceptable and documented in DATABASE_SCHEMA.md §2).
    await Order.deleteOne({ _id: order._id });
    throw err;
  }
  const createdEvent = await writeOrderEvent(workspaceId, order, {
    type: source === 'csv' ? 'imported' : 'created',
    toStatus: 'new',
    actor,
    source: source === 'csv' ? 'import' : 'manual',
    note: duplicateOfOrderId ? `Possible duplicate of ${duplicate.order.orderNumber}` : '',
    metadata: duplicateOfOrderId ? { duplicateOfOrderId: String(duplicateOfOrderId) } : {},
  });
  // Phase 3: order placed → expected COD (a receivable, not revenue).
  await writeLedgerEntry({
    workspaceId,
    orderId: order._id,
    type: 'expected_cod',
    amountMinor: order.totalMinor,
    currency: order.currency,
    date: new Date(),
    idempotencyKey: `order:${order._id}:created`,
    source: 'order_created',
    reference: order.orderNumber,
    note: `Expected COD for ${order.orderNumber}`,
    createdBy: actor?.id ? new mongoose.Types.ObjectId(actor.id) : null,
  });
  await recomputeMetrics(workspaceId, customer._id);
  await writeAudit({
    workspaceId,
    actor,
    action: 'order.created',
    entityType: 'Order',
    entityId: String(order._id),
    after: { orderNumber, totalMinor, status: 'new' },
    ...(opts.auditMeta || {}),
  });
  // Phase 5: automation fires AFTER the order write — a failing rule
  // must never block the order (triggerAutomation logs and continues).
  try {
    await triggerAutomation(workspaceId, 'order_created', order, {
      eventId: String(createdEvent._id),
      actor,
    });
  } catch (err) {
    logger.error('Automation trigger failed (order_created)', { message: err.message });
  }
  return { order, warnings };
}

const SORT_FIELDS = {
  createdAt: 'createdAt',
  totalMinor: 'totalMinor',
  status: 'status',
  updatedAt: 'updatedAt',
};

export function buildOrderFilter(workspaceId, query = {}) {
  const filter = { workspaceId, deletedAt: null };
  for (const field of [
    'status',
    'paymentStatus',
    'shippingStatus',
    'city',
    'storeId',
    'source',
    'customerId',
  ]) {
    if (query[field]) filter[field] = query[field];
  }
  if (query.tag) filter.tags = query.tag;
  if (query.startDate || query.endDate) {
    filter.createdAt = {};
    if (query.startDate) filter.createdAt.$gte = new Date(`${query.startDate}T00:00:00.000Z`);
    // End day is INCLUSIVE (end of day), matching shipmentsService —
    // a range ending today must include today's orders, or the
    // Reconciliation page's default range (ending today) hides every
    // order created today from the unsettled list (Phase 6 E2E finding).
    if (query.endDate) filter.createdAt.$lte = new Date(`${query.endDate}T23:59:59.999Z`);
  }
  if (query.search) {
    const q = query.search.trim();
    const safe = escapeRegExp(q);
    const conditions = [
      { orderNumber: { $regex: safe, $options: 'i' } },
      { 'customerSnapshot.firstName': { $regex: safe, $options: 'i' } },
      { 'customerSnapshot.lastName': { $regex: safe, $options: 'i' } },
    ];
    // Phones are stored normalised (+212…) — a search for 0612345678 must
    // match +212612345678, and a search for a name must NOT match every
    // phone (an empty phone regex would match all of them).
    const normalizedPhone = normalizeMoroccanPhone(q);
    if (normalizedPhone) {
      conditions.push({ 'customerSnapshot.phone': normalizedPhone });
    } else if (/^\+?\d[\d\s\-().]*$/.test(q)) {
      conditions.push({ 'customerSnapshot.phone': { $regex: q.replace(/[^\d]/g, ''), $options: 'i' } });
    }
    filter.$or = conditions;
  }
  return filter;
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function parseOrderSort(query = {}) {
  let sort = { createdAt: -1 };
  if (query.sort) {
    const raw = String(query.sort);
    const field = raw.replace(/^-/, '');
    if (!SORT_FIELDS[field]) {
      throw ApiError.badRequest(`Invalid sort field: ${field}`, 'VALIDATION_ERROR', [
        { field: 'sort', message: `Allowed: ${Object.keys(SORT_FIELDS).join(', ')}` },
      ]);
    }
    sort = { [SORT_FIELDS[field]]: raw.startsWith('-') ? -1 : 1 };
  }
  return sort;
}

/** Streaming cursor for CSV export — honours the same filters as list. */
export function ordersCursor(workspaceId, query = {}) {
  return Order.find(buildOrderFilter(workspaceId, query)).sort(parseOrderSort(query)).cursor();
}

export async function listOrders(workspaceId, query = {}, showCosts = false) {
  const { page, limit, skip } = parsePagination(query);
  const filter = buildOrderFilter(workspaceId, query);
  const sort = parseOrderSort(query);
  const [items, total] = await Promise.all([
    Order.find(filter).sort(sort).skip(skip).limit(limit).lean(),
    Order.countDocuments(filter),
  ]);
  return { orders: items.map((o) => publicOrder(o, showCosts)), meta: buildMeta({ page, limit, total }) };
}

export async function getOrder(workspaceId, orderId, showCosts = false) {
  const order = await Order.findOne({ _id: orderId, workspaceId, deletedAt: null }).lean();
  if (!order) throw ApiError.notFound('Order not found', 'NOT_FOUND');
  const events = await OrderEvent.find({ workspaceId, orderId: order._id })
    .sort({ createdAt: -1 })
    .limit(20)
    .lean();
  return { order: publicOrder(order, showCosts), events: events.map(publicOrderEvent) };
}

export async function listOrderEvents(workspaceId, orderId, query = {}) {
  const order = await Order.findOne({ _id: orderId, workspaceId, deletedAt: null }).select('_id').lean();
  if (!order) throw ApiError.notFound('Order not found', 'NOT_FOUND');
  const { page, limit, skip } = parsePagination(query);
  const filter = { workspaceId, orderId: order._id };
  const [items, total] = await Promise.all([
    OrderEvent.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    OrderEvent.countDocuments(filter),
  ]);
  return { events: items.map(publicOrderEvent), meta: buildMeta({ page, limit, total }) };
}

const MANAGER_ROLES = ['owner', 'admin', 'manager'];

export async function transitionOrder(workspaceId, actor, role, orderId, to, note = '', source = 'manual') {
  const order = await Order.findOne({ _id: orderId, workspaceId, deletedAt: null }).exec();
  if (!order) throw ApiError.notFound('Order not found', 'NOT_FOUND');
  const from = order.status;
  if (to === 'returned') {
    // Delivered → returned goes through the Returns module (Phase 5), never
    // a bare status change — DATABASE_SCHEMA.md §8.1.
    throw new ApiError(
      409,
      'Order cannot be marked returned directly — use the Returns module',
      'INVALID_TRANSITION',
      [
        {
          field: 'to',
          message: `Allowed from ${from}: ${allowedTransitionsFrom(from).join(', ') || 'none'}`,
        },
      ],
    );
  }
  if (!canTransition(from, to)) {
    throw new ApiError(409, `Cannot move order from '${from}' to '${to}'`, 'INVALID_TRANSITION', [
      {
        field: 'to',
        message: `Allowed from ${from}: ${allowedTransitionsFrom(from).join(', ') || 'none (terminal)'}`,
      },
    ]);
  }
  if (to === 'delivered' && !MANAGER_ROLES.includes(role)) {
    throw ApiError.forbidden('Marking an order delivered requires Manager or above', 'FORBIDDEN');
  }
  const now = new Date();
  if (to === 'confirmed') {
    order.confirmedAt = now;
    order.confirmedBy = actor?.id ? new mongoose.Types.ObjectId(actor.id) : null;
  }
  if (to === 'ready_to_ship') order.shippingStatus = 'ready';
  if (to === 'shipped') {
    order.shippedAt = now;
    order.shippingStatus = 'shipped';
    order.paymentStatus = 'cod_pending';
  }
  if (to === 'in_transit') order.shippingStatus = 'in_transit';
  if (to === 'delivery_problem') order.shippingStatus = 'delivery_problem';
  if (to === 'delivered') {
    order.deliveredAt = now;
    order.deliveredBy = actor?.id ? new mongoose.Types.ObjectId(actor.id) : null;
    order.shippingStatus = 'delivered';
    // Delivered ≠ collected: the carrier has the cash, the merchant does
    // not — paymentStatus is 'collected', never 'settled' (§8.2).
    order.paymentStatus = 'collected';
    order.deliveredCodMinor = order.codAmountMinor;
  }
  if (to === 'cancelled') {
    order.cancelledAt = now;
    order.shippingStatus = 'cancelled';
  }
  if (to === 'no_answer') order.confirmationAttempts += 1;
  order.status = to;
  await order.save();
  if (to === 'delivered') {
    // Phase 3: delivered COD is a ledger event (still not cash — only a
    // matched CarrierPayout settles it). Idempotent: a re-run writes nothing.
    await writeLedgerEntry({
      workspaceId,
      orderId: order._id,
      type: 'delivered_cod',
      amountMinor: order.deliveredCodMinor,
      currency: order.currency,
      date: now,
      idempotencyKey: `order:${order._id}:delivered`,
      source: 'order_transition',
      reference: order.orderNumber,
      note: `Delivered COD for ${order.orderNumber}`,
      createdBy: actor?.id ? new mongoose.Types.ObjectId(actor.id) : null,
    });
  }
  if (to === 'cancelled') await releaseStock(workspaceId, order, actor);
  const eventType =
    to === 'delivered'
      ? 'delivered'
      : to === 'cancelled'
        ? 'cancelled'
        : to === 'no_answer'
          ? 'confirmation_attempt'
          : 'status_changed';
  const event = await writeOrderEvent(workspaceId, order, {
    type: eventType,
    fromStatus: from,
    toStatus: to,
    actor,
    source,
    note,
  });
  await recomputeMetrics(workspaceId, order.customerId);
  await writeAudit({
    workspaceId,
    actor,
    action: 'order.transition',
    entityType: 'Order',
    entityId: String(order._id),
    before: { status: from },
    after: { status: to },
  });
  // Phase 5: automation fires AFTER the transition write — never blocks it.
  try {
    const eventId = String(event._id);
    await triggerAutomation(workspaceId, 'order_status_changed', order, { eventId, actor });
    if (to === 'delivered') {
      await triggerAutomation(workspaceId, 'order_delivered', order, { eventId, actor });
    }
    if (to === 'no_answer') {
      await triggerAutomation(workspaceId, 'order_no_answer', order, { eventId, actor });
    }
  } catch (err) {
    logger.error('Automation trigger failed (order transition)', { message: err.message });
  }
  return { order, event };
}

export async function updateOrder(workspaceId, actor, orderId, patch) {
  const order = await Order.findOne({ _id: orderId, workspaceId, deletedAt: null }).exec();
  if (!order) throw ApiError.notFound('Order not found', 'NOT_FOUND');
  if (!isEditableStatus(order.status)) {
    throw new ApiError(409, `Order in status '${order.status}' cannot be edited`, 'INVALID_TRANSITION', [
      { field: 'status', message: `Editable only while: new, pending_confirmation, confirmed` },
    ]);
  }
  const oldCustomerId = order.customerId;
  let customerChanged = false;
  if (patch.customer) {
    const phone = normalizeMoroccanPhone(patch.customer.phone || order.customerSnapshot.phone);
    if (!phone)
      throw ApiError.unprocessable('Invalid Moroccan phone number', 'UNPROCESSABLE', [
        { field: 'customer.phone', message: 'Invalid Moroccan phone number' },
      ]);
    const customer = await upsertByPhone(workspaceId, {
      name:
        patch.customer.name ||
        `${order.customerSnapshot.firstName} ${order.customerSnapshot.lastName}`.trim(),
      phone,
      phoneRaw: patch.customer.phone || order.customerSnapshot.phoneRaw,
      email: patch.customer.email ?? order.customerSnapshot.email,
      city: patch.customer.city ?? order.customerSnapshot.city,
      address: patch.customer.address ?? order.customerSnapshot.address,
    });
    const { firstName, lastName } = splitName(
      patch.customer.name || `${order.customerSnapshot.firstName} ${order.customerSnapshot.lastName}`.trim(),
    );
    order.customerId = customer._id;
    order.customerSnapshot.firstName = firstName;
    order.customerSnapshot.lastName = lastName;
    order.customerSnapshot.phone = phone;
    if (patch.customer.phone) order.customerSnapshot.phoneRaw = patch.customer.phone;
    if (patch.customer.email !== undefined) order.customerSnapshot.email = patch.customer.email;
    if (patch.customer.city !== undefined) {
      order.customerSnapshot.city = patch.customer.city;
      order.city = patch.customer.city;
    }
    if (patch.customer.address !== undefined) {
      order.customerSnapshot.address = patch.customer.address;
      order.address = patch.customer.address;
    }
    customerChanged = !oldCustomerId.equals(customer._id);
  }
  if (patch.city !== undefined) {
    order.city = patch.city;
    order.customerSnapshot.city = patch.city;
  }
  if (patch.address !== undefined) {
    order.address = patch.address;
    order.customerSnapshot.address = patch.address;
  }
  if (patch.notes !== undefined) order.notes = patch.notes;
  if (patch.customerNotes !== undefined) order.customerNotes = patch.customerNotes;
  if (patch.tags !== undefined) order.tags = patch.tags;
  // Money edits are applied before the items branch so the items branch
  // validates the new discount against the new subtotal.
  if (patch.discountMinor !== undefined || patch.shippingFeeMinor !== undefined) {
    if (patch.discountMinor !== undefined) order.discountMinor = patch.discountMinor;
    if (patch.shippingFeeMinor !== undefined) order.shippingFeeMinor = patch.shippingFeeMinor;
    if (order.discountMinor > order.subtotalMinor) {
      throw ApiError.unprocessable('Discount cannot exceed the subtotal', 'UNPROCESSABLE', [
        { field: 'discountMinor', message: 'Discount exceeds subtotal' },
      ]);
    }
    order.totalMinor = order.subtotalMinor - order.discountMinor + order.shippingFeeMinor;
    order.codAmountMinor = order.totalMinor;
    order.expectedCodMinor = order.totalMinor;
  }
  if (patch.items !== undefined) {
    // Validate the new lines first — the old reservation is only released
    // once we know the replacement is orderable.
    const lines = await loadLines(workspaceId, patch.items);
    const oldLines = order.items.map((l) => l.toObject());
    await releaseStock(workspaceId, order, actor, 'correction');
    order.items = lines;
    const subtotalMinor = lines.reduce((sum, l) => sum + l.lineTotalMinor, 0);
    if (order.discountMinor > subtotalMinor) {
      // Restore the old reservation before failing.
      for (const line of oldLines) {
        await adjustStock(workspaceId, {
          variantId: line.variantId,
          delta: -line.quantity,
          reason: 'order_created',
          referenceType: 'Order',
          referenceId: order._id,
          actorId: actor?.id,
          note: `Restore after failed edit of ${order.orderNumber}`,
        });
      }
      throw ApiError.unprocessable('Discount cannot exceed the subtotal', 'UNPROCESSABLE', [
        { field: 'discountMinor', message: 'Discount exceeds subtotal' },
      ]);
    }
    order.subtotalMinor = subtotalMinor;
    order.totalMinor = subtotalMinor - order.discountMinor + order.shippingFeeMinor;
    order.codAmountMinor = order.totalMinor;
    order.expectedCodMinor = order.totalMinor;
    order.productCostMinor = lines.reduce((sum, l) => sum + l.unitCostMinor * l.quantity, 0);
    try {
      await reserveStock(workspaceId, order, actor);
    } catch (err) {
      // New lines could not be reserved (e.g. insufficient stock) — put
      // the old reservation back so the order is not left unreserved.
      for (const line of oldLines) {
        await adjustStock(workspaceId, {
          variantId: line.variantId,
          delta: -line.quantity,
          reason: 'order_created',
          referenceType: 'Order',
          referenceId: order._id,
          actorId: actor?.id,
          note: `Restore after failed edit of ${order.orderNumber}`,
        });
      }
      throw err;
    }
  }
  await order.save();
  // The duplicate key depends on items + total; recompute it after an edit.
  const ws = await Workspace.findById(workspaceId).select('timezone').lean();
  order.duplicateKey = computeDuplicateKey(
    workspaceId,
    order.customerSnapshot.phone,
    order.items,
    order.totalMinor,
    dayStringInTimezone(order.createdAt, ws?.timezone || 'Africa/Casablanca'),
  );
  await order.save();
  await writeOrderEvent(workspaceId, order, {
    type: 'manual_edit',
    actor,
    note: 'Order edited',
  });
  await recomputeMetrics(workspaceId, order.customerId);
  if (customerChanged) await recomputeMetrics(workspaceId, oldCustomerId);
  return order;
}

export async function addOrderNote(workspaceId, actor, orderId, text) {
  const order = await Order.findOne({ _id: orderId, workspaceId, deletedAt: null }).lean();
  if (!order) throw ApiError.notFound('Order not found', 'NOT_FOUND');
  const event = await writeOrderEvent(workspaceId, order, {
    type: 'note_added',
    actor,
    note: text,
  });
  return { note: event, order };
}

export async function listDuplicates(workspaceId, query = {}, showCosts = false) {
  const { page, limit, skip } = parsePagination(query);
  const filter = {
    workspaceId,
    deletedAt: null,
    duplicateOfOrderId: { $ne: null },
    duplicateResolution: 'pending',
  };
  const [items, total] = await Promise.all([
    Order.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    Order.countDocuments(filter),
  ]);
  return { orders: items.map((o) => publicOrder(o, showCosts)), meta: buildMeta({ page, limit, total }) };
}

export async function resolveDuplicate(workspaceId, actor, role, orderId, resolution, duplicateOfId = null) {
  const order = await Order.findOne({ _id: orderId, workspaceId, deletedAt: null }).exec();
  if (!order) throw ApiError.notFound('Order not found', 'NOT_FOUND');
  if (!order.duplicateOfOrderId && !duplicateOfId) {
    throw ApiError.unprocessable('Order is not flagged as a possible duplicate', 'UNPROCESSABLE', [
      { field: 'orderId', message: 'Not a duplicate' },
    ]);
  }
  if (resolution === 'not_duplicate') {
    order.duplicateResolution = 'not_duplicate';
    await order.save();
    await writeOrderEvent(workspaceId, order, {
      type: 'duplicate_flagged',
      actor,
      note: 'Reviewed: not a duplicate',
    });
    return order;
  }
  // duplicate_cancel — cancel via the normal transition path.
  const { order: cancelled } = await transitionOrder(
    workspaceId,
    actor,
    role,
    orderId,
    'cancelled',
    'Duplicate order — cancelled after review',
  );
  cancelled.duplicateResolution = 'duplicate_cancel';
  await cancelled.save();
  return cancelled;
}

const BULK_ACTIONS = ['confirm', 'cancel', 'assign_carrier', 'add_tag', 'export'];

export async function bulkOrders(workspaceId, actor, role, { action, orderIds, params = {} }) {
  if (!BULK_ACTIONS.includes(action)) {
    throw ApiError.badRequest(`Unknown bulk action: ${action}`, 'VALIDATION_ERROR', [
      { field: 'action', message: `Allowed: ${BULK_ACTIONS.join(', ')}` },
    ]);
  }
  const results = [];
  for (const orderId of orderIds) {
    try {
      const order = await Order.findOne({ _id: orderId, workspaceId, deletedAt: null }).exec();
      if (!order) throw ApiError.notFound('Order not found', 'NOT_FOUND');
      if (action === 'confirm') {
        if (order.status === 'confirmed') {
          results.push({ orderId, success: true, already: true });
          continue;
        }
        await transitionOrder(workspaceId, actor, role, orderId, 'confirmed', 'Bulk confirm');
        results.push({ orderId, success: true });
      } else if (action === 'cancel') {
        if (order.status === 'cancelled') {
          results.push({ orderId, success: true, already: true });
          continue;
        }
        await transitionOrder(workspaceId, actor, role, orderId, 'cancelled', 'Bulk cancel');
        results.push({ orderId, success: true });
      } else if (action === 'assign_carrier') {
        if (!params.carrierId || !mongoose.isValidObjectId(params.carrierId)) {
          throw ApiError.badRequest('params.carrierId is required', 'VALIDATION_ERROR', [
            { field: 'params.carrierId', message: 'A carrier id is required' },
          ]);
        }
        order.carrierId = new mongoose.Types.ObjectId(params.carrierId);
        await order.save();
        await writeOrderEvent(workspaceId, order, {
          type: 'manual_edit',
          actor,
          note: `Carrier assigned: ${params.carrierId}`,
        });
        results.push({ orderId, success: true });
      } else if (action === 'add_tag') {
        const tags = Array.isArray(params.tags) ? params.tags : params.tag ? [params.tag] : [];
        if (!tags.length) {
          throw ApiError.badRequest('params.tag is required', 'VALIDATION_ERROR', [
            { field: 'params.tag', message: 'A tag is required' },
          ]);
        }
        for (const tag of tags) {
          if (!order.tags.includes(tag)) order.tags.push(tag);
        }
        await order.save();
        await writeOrderEvent(workspaceId, order, {
          type: 'manual_edit',
          actor,
          note: `Tags added: ${tags.join(', ')}`,
        });
        results.push({ orderId, success: true });
      } else if (action === 'export') {
        results.push({ orderId, success: true });
      }
    } catch (err) {
      results.push({
        orderId,
        success: false,
        error: { code: err.code || 'INTERNAL_ERROR', message: err.message },
      });
    }
  }
  const summary = {
    succeeded: results.filter((r) => r.success).length,
    failed: results.filter((r) => !r.success).length,
  };
  await writeAudit({
    workspaceId,
    actor,
    action: 'order.bulk',
    entityType: 'Order',
    // A bulk operation touches many orders, so there is no single order id:
    // the row is keyed to the workspace (entityId is required — an empty
    // string fails AuditLog validation and the row is lost).
    entityId: String(workspaceId),
    after: { action, ...summary },
  });
  return { results, summary };
}

export function csvEscape(value) {
  const s = value === null || value === undefined ? '' : String(value);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function orderToCsvRow(order) {
  const items = (order.items ?? []).map((i) => `${i.sku} x${i.quantity}`).join('; ');
  return [
    order.orderNumber,
    new Date(order.createdAt).toISOString(),
    order.status,
    order.paymentStatus,
    order.shippingStatus,
    `${order.customerSnapshot.firstName} ${order.customerSnapshot.lastName || ''}`.trim(),
    order.customerSnapshot.phone,
    order.city,
    order.address,
    items,
    order.subtotalMinor,
    order.discountMinor,
    order.shippingFeeMinor,
    order.totalMinor,
    order.codAmountMinor,
    (order.totalMinor / 100).toFixed(2),
    order.currency,
    order.carrierId ? String(order.carrierId) : '',
    order.source,
    (order.tags ?? []).join(';'),
    order.notes ?? '',
  ]
    .map(csvEscape)
    .join(',');
}

export const EXPORT_COLUMNS = [
  'orderNumber',
  'createdAt',
  'status',
  'paymentStatus',
  'shippingStatus',
  'customerName',
  'customerPhone',
  'city',
  'address',
  'items',
  'subtotalMinor',
  'discountMinor',
  'shippingFeeMinor',
  'totalMinor',
  'codAmountMinor',
  'totalMAD',
  'currency',
  'carrierId',
  'source',
  'tags',
  'notes',
];

export async function exportOrdersCsv(workspaceId, orderIds) {
  const orders = await Order.find({ workspaceId, _id: { $in: orderIds }, deletedAt: null }).lean();
  const byId = new Map(orders.map((o) => [String(o._id), o]));
  const lines = [EXPORT_COLUMNS.join(',')];
  for (const id of orderIds) {
    const order = byId.get(String(id));
    if (order) lines.push(orderToCsvRow(order));
  }
  return lines.join('\n');
}

export default {
  computeDuplicateKey,
  dayStringInTimezone,
  buildOrderFilter,
  parseOrderSort,
  ordersCursor,
  createOrder,
  listOrders,
  getOrder,
  listOrderEvents,
  transitionOrder,
  updateOrder,
  addOrderNote,
  listDuplicates,
  resolveDuplicate,
  bulkOrders,
  exportOrdersCsv,
  orderToCsvRow,
  EXPORT_COLUMNS,
};
