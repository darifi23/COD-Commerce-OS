// Profit engine — DATABASE_SCHEMA.md §7.3 / §18.1, TESTING_STRATEGY.md §Money.
// The single implementation of per-order and aggregate profit
// (financeService re-exports computeOrderProfit for the §18.1 name).
//
// Money rules (normative):
//  - Integer centimes everywhere; half-up rounding per line, then summed.
//  - Revenue = deliveredCodMinor, delivered orders only; 0 otherwise.
//  - grossProfit = revenue − productCost − packaging − outboundShipping
//    − returnShipping (ARCH §7.3).
//  - netProfit = gross − allocatedAds − fees − otherExpenses.
//  - Every figure carries its full breakdown; a bare total is never returned.
//
// Returned-order rule (TESTING_STRATEGY fixture is normative here):
//  - A returned order contributes 0 revenue and is excluded from delivered
//    revenue entirely. Its product cost IS counted once as a sunk cost in
//    aggregate costs (the goods were bought and shipped; the fixture's
//    product cost of 27,000 = 3 × 9,000 includes returned #1003), its
//    outbound shipping and packaging are counted once, and its return
//    shipping is counted exactly once. It absorbs 0 ad cost under
//    per_delivered / revenue_based modes. Nothing is counted twice.
//  - This conflicts with the API docs §10.6 note ("returned orders appear
//    only in costs.returnShippingCost") — the hand-computed fixture wins;
//    see the Phase 3 delivery report.
//  - Cancelled orders contribute 0 revenue and 0 cost, except an ad share
//    under per_order mode only (API docs §10.6).
//
// Ad-allocation remainder rule (Phase 3 brief + API docs §10.6): remainder
// centimes go to the LARGEST order in the set (largest totalMinor; ties:
// earliest createdAt, then smallest _id), so allocated sums exactly equal
// total spend. This differs from SYSTEM_ARCHITECTURE §7.2 (remainder to the
// earliest order) — see the Phase 3 delivery report.
import { roundHalfUp, allocateProportional, allocateEqual } from '../../../../packages/shared/src/money.js';
import Order from '../models/Order.js';
import Expense from '../models/Expense.js';
import CarrierPayout from '../models/CarrierPayout.js';
import Workspace from '../models/Workspace.js';
import { ApiError } from '../../../../packages/shared/src/errors.js';

export const AD_ALLOCATION_MODES = Object.freeze([
  'per_order',
  'per_delivered_order',
  'revenue_based',
  'manual',
]);

const SHIPPED_STATUSES = ['shipped', 'in_transit', 'delivery_problem', 'delivered', 'returned'];

export function normalizeAllocationMode(mode) {
  if (!mode) return null;
  if (mode === 'per_delivered') return 'per_delivered_order';
  if (!AD_ALLOCATION_MODES.includes(mode)) {
    throw ApiError.badRequest(`Unknown ad allocation mode: ${mode}`, 'VALIDATION_ERROR', [
      { field: 'adAllocationMode', message: `Must be one of ${AD_ALLOCATION_MODES.join(', ')}` },
    ]);
  }
  return mode;
}

/** Largest-first deterministic order: totalMinor desc, createdAt asc, _id asc. */
export function sortLargestFirst(orders) {
  return [...orders].sort((a, b) => {
    const ta = a.totalMinor ?? 0;
    const tb = b.totalMinor ?? 0;
    if (tb !== ta) return tb - ta;
    const ca = new Date(a.createdAt || 0).getTime();
    const cb = new Date(b.createdAt || 0).getTime();
    if (ca !== cb) return ca - cb;
    return String(a._id || a.id || '').localeCompare(String(b._id || b.id || ''));
  });
}

/**
 * Allocate `totalMinor` of ad spend across `orders`.
 * orders: [{ id, totalMinor, revenueMinor, status, createdAt }].
 * manualAllocations: Map(orderId → amountMinor) for mode 'manual'.
 * Returns { perOrder: Map(id → amountMinor), allocated, unallocated }.
 * Deterministic; allocated + unallocated === totalMinor always.
 */
