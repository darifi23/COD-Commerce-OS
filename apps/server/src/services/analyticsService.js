// Dashboard + analytics service — API docs §11.
// All figures are computed from real backend data (orders, profit report,
// reconciliation, customers, payouts, stock). An empty workspace returns
// empty series / zero KPIs, never invented numbers.
//
// Definitions (normative for these endpoints):
//  - Period: order `createdAt` (profit report and reconciliation use the
//    same period definition, so the numbers reconcile across pages).
//    Default period is the last 30 days when no dates are given.
//  - realisedProfit = settled-basis net profit (profit on COD actually
//    collected — profit report `breakdown.settledNetProfit`).
//  - expectedProfit = delivered-but-unsettled profit
//    (`breakdown.expectedProfit` = netProfit − settledNetProfit).
//  - deliveredProfit / netProfit = delivered-basis net profit.
//  - Series buckets are by order `createdAt`; a bucket with no orders is
//    still returned with zeros so charts stay continuous.
//  - Revenue-series `netProfit` is the sum of per-order net profit in the
//    bucket. Workspace-level fee/other expenses that are not attributable
//    to a single order are excluded from the series (they are included in
//    the aggregate profit report's netProfit, which is authoritative).
//  - Analytics orders series counts orders by CURRENT status within their
//    creation bucket; `shipped` counts shipped + in_transit +
//    delivery_problem (in flight).
//  - Roles: FINANCE_READ (Owner/Admin/Manager/Viewer). Operator has no
//    finance access — same gate as every other finance read. The API doc
//    §11 says "Member" for the dashboard and "Manager+" for analytics;
//    the implemented gate is FINANCE_READ (see API docs §11, Phase 3 note).
import mongoose from 'mongoose';
import { ApiError } from '../../../../packages/shared/src/errors.js';
import Order from '../models/Order.js';
import Customer from '../models/Customer.js';
import CarrierPayout from '../models/CarrierPayout.js';
import { computeProfitReport, groupProfitRows } from './profitService.js';
import { getReconciliationSummary, getReconciliationExceptions } from './financeService.js';
import { listLowStock } from './productsService.js';

const MAX_RANGE_DAYS = 366;
const DAY_MS = 24 * 60 * 60 * 1000;

function parseDate(value, field) {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) {
    throw ApiError.badRequest(`Invalid ${field}: ${value}`, 'VALIDATION_ERROR', [
      { field, message: `Invalid date: ${value}` },
    ]);
  }
  return d;
}

/**
 * Resolve the report period. Bare YYYY-MM-DD dates are calendar days in
 * Africa/Casablanca terms approximated as UTC days (the same convention
 * profitService uses: end date inclusive to 23:59:59.999 UTC).
 * Defaults to the last 30 days (today + 29 days back).
 */
export function resolvePeriod(filters = {}) {
  const now = new Date();
  const defaultEnd = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 23, 59, 59, 999),
  );
  const defaultStart = new Date(defaultEnd.getTime() - 29 * DAY_MS);
  defaultStart.setUTCHours(0, 0, 0, 0);
  let start = defaultStart;
  let end = defaultEnd;
  if (filters.startDate) {
    start = parseDate(filters.startDate, 'startDate');
    start.setUTCHours(0, 0, 0, 0);
  }
  if (filters.endDate) {
    end = parseDate(filters.endDate, 'endDate');
    if (/^\d{4}-\d{2}-\d{2}$/.test(filters.endDate)) end.setUTCHours(23, 59, 59, 999);
  }
  if (start > end) {
    throw ApiError.badRequest('startDate must be on or before endDate', 'VALIDATION_ERROR', [
      { field: 'startDate', message: 'startDate must be on or before endDate' },
    ]);
  }
  if (end.getTime() - start.getTime() > MAX_RANGE_DAYS * DAY_MS) {
    throw ApiError.badRequest(`Date range must be at most ${MAX_RANGE_DAYS} days`, 'VALIDATION_ERROR', [
      { field: 'endDate', message: `Date range must be at most ${MAX_RANGE_DAYS} days` },
    ]);
  }
  return {
    start,
    end,
    startDate: start.toISOString().slice(0, 10),
    endDate: end.toISOString().slice(0, 10),
    timezone: 'Africa/Casablanca',
  };
}

