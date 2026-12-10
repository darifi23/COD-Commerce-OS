// Shipments service — DATABASE_SCHEMA.md §11, API docs §9.1.
// Shipment creation goes through the carrier adapter; the order moves
// ready_to_ship → shipped in the same operation, with an OrderEvent.
// If the carrier call fails, no shipment and no status change
// (502 PROVIDER_ERROR). Delivery NEVER settles money: a delivered order
// sets paymentStatus 'collected' (existing transitionOrder rule); only
// an explicit CarrierPayout settles it (Phase 3).
//
// Documented deviation: cancelling a shipped order has no bare
// transition in the lifecycle map (shipped → ready_to_ship is not in
// ALLOWED_TRANSITIONS), so cancelShipment restores the order to
// ready_to_ship with a direct status set + a shipment_updated OrderEvent
// (a reversal, not a forward transition). The same applies to the
// carrier-reported 'cancelled'/'returned_to_sender' statuses, which
// update shippingStatus + event only and never change order.status —
// a return goes through the Returns module (Phase 5).
import mongoose from 'mongoose';
import { ApiError } from '../../../../packages/shared/src/errors.js';
import { parsePagination, buildMeta } from '../../../../packages/shared/src/pagination.js';
import { canTransition } from '../../../../packages/shared/src/orderStatus.js';
import Order from '../models/Order.js';
import OrderEvent from '../models/OrderEvent.js';
import Shipment from '../models/Shipment.js';
import Carrier from '../models/Carrier.js';
import { transitionOrder } from './ordersService.js';
import { buildCarrierAdapter } from './integrationsService.js';
import { getOrCreateMockCarrier } from './carriersService.js';
import { writeAudit } from '../utils/audit.js';