export function allocateAdSpend({ orders, totalMinor, mode, manualAllocations = null }) {
  if (!Number.isInteger(totalMinor) || totalMinor < 0) {
    throw new Error('allocateAdSpend requires a non-negative integer total');
  }
  const perOrder = new Map(orders.map((o) => [String(o.id), 0]));
  if (totalMinor === 0 || orders.length === 0) {
    return { perOrder, allocated: 0, unallocated: totalMinor };
  }
  if (mode === 'manual') {
    let allocated = 0;
    if (manualAllocations) {
      for (const [orderId, amount] of manualAllocations.entries()) {
        if (perOrder.has(orderId) && Number.isInteger(amount) && amount > 0) {
          perOrder.set(orderId, perOrder.get(orderId) + amount);
          allocated += amount;
        }
      }
    }
    return { perOrder, allocated, unallocated: totalMinor - allocated };
  }
  if (mode === 'per_order') {
    const sorted = sortLargestFirst(orders);
    const shares = allocateEqual(totalMinor, sorted.length);
    sorted.forEach((o, i) => perOrder.set(String(o.id), shares[i]));
    return { perOrder, allocated: totalMinor, unallocated: 0 };
  }
  const delivered = orders.filter((o) => o.status === 'delivered');
  if (mode === 'per_delivered_order') {
    if (delivered.length === 0) return { perOrder, allocated: 0, unallocated: totalMinor };
    const sorted = sortLargestFirst(delivered);
    const shares = allocateEqual(totalMinor, sorted.length);
    sorted.forEach((o, i) => perOrder.set(String(o.id), shares[i]));
    return { perOrder, allocated: totalMinor, unallocated: 0 };
  }
  if (mode === 'revenue_based') {
    const totalRevenue = delivered.reduce((s, o) => s + (o.revenueMinor ?? 0), 0);
    if (totalRevenue <= 0) return { perOrder, allocated: 0, unallocated: totalMinor };
    const sorted = sortLargestFirst(delivered);
    const shares = allocateProportional(
      totalMinor,
      sorted.map((o) => ({ weight: o.revenueMinor ?? 0 })),
    );
    sorted.forEach((o, i) => perOrder.set(String(o.id), shares[i]));
    return { perOrder, allocated: totalMinor, unallocated: 0 };
  }
  throw new Error(`Unknown ad allocation mode: ${mode}`);
}

/**
 * Effective per-order costs. Per-order snapshots win when set (> 0);
 * delivered / returned orders fall back to the workspace finance defaults
 * (a parcel that was shipped definitely incurred packaging + outbound
 * shipping). Cancelled / in-flight orders use snapshots only.
 */
export function effectiveOrderCosts(order, finance = {}) {
  const o = typeof order.toObject === 'function' ? order.toObject() : order;
  const packagingDefault = finance.packagingMinor ?? 500;
  const outboundDefault = finance.outboundShippingMinor ?? 2500;
  const returnDefault = finance.returnShippingMinor ?? 2500;
  const isDelivered = o.status === 'delivered';
  const isReturned = o.status === 'returned';
  const wasShipped = SHIPPED_STATUSES.includes(o.status);
  const revenue = isDelivered ? (o.deliveredCodMinor ?? 0) : 0;
  const productCost = isDelivered || isReturned ? (o.productCostMinor ?? 0) : 0;
  const packagingCost =
    isDelivered || isReturned
      ? (o.packagingCostMinor ?? 0) > 0
        ? o.packagingCostMinor
        : packagingDefault
      : (o.packagingCostMinor ?? 0);
  const outboundShippingCost =
    isDelivered || isReturned
      ? (o.outboundShippingCostMinor ?? 0) > 0
        ? o.outboundShippingCostMinor
        : outboundDefault
      : (o.outboundShippingCostMinor ?? 0);
  const returnShippingCost = isReturned
    ? (o.returnShippingCostMinor ?? 0) > 0
      ? o.returnShippingCostMinor
      : returnDefault
    : 0;
  const fees = isDelivered
    ? (finance.feeFlatMinor ?? 0) + roundHalfUp(revenue * (finance.feePercentageBps ?? 0), 10000)
    : 0;
  return { revenue, productCost, packagingCost, outboundShippingCost, returnShippingCost, fees, wasShipped };
}

/** Per-order profit with the full breakdown. Never a bare total. */
export function computeOrderProfit(order, { finance = {}, allocatedAdsMinor = 0 } = {}) {
  const o = typeof order.toObject === 'function' ? order.toObject() : order;
  const costs = effectiveOrderCosts(o, finance);
  const grossProfit =
    costs.revenue -
    costs.productCost -
    costs.packagingCost -
    costs.outboundShippingCost -
    costs.returnShippingCost;
  const netProfit = grossProfit - allocatedAdsMinor - costs.fees;
  return {
    orderId: String(o._id || o.id),
    orderNumber: o.orderNumber,
    status: o.status,
    paymentStatus: o.paymentStatus,
    city: o.city ?? null,
    storeId: o.storeId ? String(o.storeId) : null,
    carrierId: o.carrierId ? String(o.carrierId) : null,
    currency: o.currency ?? 'MAD',
    firstProductId: o.items?.[0]?.productId ? String(o.items[0].productId) : null,
    firstProductName: o.items?.[0]?.name ?? null,
    revenue: costs.revenue,
    deliveredCodMinor: costs.revenue,
    productCost: costs.productCost,
    packagingCost: costs.packagingCost,
    outboundShippingCost: costs.outboundShippingCost,
    returnShippingCost: costs.returnShippingCost,
    fees: costs.fees,
    allocatedAds: allocatedAdsMinor,
    grossProfit,
    netProfit,
  };
}