function orderDateFilter(period) {
  return { createdAt: { $gte: period.start, $lte: period.end } };
}

function applyOrderFilters(filter, filters = {}) {
  if (filters.storeId) filter.storeId = filters.storeId;
  if (filters.city) filter.city = filters.city;
  if (filters.carrierId) filter.carrierId = filters.carrierId;
  return filter;
}

function bucketStart(date, groupBy) {
  const d = new Date(date);
  d.setUTCHours(0, 0, 0, 0);
  if (groupBy === 'month') d.setUTCDate(1);
  if (groupBy === 'week') {
    // ISO week: buckets start on Monday.
    const day = d.getUTCDay(); // 0 = Sunday
    const diff = (day + 6) % 7;
    d.setUTCDate(d.getUTCDate() - diff);
  }
  return d;
}

function bucketKey(date, groupBy) {
  return bucketStart(date, groupBy).toISOString().slice(0, 10);
}

function iterBuckets(period, groupBy) {
  const buckets = [];
  let cursor = bucketStart(period.start, groupBy);
  const last = bucketStart(period.end, groupBy);
  while (cursor <= last) {
    buckets.push(new Date(cursor));
    if (groupBy === 'month') cursor.setUTCMonth(cursor.getUTCMonth() + 1);
    else if (groupBy === 'week') cursor.setUTCDate(cursor.getUTCDate() + 7);
    else cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return buckets;
}

function roundRate(value) {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  return Math.round(value * 10000) / 10000;
}

function round1dp(value) {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  return Math.round(value * 10) / 10;
}

async function carrierNameById(workspaceId) {
  const payouts = await CarrierPayout.find({ workspaceId }).select('carrierName carrierId').lean();
  const map = new Map();
  for (const p of payouts) {
    if (p.carrierId && !map.has(String(p.carrierId))) map.set(String(p.carrierId), p.carrierName);
  }
  return map;
}

// ---- Dashboard overview (§11) ----

export async function getDashboardOverview(workspaceId, filters = {}) {
  const period = resolvePeriod(filters);
  const range = { startDate: period.startDate, endDate: period.endDate };
  const [report, recon] = await Promise.all([
    computeProfitReport(workspaceId, range),
    getReconciliationSummary(workspaceId, range),
  ]);

  // Aggregate pipelines do NOT cast a string workspaceId to ObjectId
  // (find() does) — convert explicitly or every $match misses.
  const workspaceObjectId = new mongoose.Types.ObjectId(workspaceId);
  const funnelAgg = await Order.aggregate([
    { $match: { workspaceId: workspaceObjectId, deletedAt: null, ...orderDateFilter(period) } },
    { $group: { _id: '$status', count: { $sum: 1 } } },
  ]);
  const funnel = {
    new: 0,
    pending_confirmation: 0,
    confirmed: 0,
    ready_to_ship: 0,
    shipped: 0,
    in_transit: 0,
    delivery_problem: 0,
    delivered: 0,
    returned: 0,
    cancelled: 0,
    no_answer: 0,
  };
  for (const row of funnelAgg) {
    if (Object.prototype.hasOwnProperty.call(funnel, row._id)) funnel[row._id] = row.count;
  }

  const revenue = await getAnalyticsRevenue(workspaceId, { ...range, groupBy: 'day' }, report);
  // Phase 6.2: group the ONE shared report instead of recomputing it
  // per dimension (was: 1 report for the KPIs + 1 for the revenue series
  // + 3 for the dimensions = 5 full order loads per dashboard call).
  const topProducts = groupProfitRows(report.orders, 'product')
    .sort((a, b) => (b.deliveredRevenue ?? 0) - (a.deliveredRevenue ?? 0))
    .slice(0, 5);
  const byCity = groupProfitRows(report.orders, 'city');
  const byCarrier = groupProfitRows(report.orders, 'carrier', await carrierNameById(workspaceId));

  const confirmationQueue = await Order.countDocuments({
    workspaceId,
    deletedAt: null,
    status: { $in: ['new', 'pending_confirmation'] },
  });
  const oldestQueued = await Order.findOne({
    workspaceId,
    deletedAt: null,
    status: { $in: ['new', 'pending_confirmation'] },
  })
    .sort({ createdAt: 1 })
    .select('createdAt')
    .lean();
  const exceptions = await getReconciliationExceptions(workspaceId, { page: '1', limit: '1' });
  const lowStock = await listLowStock(workspaceId, { page: 1, limit: 1 });

  const deliveredRevenue = report.revenue.delivered;
  const settledRevenue = report.revenue.settled;
  return {
    period,
    currency: 'MAD',
    hasData: report.totalOrders > 0,
    kpis: {
      // Field names the Dashboard page expects (data.kpis.*).
      realisedProfit: report.breakdown.settledNetProfit,
      expectedProfit: report.breakdown.expectedProfit,
      outstandingCod: recon.outstandingMinor,
      overdueCod: recon.overdueMinor,
      // Aliases / extra KPIs (same figures, explicit names).
      deliveredProfit: report.profit.netProfit,
      netProfit: report.profit.netProfit,
      settledNetProfit: report.breakdown.settledNetProfit,
      deliveredRevenue,
      settledRevenue,
      expectedRevenue: report.revenue.expected,
      deliveredOrders: report.deliveredOrders,
      returnedOrders: report.returnedOrders,
      cancelledOrders: report.cancelledOrders,
      totalOrders: report.totalOrders,
      returnRate: roundRate(report.returnRate),
      collectionRate: deliveredRevenue > 0 ? roundRate(settledRevenue / deliveredRevenue) : null,
      netMargin: roundRate(report.profit.netMargin),
      costPerDelivered: report.perOrder.costPerDelivered,
      avgNetProfitPerDelivered: report.perOrder.avgNetProfitPerDelivered,
    },
    funnel,
    series: revenue.series,
    topProducts,
    byCity,
    byCarrier,
    queues: {
      confirmationQueue,
      confirmationQueueOldestCreatedAt: oldestQueued?.createdAt ?? null,
      confirmationQueueOldestAgeDays:
        oldestQueued?.createdAt !== null && oldestQueued?.createdAt !== undefined
          ? round1dp((Date.now() - new Date(oldestQueued.createdAt).getTime()) / DAY_MS)
          : null,
      reconciliationExceptions: exceptions.meta?.total ?? 0,
      lowStockCount: lowStock.meta?.total ?? 0,
    },
  };
}

// ---- Analytics: orders (§11) ----

export async function getAnalyticsOrders(workspaceId, filters = {}) {
  const period = resolvePeriod(filters);
  const groupBy = filters.groupBy ?? 'day';
  const filter = applyOrderFilters({ workspaceId, deletedAt: null, ...orderDateFilter(period) }, filters);
  const orders = await Order.find(filter).select('status createdAt').lean();
  const buckets = new Map(
    iterBuckets(period, groupBy).map((d) => [
      d.toISOString().slice(0, 10),
      {
        date: d.toISOString().slice(0, 10),
        created: 0,
        new: 0,
        pendingConfirmation: 0,
        confirmed: 0,
        shipped: 0,
        delivered: 0,
        returned: 0,
        cancelled: 0,
        noAnswer: 0,
      },
    ]),
  );
  const totals = { created: 0, delivered: 0, returned: 0, cancelled: 0 };
  for (const o of orders) {
    const key = bucketKey(o.createdAt, groupBy);
    const b = buckets.get(key);
    if (!b) continue;
    b.created += 1;
    totals.created += 1;
    switch (o.status) {
      case 'new':
        b.new += 1;
        break;
      case 'pending_confirmation':
        b.pendingConfirmation += 1;
        break;
      case 'confirmed':
        b.confirmed += 1;
        break;
      case 'shipped':
      case 'in_transit':
      case 'delivery_problem':
        b.shipped += 1;
        break;
      case 'delivered':
        b.delivered += 1;
        totals.delivered += 1;
        break;
      case 'returned':
        b.returned += 1;
        totals.returned += 1;
        break;
      case 'cancelled':
        b.cancelled += 1;
        totals.cancelled += 1;
        break;
      case 'no_answer':
        b.noAnswer += 1;
        break;
      default:
        break;
    }
  }
  return {
    period,
    groupBy,
    series: [...buckets.values()],
    totals,
  };
}

// ---- Analytics: revenue (§11) ----

export async function getAnalyticsRevenue(workspaceId, filters = {}, precomputedReport = null) {
  const period = resolvePeriod(filters);
  const groupBy = filters.groupBy ?? 'day';
  const basis = filters.basis ?? 'delivered';
  const range = { startDate: period.startDate, endDate: period.endDate };
  const report =
    precomputedReport ??
    (await computeProfitReport(workspaceId, {
      ...range,
      ...(filters.storeId ? { storeId: filters.storeId } : {}),
      ...(filters.city ? { city: filters.city } : {}),
      ...(filters.carrierId ? { carrierId: filters.carrierId } : {}),
    }));
  const orderFilter = applyOrderFilters(
    { workspaceId, deletedAt: null, ...orderDateFilter(period) },
    filters,
  );
  const orders = await Order.find(orderFilter)
    .select('_id createdAt status deliveredCodMinor settledMinor')
    .lean();
  const orderById = new Map(orders.map((o) => [String(o._id), o]));
  const buckets = new Map(
    iterBuckets(period, groupBy).map((d) => [
      d.toISOString().slice(0, 10),
      {
        date: d.toISOString().slice(0, 10),
        deliveredRevenue: 0,
        settledRevenue: 0,
        expectedRevenue: 0,
        netProfit: 0,
      },
    ]),
  );
  for (const row of report.orders) {
    const order = orderById.get(String(row.orderId));
    if (!order) continue;
    const b = buckets.get(bucketKey(order.createdAt, groupBy));
    if (!b) continue;
    const settled = row.status === 'delivered' ? (order.settledMinor ?? 0) : 0;
    b.deliveredRevenue += row.revenue;
    b.settledRevenue += settled;
    b.expectedRevenue += row.revenue - settled;
    b.netProfit += row.netProfit;
  }
  const series = [...buckets.values()];
  const totals = {
    deliveredRevenue: series.reduce((s, b) => s + b.deliveredRevenue, 0),
    settledRevenue: series.reduce((s, b) => s + b.settledRevenue, 0),
    expectedRevenue: series.reduce((s, b) => s + b.expectedRevenue, 0),
    netProfit: series.reduce((s, b) => s + b.netProfit, 0),
  };
  return {
    period,
    groupBy,
    basis,
    currency: 'MAD',
    series,
    totals,
    reportNetProfit: report.profit.netProfit,
    note: 'Series netProfit sums per-order net profit; workspace-level fee/other expenses not attributable to one order are excluded from the series. The aggregate profit report netProfit is authoritative.',
  };
}

// ---- Analytics: delivery performance (§11) ----

export async function getDeliveryPerformance(workspaceId, filters = {}) {
  const period = resolvePeriod(filters);
  const range = { startDate: period.startDate, endDate: period.endDate };
  const [report, nameByCarrierId] = await Promise.all([
    computeProfitReport(workspaceId, range),
    carrierNameById(workspaceId),
  ]);
  const orders = await Order.find({ workspaceId, deletedAt: null, ...orderDateFilter(period) })
    .select('status city carrierId createdAt deliveredAt')
    .lean();

  const daysToDeliver = (o) =>
    o.deliveredAt && o.createdAt
      ? (new Date(o.deliveredAt).getTime() - new Date(o.createdAt).getTime()) / DAY_MS
      : null;
  const delivered = orders.filter((o) => o.status === 'delivered');
  const timed = delivered.map(daysToDeliver).filter((d) => d !== null);
  const avgDaysToDeliver =
    timed.length > 0 ? round1dp(timed.reduce((s, d) => s + d, 0) / timed.length) : null;

  const groupStats = (keyFn) => {
    const map = new Map();
    for (const o of orders) {
      const key = keyFn(o);
      if (!map.has(key)) map.set(key, { totalOrders: 0, deliveredOrders: 0, returnedOrders: 0, days: [] });
      const g = map.get(key);
      g.totalOrders += 1;
      if (o.status === 'delivered') {
        g.deliveredOrders += 1;
        const d = daysToDeliver(o);
        if (d !== null) g.days.push(d);
      }
      if (o.status === 'returned') g.returnedOrders += 1;
    }
    return map;
  };
  const cityStats = groupStats((o) => o.city || 'Unknown');
  const carrierStats = groupStats((o) => (o.carrierId ? String(o.carrierId) : 'unassigned'));

  const enrich = (rows, stats, keyField, nameFn) =>
    rows.map((r) => {
      const statsKey =
        keyField === 'city' ? r.city : r.carrierId === null ? 'unassigned' : String(r.carrierId);
      const s = stats.get(statsKey) ?? { totalOrders: 0, deliveredOrders: 0, returnedOrders: 0, days: [] };
      return {
        ...r,
        name: nameFn(r),
        totalOrders: s.totalOrders,
        deliveryRate: s.totalOrders > 0 ? roundRate(s.deliveredOrders / s.totalOrders) : null,
        avgDaysToDeliver:
          s.days.length > 0 ? round1dp(s.days.reduce((a, d) => a + d, 0) / s.days.length) : null,
      };
    });
  // Phase 6.2: group the report already computed above instead of
  // recomputing it once per dimension via profitByDimension.
  const byCity = enrich(groupProfitRows(report.orders, 'city'), cityStats, 'city', (r) => r.city);
  const byCarrier = enrich(
    groupProfitRows(report.orders, 'carrier', nameByCarrierId),
    carrierStats,
    'carrierId',
    (r) => (r.carrierId ? (nameByCarrierId.get(String(r.carrierId)) ?? String(r.carrierId)) : null),
  );

  return {
    period,
    currency: 'MAD',
    avgDaysToDeliver,
    deliveredOrders: delivered.length,
    totalOrders: orders.length,
    deliveryRate: orders.length > 0 ? roundRate(delivered.length / orders.length) : null,
    returnRate: roundRate(report.returnRate),
    byCity,
    byCarrier,
  };
}

// ---- Analytics: customers (§11) ----

export async function getAnalyticsCustomers(workspaceId, filters = {}) {
  const period = resolvePeriod(filters);
  const orders = await Order.find({ workspaceId, deletedAt: null, ...orderDateFilter(period) })
    .select('customerId status deliveredCodMinor createdAt')
    .lean();
  const byCustomer = new Map();
  for (const o of orders) {
    const key = String(o.customerId);
    if (!byCustomer.has(key)) {
      byCustomer.set(key, {
        customerId: key,
        totalOrders: 0,
        deliveredOrders: 0,
        returnedOrders: 0,
        cancelledOrders: 0,
        deliveredRevenue: 0,
        firstOrderAt: o.createdAt,
        lastOrderAt: o.createdAt,
      });
    }
    const g = byCustomer.get(key);
    g.totalOrders += 1;
    if (o.status === 'delivered') {
      g.deliveredOrders += 1;
      g.deliveredRevenue += o.deliveredCodMinor ?? 0;
    }
    if (o.status === 'returned') g.returnedOrders += 1;
    if (o.status === 'cancelled') g.cancelledOrders += 1;
    if (new Date(o.createdAt) < new Date(g.firstOrderAt)) g.firstOrderAt = o.createdAt;
    if (new Date(o.createdAt) > new Date(g.lastOrderAt)) g.lastOrderAt = o.createdAt;
  }
  const customers = await Customer.find({ workspaceId, _id: { $in: [...byCustomer.keys()] } })
    .select('firstName lastName phone city')
    .lean();
  const customerById = new Map(customers.map((c) => [String(c._id), c]));
  const rows = [...byCustomer.values()]
    .map((g) => {
      const c = customerById.get(g.customerId);
      return {
        customerId: g.customerId,
        name: c ? `${c.firstName || ''} ${c.lastName || ''}`.trim() || null : null,
        phone: c?.phone ?? null,
        city: c?.city ?? null,
        totalOrders: g.totalOrders,
        deliveredOrders: g.deliveredOrders,
        returnedOrders: g.returnedOrders,
        cancelledOrders: g.cancelledOrders,
        deliveredRevenue: g.deliveredRevenue,
        returnRate:
          g.deliveredOrders + g.returnedOrders > 0
            ? roundRate(g.returnedOrders / (g.deliveredOrders + g.returnedOrders))
            : 0,
        firstOrderAt: g.firstOrderAt,
        lastOrderAt: g.lastOrderAt,
      };
    })
    .sort((a, b) => b.deliveredRevenue - a.deliveredRevenue || b.totalOrders - a.totalOrders);
  const totalCustomers = rows.length;
  const repeatCustomers = rows.filter((r) => r.totalOrders >= 2).length;
  return {
    period,
    currency: 'MAD',
    totalCustomers,
    repeatCustomers,
    repeatRate: totalCustomers > 0 ? roundRate(repeatCustomers / totalCustomers) : null,
    topCustomers: rows.slice(0, 10),
  };
}

// ---- Carriers (§9.1, Phase 3 shape) ----
// There is no Carrier model in Phase 3: carrier names come from
// CarrierPayout.carrierName, and order carrierIds (ObjectIds with no
// name) come from Orders. A carrier known only by name has
// `carrierId: null` and `id: "name:<carrierName>"`; a carrier known
// only by an order carrierId has `name: null`. Callers must not send
// the `id` back as a payout `carrierId` — send `carrierId` only when
// it is set, and always send `carrierName`.
export async function listCarriers(workspaceId) {
  const payouts = await CarrierPayout.find({ workspaceId }).select('carrierName carrierId').lean();
  const orderCarriers = await Order.aggregate([
    {
      $match: {
        workspaceId: new mongoose.Types.ObjectId(workspaceId),
        deletedAt: null,
        carrierId: { $ne: null },
      },
    },
    { $group: { _id: '$carrierId', orderCount: { $sum: 1 } } },
  ]);
  const byKey = new Map();
  for (const p of payouts) {
    const key = `name:${p.carrierName}`;
    if (!byKey.has(key)) {
      byKey.set(key, {
        id: p.carrierId ? String(p.carrierId) : key,
        name: p.carrierName,
        carrierId: p.carrierId ? String(p.carrierId) : null,
        carrierName: p.carrierName,
        source: 'payout',
        orderCount: 0,
        payoutCount: 0,
      });
    }
    byKey.get(key).payoutCount += 1;
  }
  for (const row of orderCarriers) {
    const carrierId = String(row._id);
    const existing = [...byKey.values()].find((c) => c.carrierId === carrierId);
    if (existing) {
      existing.orderCount += row.orderCount;
    } else {
      byKey.set(`id:${carrierId}`, {
        id: carrierId,
        name: null,
        carrierId,
        carrierName: null,
        source: 'order',
        orderCount: row.orderCount,
        payoutCount: 0,
      });
    }
  }
  const carriers = [...byKey.values()].sort((a, b) =>
    (a.name ?? a.carrierId ?? '').localeCompare(b.name ?? b.carrierId ?? ''),
  );
  return { carriers };
}

export default {
  resolvePeriod,
  getDashboardOverview,
  getAnalyticsOrders,
  getAnalyticsRevenue,
  getDeliveryPerformance,
  getAnalyticsCustomers,
  listCarriers,
};