export function publicShipment(s, carrierName = null) {
  const row = typeof s.toObject === 'function' ? s.toObject() : s;
  return {
    id: String(row._id),
    workspaceId: String(row.workspaceId),
    orderId: String(row.orderId),
    orderNumber: row.orderNumber ?? null,
    carrierId: String(row.carrierId),
    carrierName: carrierName ?? row.carrierName ?? null,
    shipmentNumber: row.shipmentNumber,
    trackingNumber: row.trackingNumber ?? null,
    externalShipmentId: row.externalShipmentId ?? null,
    status: row.status,
    codAmountMinor: row.codAmountMinor,
    currency: row.currency ?? 'MAD',
    shippingCostMinor: row.shippingCostMinor ?? 0,
    labelUrl: row.labelUrl ?? null,
    recipientSnapshot: row.recipientSnapshot ?? null,
    lastTrackingAt: row.lastTrackingAt ?? null,
    lastTrackingRaw: row.lastTrackingRaw ?? {},
    cancelledAt: row.cancelledAt ?? null,
    deliveredAt: row.deliveredAt ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

async function writeShipmentEvent(workspaceId, order, { type, actor, source, note, metadata }) {
  return OrderEvent.create({
    workspaceId,
    orderId: order._id,
    type,
    fromStatus: order.status,
    toStatus: order.status,
    actorId: actor?.id ? new mongoose.Types.ObjectId(actor.id) : null,
    actorName: actor?.name || '',
    source,
    note,
    metadata: metadata ?? {},
  });
}

export function carrierStatusToShipmentStatus(status) {
  const map = {
    created: 'created',
    label_printed: 'label_printed',
    picked_up: 'picked_up',
    in_transit: 'in_transit',
    out_for_delivery: 'out_for_delivery',
    delivery_problem: 'delivery_problem',
    delivered: 'delivered',
    returned_to_sender: 'returned_to_sender',
    cancelled: 'cancelled',
  };
  return map[status] ?? null;
}

export async function createShipment(workspaceId, actor, role, { orderId, carrierId }) {
  const order = await Order.findOne({ _id: orderId, workspaceId, deletedAt: null }).exec();
  if (!order) throw ApiError.notFound('Order not found', 'NOT_FOUND');
  if (order.status !== 'ready_to_ship') {
    throw new ApiError(409, `Order in status '${order.status}' cannot be shipped`, 'INVALID_TRANSITION', [
      { field: 'status', message: "Shipment requires status 'ready_to_ship'" },
    ]);
  }
  const carrier = carrierId
    ? await Carrier.findOne({ _id: carrierId, workspaceId, deletedAt: null }).exec()
    : await getOrCreateMockCarrier(workspaceId);
  if (!carrier) throw ApiError.notFound('Carrier not found', 'NOT_FOUND');
  if (carrier.status !== 'active') {
    throw ApiError.unprocessable('Carrier is inactive', 'UNPROCESSABLE', [
      { field: 'carrierId', message: 'Carrier is inactive' },
    ]);
  }
  const adapter = buildCarrierAdapter(carrier.code, {}, carrier.config ?? {}, workspaceId);
  let created;
  try {
    created = await adapter.createShipment({
      order: order.toObject(),
      recipient: {
        name: `${order.customerSnapshot.firstName} ${order.customerSnapshot.lastName || ''}`.trim(),
        phone: order.customerSnapshot.phone,
        city: order.city,
        address: order.address,
      },
      codAmountMinor: order.codAmountMinor,
      currency: order.currency,
    });
  } catch (err) {
    throw new ApiError(502, `Carrier shipment creation failed: ${err.message}`, 'PROVIDER_ERROR');
  }
  const existingCount = await Shipment.countDocuments({ workspaceId, orderId: order._id });
  const shipmentNumber =
    existingCount === 0 ? `SHP-${order.orderNumber}` : `SHP-${order.orderNumber}-${existingCount + 1}`;
  const shipment = await Shipment.create({
    workspaceId,
    orderId: order._id,
    carrierId: carrier._id,
    shipmentNumber,
    trackingNumber: created.trackingNumber,
    externalShipmentId: created.externalShipmentId,
    status: created.status || 'created',
    codAmountMinor: order.codAmountMinor,
    currency: order.currency,
    shippingCostMinor: created.shippingCostMinor ?? 0,
    labelUrl: created.labelUrl ?? null,
    recipientSnapshot: {
      name: `${order.customerSnapshot.firstName} ${order.customerSnapshot.lastName || ''}`.trim(),
      phone: order.customerSnapshot.phone,
      city: order.city,
      address: order.address,
    },
  });
  const { order: shippedOrder } = await transitionOrder(
    workspaceId,
    actor,
    role,
    order._id,
    'shipped',
    `Shipment ${shipmentNumber} created via ${carrier.name}`,
    'system',
  );
  await Order.updateOne(
    { _id: order._id },
    { $set: { carrierId: carrier._id, outboundShippingCostMinor: shipment.shippingCostMinor } },
  );
  await writeShipmentEvent(workspaceId, shippedOrder, {
    type: 'shipment_created',
    actor,
    source: 'system',
    note: `Shipment ${shipmentNumber} created (tracking ${shipment.trackingNumber})`,
    metadata: { shipmentId: String(shipment._id), trackingNumber: shipment.trackingNumber },
  });
  await writeAudit({
    workspaceId,
    actor,
    action: 'shipment.created',
    entityType: 'Shipment',
    entityId: String(shipment._id),
    after: {
      orderId: String(order._id),
      orderNumber: order.orderNumber,
      trackingNumber: shipment.trackingNumber,
    },
  });
  const fresh = await Order.findById(order._id).lean();
  return { shipment: publicShipment(shipment, carrier.name), order: fresh };
}

export async function listShipments(workspaceId, query = {}) {
  const { page, limit, skip } = parsePagination(query);
  const filter = { workspaceId, deletedAt: null };
  if (query.status) filter.status = query.status;
  if (query.carrierId) filter.carrierId = query.carrierId;
  if (query.orderId) filter.orderId = query.orderId;
  // Date range on createdAt (§9.1 ?startDate&endDate; end day inclusive).
  // Unparseable dates are ignored — a bad filter must not 500 the list.
  const createdAt = {};
  const start = query.startDate ? new Date(`${query.startDate}T00:00:00.000Z`) : null;
  const end = query.endDate ? new Date(`${query.endDate}T23:59:59.999Z`) : null;
  if (start && !Number.isNaN(start.getTime())) createdAt.$gte = start;
  if (end && !Number.isNaN(end.getTime())) createdAt.$lte = end;
  if (Object.keys(createdAt).length > 0) filter.createdAt = createdAt;
  // Free-text search (§9.1 ?search): tracking / shipment number, or the
  // order number (resolved through the workspace's orders first).
  if (query.search) {
    const q = String(query.search).trim();
    const rx = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    const orders = await Order.find({ workspaceId, orderNumber: rx, deletedAt: null }).select('_id').lean();
    filter.$or = [
      { trackingNumber: rx },
      { shipmentNumber: rx },
      { orderId: { $in: orders.map((o) => o._id) } },
    ];
  }
  const [items, total] = await Promise.all([
    Shipment.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    Shipment.countDocuments(filter),
  ]);
  const carrierIds = [...new Set(items.map((s) => String(s.carrierId)))];
  const carriers = await Carrier.find({ _id: { $in: carrierIds } })
    .select('_id name')
    .lean();
  const nameById = new Map(carriers.map((c) => [String(c._id), c.name]));
  const orders = await Order.find({ _id: { $in: items.map((s) => s.orderId) } })
    .select('_id orderNumber')
    .lean();
  const numberById = new Map(orders.map((o) => [String(o._id), o.orderNumber]));
  return {
    shipments: items.map((s) =>
      publicShipment(
        { ...s, orderNumber: numberById.get(String(s.orderId)) ?? null },
        nameById.get(String(s.carrierId)),
      ),
    ),
    meta: buildMeta({ page, limit, total }),
  };
}

export async function getShipment(workspaceId, id) {
  const shipment = await Shipment.findOne({ _id: id, workspaceId, deletedAt: null }).lean();
  if (!shipment) throw ApiError.notFound('Shipment not found', 'NOT_FOUND');
  const carrier = await Carrier.findById(shipment.carrierId).select('name').lean();
  const order = await Order.findById(shipment.orderId).select('orderNumber').lean();
  return {
    shipment: publicShipment({ ...shipment, orderNumber: order?.orderNumber ?? null }, carrier?.name ?? null),
    events: await getShipmentEvents(workspaceId, shipment),
  };
}

/** Tracking timeline for GET /shipments/:id (§9.1 `{ shipment, events }`):
 * the shipment_created / shipment_updated OrderEvents for this shipment,
 * oldest first. The label is the event's own note (e.g. the carrier
 * status line); `status` is the carrier status parsed from it when present. */
export async function getShipmentEvents(workspaceId, shipment) {
  const rows = await OrderEvent.find({
    workspaceId,
    orderId: shipment.orderId,
    type: { $in: ['shipment_created', 'shipment_updated'] },
    'metadata.shipmentId': String(shipment._id),
  })
    .sort({ createdAt: 1 })
    .lean();
  return rows.map((e) => {
    const statusMatch = String(e.note || '').match(/Carrier status: ([a-z_]+)/);
    return {
      id: String(e._id),
      type: e.type,
      status: statusMatch ? statusMatch[1] : e.type === 'shipment_created' ? 'created' : null,
      label: e.note || e.type,
      at: e.createdAt,
    };
  });
}

export async function getShipmentByTracking(workspaceId, trackingNumber) {
  const shipment = await Shipment.findOne({ workspaceId, trackingNumber, deletedAt: null }).lean();
  if (!shipment) throw ApiError.notFound('Shipment not found', 'NOT_FOUND');
  const carrier = await Carrier.findById(shipment.carrierId).select('name').lean();
  const order = await Order.findById(shipment.orderId).select('orderNumber').lean();
  return {
    shipment: publicShipment({ ...shipment, orderNumber: order?.orderNumber ?? null }, carrier?.name ?? null),
    events: await getShipmentEvents(workspaceId, shipment),
  };
}

export async function cancelShipment(workspaceId, actor, role, id, reason = '') {
  const shipment = await Shipment.findOne({ _id: id, workspaceId, deletedAt: null }).exec();
  if (!shipment) throw ApiError.notFound('Shipment not found', 'NOT_FOUND');
  if (shipment.status === 'cancelled') {
    throw ApiError.conflict('Shipment is already cancelled', 'CONFLICT');
  }
  if (shipment.status === 'delivered') {
    throw ApiError.conflict('A delivered shipment cannot be cancelled', 'CONFLICT');
  }
  const carrier = await Carrier.findById(shipment.carrierId).exec();
  const adapter = buildCarrierAdapter(carrier?.code || 'mock', {}, carrier?.config ?? {}, workspaceId);
  try {
    await adapter.cancelShipment({
      externalShipmentId: shipment.externalShipmentId,
      trackingNumber: shipment.trackingNumber,
    });
  } catch (err) {
    throw new ApiError(502, `Carrier cancellation failed: ${err.message}`, 'PROVIDER_ERROR');
  }
  shipment.status = 'cancelled';
  shipment.cancelledAt = new Date();
  await shipment.save();
  const order = await Order.findOne({ _id: shipment.orderId, workspaceId, deletedAt: null }).exec();
  if (order && ['shipped', 'in_transit', 'delivery_problem'].includes(order.status)) {
    // No bare shipped/in_transit → ready_to_ship transition exists; a
    // cancellation is a reversal, recorded with a shipment_updated event
    // (see the module header).
    order.status = 'ready_to_ship';
    order.shippingStatus = 'ready';
    order.shippedAt = null;
    await order.save();
    await writeShipmentEvent(workspaceId, order, {
      type: 'shipment_updated',
      actor,
      source: 'system',
      note: `Shipment ${shipment.shipmentNumber} cancelled${reason ? `: ${reason}` : ''} — order back to ready_to_ship`,
      metadata: { shipmentId: String(shipment._id), trackingNumber: shipment.trackingNumber },
    });
  }
  await writeAudit({
    workspaceId,
    actor,
    action: 'shipment.cancelled',
    entityType: 'Shipment',
    entityId: String(shipment._id),
    after: { orderId: String(shipment.orderId), reason },
  });
  return { shipment: publicShipment(shipment, carrier?.name ?? null), order };
}

/**
 * Apply a carrier status to a shipment + its order. Used by the manual
 * sync endpoint and by carrier webhooks (source differs). Returns
 * { shipment, order, changed } — `changed` is false when the shipment
 * already had that status (idempotent re-application).
 */
export async function applyCarrierStatus(
  workspaceId,
  shipment,
  carrierStatus,
  { actor = null, source = 'system', eventId = null } = {},
) {
  const target = carrierStatusToShipmentStatus(carrierStatus);
  if (!target)
    return { shipment, order: null, changed: false, reason: `Unknown carrier status: ${carrierStatus}` };
  const order = await Order.findOne({ _id: shipment.orderId, workspaceId, deletedAt: null }).exec();
  if (!order) return { shipment, order: null, changed: false, reason: 'Order not found' };
  const alreadyThere = shipment.status === target;
  if (!alreadyThere) {
    shipment.status = target;
    shipment.lastTrackingAt = new Date();
    shipment.lastTrackingRaw = { status: target, eventId, at: new Date().toISOString() };
    if (target === 'delivered') shipment.deliveredAt = new Date();
    if (target === 'cancelled') shipment.cancelledAt = new Date();
    await shipment.save();
  }
  // Order-level mapping — only through the allowed transition map.
  // delivered / in_transit / delivery_problem are order transitions;
  // returned_to_sender / cancelled update shippingStatus + event only.
  let orderChanged = false;
  if (target === 'delivered' && canTransition(order.status, 'delivered')) {
    await transitionOrder(
      workspaceId,
      actor,
      actor?.role || 'owner',
      order._id,
      'delivered',
      `Carrier confirmed delivery (${shipment.trackingNumber})`,
      source,
    );
    orderChanged = true;
  } else if (target === 'in_transit' && canTransition(order.status, 'in_transit')) {
    await transitionOrder(
      workspaceId,
      actor,
      actor?.role || 'owner',
      order._id,
      'in_transit',
      `Carrier: in transit (${shipment.trackingNumber})`,
      source,
    );
    orderChanged = true;
  } else if (target === 'delivery_problem' && canTransition(order.status, 'delivery_problem')) {
    await transitionOrder(
      workspaceId,
      actor,
      actor?.role || 'owner',
      order._id,
      'delivery_problem',
      `Carrier reported a delivery problem (${shipment.trackingNumber})`,
      source,
    );
    orderChanged = true;
  } else if (['returned_to_sender', 'cancelled', 'out_for_delivery', 'picked_up'].includes(target)) {
    const shippingMap = {
      returned_to_sender: 'returned_to_sender',
      cancelled: 'cancelled',
      out_for_delivery: 'out_for_delivery',
      picked_up: 'shipped',
    };
    if (order.shippingStatus !== shippingMap[target]) {
      order.shippingStatus = shippingMap[target];
      await order.save();
      orderChanged = true;
    }
  }
  if (!alreadyThere || orderChanged) {
    const freshOrder = await Order.findOne({ _id: shipment.orderId, workspaceId }).exec();
    await writeShipmentEvent(workspaceId, freshOrder || order, {
      type: 'shipment_updated',
      actor,
      source,
      note: `Carrier status: ${target} (${shipment.trackingNumber})`,
      metadata: { shipmentId: String(shipment._id), trackingNumber: shipment.trackingNumber, eventId },
    });
  }
  return { shipment, order, changed: !alreadyThere || orderChanged };
}

export async function syncShipment(workspaceId, shipmentId, actor = null) {
  const shipment = await Shipment.findOne({ _id: shipmentId, workspaceId, deletedAt: null }).exec();
  if (!shipment) throw ApiError.notFound('Shipment not found', 'NOT_FOUND');
  const carrier = await Carrier.findById(shipment.carrierId).exec();
  const adapter = buildCarrierAdapter(carrier?.code || 'mock', {}, carrier?.config ?? {}, workspaceId);
  let tracking;
  try {
    tracking = await adapter.trackShipment({ trackingNumber: shipment.trackingNumber });
  } catch (err) {
    throw new ApiError(502, `Carrier tracking failed: ${err.message}`, 'PROVIDER_ERROR');
  }
  const result = await applyCarrierStatus(workspaceId, shipment, tracking.status, {
    actor,
    source: 'system',
    eventId: null,
  });
  await writeAudit({
    workspaceId,
    actor,
    action: 'shipment.synced',
    entityType: 'Shipment',
    entityId: String(shipment._id),
    after: { status: result.shipment.status },
  });
  return publicShipment(result.shipment, carrier?.name ?? null);
}

export default {
  publicShipment,
  createShipment,
  listShipments,
  getShipment,
  getShipmentEvents,
  getShipmentByTracking,
  cancelShipment,
  applyCarrierStatus,
  syncShipment,
};