function dateRangeFilter(startDate, endDate) {
  if (!startDate && !endDate) return {};
  const range = {};
  if (startDate) range.$gte = new Date(startDate);
  if (endDate) {
    // End date is inclusive: a bare YYYY-MM-DD means the end of that day.
    const end = new Date(endDate);
    if (/^\d{4}-\d{2}-\d{2}$/.test(endDate)) end.setUTCHours(23, 59, 59, 999);
    range.$lte = end;
  }
  return range;
}

export async function loadFinanceSettings(workspaceId) {
  const ws = await Workspace.findById(workspaceId).select('settings').lean();
  const finance = ws?.settings?.finance ?? {};
  return {
    adsAllocation: ws?.settings?.adsAllocation ?? 'per_delivered_order',
    packagingMinor: finance.packagingMinor ?? 500,
    outboundShippingMinor: finance.outboundShippingMinor ?? 2500,
    returnShippingMinor: finance.returnShippingMinor ?? 2500,
    feeFlatMinor: finance.feeFlatMinor ?? 0,
    feePercentageBps: finance.feePercentageBps ?? 0,
  };
}

/**
 * Aggregate profit report. Orders are filtered by createdAt (the report
 * period); expenses by their business `date`. Basis is DELIVERED revenue
 * (TESTING_STRATEGY fixture: collected/delivered revenue 49,800, net 6,300);
 * settled revenue is reported separately and never mixed into profit.
 */
export async function computeProfitReport(workspaceId, filters = {}) {
  const settings = await loadFinanceSettings(workspaceId);
  const mode = normalizeAllocationMode(filters.adAllocationMode) || settings.adsAllocation;
  const range = dateRangeFilter(filters.startDate, filters.endDate);
  const orderFilter = { workspaceId, deletedAt: null };
  if (range.$gte || range.$lte) orderFilter.createdAt = range;
  if (filters.storeId) orderFilter.storeId = filters.storeId;
  if (filters.city) orderFilter.city = filters.city;
  if (filters.carrierId) orderFilter.carrierId = filters.carrierId;
  if (filters.productId) orderFilter['items.productId'] = filters.productId;
  const orders = await Order.find(orderFilter).sort({ createdAt: 1 }).lean();

  const expenseFilter = { workspaceId, status: 'active' };
  if (range.$gte || range.$lte) expenseFilter.date = range;
  const expenses = await Expense.find(expenseFilter).lean();

  const adExpenses = expenses.filter((e) => e.type === 'advertising');
  const feeExpenses = expenses.filter((e) => e.type === 'fees');
  const otherExpenses = expenses.filter((e) => e.type !== 'advertising' && e.type !== 'fees');
  const totalAdSpend = adExpenses.reduce((s, e) => s + e.amountMinor, 0);

  // Manual allocations: expense.orderId → full amount; allocatedOrderIds →
  // equal split (half-up per line, remainder to largest listed order).
  const manualAllocations = new Map();
  if (mode === 'manual') {
    for (const exp of adExpenses) {
      const ids = (exp.allocatedOrderIds || []).map(String);
      if (exp.orderId) ids.unshift(String(exp.orderId));
      if (ids.length === 0) continue;
      const listed = orders.filter((o) => ids.includes(String(o._id)));
      if (listed.length === 0) continue;
      const sorted = sortLargestFirst(listed);
      const shares = allocateEqual(exp.amountMinor, sorted.length);
      sorted.forEach((o, i) => {
        const key = String(o._id);
        manualAllocations.set(key, (manualAllocations.get(key) ?? 0) + shares[i]);
      });
    }
  }
  // Per-expense allocation overrides: an expense whose `allocation` differs
  // from the report mode is allocated by its own mode; the rest by the mode.
  // (Only the report mode is used when no expense carries an override.)
  const hasOverrides = adExpenses.some((e) => e.allocation && normalizeAllocationMode(e.allocation) !== mode);
  let allocation;
  if (hasOverrides && mode !== 'manual') {
    const perOrder = new Map(orders.map((o) => [String(o._id), 0]));
    let allocated = 0;
    const groups = new Map();
    for (const exp of adExpenses) {
      const m = exp.allocation ? normalizeAllocationMode(exp.allocation) : mode;
      if (!groups.has(m)) groups.set(m, []);
      groups.get(m).push(exp);
    }
    for (const [m, group] of groups.entries()) {
      const groupTotal = group.reduce((s, e) => s + e.amountMinor, 0);
      const result = allocateAdSpend({
        orders: orders.map((o) => ({
          id: String(o._id),
          totalMinor: o.totalMinor ?? 0,
          revenueMinor: o.status === 'delivered' ? (o.deliveredCodMinor ?? 0) : 0,
          status: o.status,
          createdAt: o.createdAt,
        })),
        totalMinor: groupTotal,
        mode: m,
      });
      for (const [id, amount] of result.perOrder.entries()) {
        perOrder.set(id, (perOrder.get(id) ?? 0) + amount);
      }
      allocated += result.allocated;
    }
    allocation = { perOrder, allocated, unallocated: totalAdSpend - allocated };
  } else {
    allocation = allocateAdSpend({
      orders: orders.map((o) => ({
        id: String(o._id),
        totalMinor: o.totalMinor ?? 0,
        revenueMinor: o.status === 'delivered' ? (o.deliveredCodMinor ?? 0) : 0,
        status: o.status,
        createdAt: o.createdAt,
      })),
      totalMinor: totalAdSpend,
      mode,
      manualAllocations,
    });
  }

  const rows = orders.map((o) =>
    computeOrderProfit(o, {
      finance: settings,
      allocatedAdsMinor: allocation.perOrder.get(String(o._id)) ?? 0,
    }),
  );
  const deliveredRows = rows.filter((r) => r.status === 'delivered');
  const returnedRows = rows.filter((r) => r.status === 'returned');
  const cancelledRows = rows.filter((r) => r.status === 'cancelled');
  const deliveredRevenue = deliveredRows.reduce((s, r) => s + r.revenue, 0);
  const settledRevenue = orders
    .filter((o) => o.status === 'delivered')
    .reduce((s, o) => s + (o.settledMinor ?? 0), 0);
  const costs = {
    productCost: rows.reduce((s, r) => s + r.productCost, 0),
    packagingCost: rows.reduce((s, r) => s + r.packagingCost, 0),
    shippingCost: rows.reduce((s, r) => s + r.outboundShippingCost, 0),
    returnShippingCost: rows.reduce((s, r) => s + r.returnShippingCost, 0),
    fees: rows.reduce((s, r) => s + r.fees, 0) + feeExpenses.reduce((s, e) => s + e.amountMinor, 0),
    otherExpenses: otherExpenses.reduce((s, e) => s + e.amountMinor, 0),
  };
  const grossProfit =
    deliveredRevenue -
    costs.productCost -
    costs.packagingCost -
    costs.shippingCost -
    costs.returnShippingCost;
  const netProfit = grossProfit - allocation.allocated - costs.fees - costs.otherExpenses;
  const deliveredCount = deliveredRows.length;
  const settledNetProfit =
    settledRevenue -
    costs.productCost -
    costs.packagingCost -
    costs.shippingCost -
    costs.returnShippingCost -
    allocation.allocated -
    costs.fees -
    costs.otherExpenses;
  const returnRate =
    deliveredCount + returnedRows.length > 0
      ? returnedRows.length / (deliveredCount + returnedRows.length)
      : 0;

  return {
    period: {
      startDate: filters.startDate ?? null,
      endDate: filters.endDate ?? null,
      timezone: 'Africa/Casablanca',
    },
    currency: 'MAD',
    basis: 'delivered',
    deliveredOrders: deliveredCount,
    returnedOrders: returnedRows.length,
    cancelledOrders: cancelledRows.length,
    totalOrders: rows.length,
    returnRate,
    revenue: {
      delivered: deliveredRevenue,
      settled: settledRevenue,
      expected: deliveredRevenue - settledRevenue,
      totalDelivered: deliveredRevenue,
    },
    costs,
    advertising: {
      totalSpend: totalAdSpend,
      allocationMode: mode,
      allocated: allocation.allocated,
      unallocated: allocation.unallocated,
    },
    profit: {
      grossProfit,
      netProfit,
      netMargin: deliveredRevenue > 0 ? netProfit / deliveredRevenue : null,
    },
    perOrder: {
      costPerDelivered:
        deliveredCount > 0
          ? Math.floor(
              (costs.productCost + costs.packagingCost + costs.shippingCost + costs.returnShippingCost) /
                deliveredCount,
            )
          : null,
      avgNetProfitPerDelivered: deliveredCount > 0 ? Math.floor(netProfit / deliveredCount) : null,
    },
    breakdown: {
      note: 'Profit is computed on DELIVERED revenue (deliveredCodMinor). Settled revenue is reported separately; settled-basis net profit is breakdown.settledNetProfit.',
      settledNetProfit,
      expectedProfit: netProfit - settledNetProfit,
      rounding:
        'Integer centimes; half-up per line, then summed; ad-allocation remainder assigned to the largest order in the set.',
      returnedRule:
        'Returned orders contribute 0 revenue; their product, packaging, outbound shipping and return shipping costs are counted exactly once as sunk costs (TESTING_STRATEGY fixture). Cancelled orders contribute 0 revenue and 0 cost except an ad share under per_order mode.',
    },
    orders: rows,
  };
}

/**
 * Group per-order profit rows by dimension. Pure (no DB) — extracted so
 * the dashboard / delivery-performance views can group ONE shared
 * computeProfitReport instead of recomputing the full report once per
 * dimension (Phase 6.2: the dashboard did 5 full order loads per call).
 * `carrierNameById` is a Map(carrierId → carrierName) from payouts, or
 * null when the dimension is not 'carrier'. Output shape is identical
 * to the old profitByDimension rows.
 */
export function groupProfitRows(rows, dimension, carrierNameById = null) {
  const groups = new Map();
  for (const row of rows) {
    let key;
    let label;
    if (dimension === 'product') {
      // A row contributes to each of its products is ambiguous for shared
      // costs; group by the order's first product for the by-product view.
      key = row.firstProductId || 'unknown';
      label = row.firstProductName || null;
    } else if (dimension === 'city') {
      key = row.city || 'Unknown';
      label = row.city || 'Unknown';
    } else {
      key = row.carrierId || 'unassigned';
      label = row.carrierId || null;
    }
    if (!groups.has(key)) {
      groups.set(key, {
        key,
        label,
        deliveredOrders: 0,
        returnedOrders: 0,
        deliveredRevenue: 0,
        grossProfit: 0,
        netProfit: 0,
        orders: 0,
      });
    }
    const g = groups.get(key);
    g.orders += 1;
    if (row.status === 'delivered') g.deliveredOrders += 1;
    if (row.status === 'returned') g.returnedOrders += 1;
    g.deliveredRevenue += row.revenue;
    g.grossProfit += row.grossProfit;
    g.netProfit += row.netProfit;
  }
  return [...groups.values()].map((g) => ({
    ...(dimension === 'product'
      ? { productId: g.key === 'unknown' ? null : g.key, name: g.label }
      : dimension === 'city'
        ? { city: g.key }
        : {
            carrierId: g.key === 'unassigned' ? null : g.key,
            name: g.key === 'unassigned' ? null : (carrierNameById?.get(g.key) ?? g.label),
          }),
    deliveredOrders: g.deliveredOrders,
    returnedOrders: g.returnedOrders,
    deliveredRevenue: g.deliveredRevenue,
    returnRate:
      g.deliveredOrders + g.returnedOrders > 0
        ? g.returnedOrders / (g.deliveredOrders + g.returnedOrders)
        : 0,
    grossProfit: g.grossProfit,
    netProfit: g.netProfit,
  }));
}

export async function profitByDimension(workspaceId, filters, dimension) {
  const report = await computeProfitReport(workspaceId, filters);
  // Fill first-product info for the product dimension (grouping key is the
  // order's first product; shared costs are not split across lines).
  // Carrier names come from payouts (no Carrier model in Phase 3): a
  // carrier row whose name would otherwise be the raw carrierId hex gets
  // the payout's carrierName when one exists.
  let carrierNameById = null;
  if (dimension === 'carrier') {
    const payouts = await CarrierPayout.find({ workspaceId }).select('carrierName carrierId').lean();
    carrierNameById = new Map(
      payouts.filter((p) => p.carrierId).map((p) => [String(p.carrierId), p.carrierName]),
    );
  }
  return groupProfitRows(report.orders, dimension, carrierNameById);
}

export default {
  AD_ALLOCATION_MODES,
  normalizeAllocationMode,
  sortLargestFirst,
  allocateAdSpend,
  effectiveOrderCosts,
  computeOrderProfit,
  loadFinanceSettings,
  computeProfitReport,
  profitByDimension,
  groupProfitRows,
};
