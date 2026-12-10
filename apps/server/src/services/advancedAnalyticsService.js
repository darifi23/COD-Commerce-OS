// Advanced analytics — Phase 5 §5.6. Real aggregations from Orders /
// Finance (cohorts, cities, products, carriers) plus a deterministic,
// READ-ONLY natural-language query parser. The NL endpoint never writes:
// anything it cannot parse, or anything requesting a write/action, is
// rejected with 422.
import mongoose from 'mongoose';
import { ApiError } from '../../../../packages/shared/src/errors.js';
import Order from '../models/Order.js';
import CarrierPayout from '../models/CarrierPayout.js';
import { computeProfitReport, profitByDimension } from './profitService.js';
import { resolvePeriod } from './analyticsService.js';

function roundRate(value) {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  return Math.round(value * 10000) / 10000;
}

function monthKey(date) {
  return new Date(date).toISOString().slice(0, 7);
}

export async function getCohorts(workspaceId, filters = {}) {
  const period = resolvePeriod(filters);
  const orders = await Order.find({
    workspaceId,
    deletedAt: null,
    createdAt: { $gte: period.start, $lte: period.end },
  })
    .select('customerId status deliveredCodMinor createdAt')
    .lean();
  // Cohort month = month of the customer's FIRST order ever (not just in
  // the period), so a returning customer stays in their original cohort.
  const customerIds = [...new Set(orders.map((o) => String(o.customerId)))];
  const firsts = await Order.aggregate([
    {
      $match: {
        workspaceId: new mongoose.Types.ObjectId(workspaceId),
        customerId: { $in: customerIds.map((id) => new mongoose.Types.ObjectId(id)) },
        deletedAt: null,
      },
    },
    { $group: { _id: '$customerId', firstOrderAt: { $min: '$createdAt' } } },
  ]);
  const cohortByCustomer = new Map(firsts.map((f) => [String(f._id), monthKey(f.firstOrderAt)]));
  const byCohort = new Map();
  for (const o of orders) {
    const cohort = cohortByCustomer.get(String(o.customerId)) ?? monthKey(o.createdAt);
    if (!byCohort.has(cohort)) {
      byCohort.set(cohort, {
        cohortMonth: cohort,
        customers: new Set(),
        orders: 0,
        deliveredOrders: 0,
        returnedOrders: 0,
        deliveredRevenueMinor: 0,
      });
    }
    const g = byCohort.get(cohort);
    g.customers.add(String(o.customerId));
    g.orders += 1;
    if (o.status === 'delivered') {
      g.deliveredOrders += 1;
      g.deliveredRevenueMinor += o.deliveredCodMinor ?? 0;
    }
    if (o.status === 'returned') g.returnedOrders += 1;
  }
  const cohorts = [...byCohort.values()]
    .map((g) => ({
      cohortMonth: g.cohortMonth,
      customers: g.customers.size,
      orders: g.orders,
      deliveredOrders: g.deliveredOrders,
      returnedOrders: g.returnedOrders,
      deliveredRevenueMinor: g.deliveredRevenueMinor,
      returnRate:
        g.deliveredOrders + g.returnedOrders > 0
          ? roundRate(g.returnedOrders / (g.deliveredOrders + g.returnedOrders))
          : 0,
    }))
    .sort((a, b) => a.cohortMonth.localeCompare(b.cohortMonth));
  return { period, currency: 'MAD', cohorts };
}

export async function getCitiesAnalytics(workspaceId, filters = {}) {
  const period = resolvePeriod(filters);
  const range = { startDate: period.startDate, endDate: period.endDate };
  const [byCityProfit, orders] = await Promise.all([
    profitByDimension(workspaceId, range, 'city'),
    Order.find({
      workspaceId,
      deletedAt: null,
      createdAt: { $gte: period.start, $lte: period.end },
    })
      .select('city status')
      .lean(),
  ]);
  const counts = new Map();
  for (const o of orders) {
    const city = o.city || 'Unknown';
    if (!counts.has(city)) counts.set(city, { orders: 0, delivered: 0, returned: 0, cancelled: 0 });
    const g = counts.get(city);
    g.orders += 1;
    if (o.status === 'delivered') g.delivered += 1;
    if (o.status === 'returned') g.returned += 1;
    if (o.status === 'cancelled') g.cancelled += 1;
  }
  const profitByCity = new Map(byCityProfit.map((r) => [r.city, r]));
  const cities = [...counts.entries()]
    .map(([city, c]) => {
      const p = profitByCity.get(city) ?? {};
      return {
        city,
        orders: c.orders,
        deliveredOrders: c.delivered,
        returnedOrders: c.returned,
        cancelledOrders: c.cancelled,
        deliveredRevenueMinor: p.deliveredRevenue ?? 0,
        grossProfitMinor: p.grossProfit ?? 0,
        netProfitMinor: p.netProfit ?? 0,
        returnRate: c.delivered + c.returned > 0 ? roundRate(c.returned / (c.delivered + c.returned)) : 0,
      };
    })
    .sort((a, b) => b.deliveredRevenueMinor - a.deliveredRevenueMinor || b.orders - a.orders);
  return { period, currency: 'MAD', cities };
}

export async function getProductsAnalytics(workspaceId, filters = {}) {
  const period = resolvePeriod(filters);
  const agg = await Order.aggregate([
    {
      $match: {
        workspaceId: new mongoose.Types.ObjectId(workspaceId),
        deletedAt: null,
        createdAt: { $gte: period.start, $lte: period.end },
      },
    },
    { $unwind: '$items' },
    {
      $group: {
        _id: { productId: '$items.productId', name: '$items.name' },
        orders: { $addToSet: '$_id' },
        quantity: { $sum: '$items.quantity' },
        deliveredOrders: { $addToSet: { $cond: [{ $eq: ['$status', 'delivered'] }, '$_id', null] } },
        returnedOrders: { $addToSet: { $cond: [{ $eq: ['$status', 'returned'] }, '$_id', null] } },
        deliveredRevenueMinor: {
          $sum: { $cond: [{ $eq: ['$status', 'delivered'] }, '$items.lineTotalMinor', 0] },
        },
        deliveredQuantity: { $sum: { $cond: [{ $eq: ['$status', 'delivered'] }, '$items.quantity', 0] } },
      },
    },
  ]);
  const products = (agg ?? [])
    .map((r) => ({
      productId: String(r._id.productId),
      name: r._id.name,
      orders: (r.orders ?? []).filter(Boolean).length,
      quantity: r.quantity ?? 0,
      deliveredOrders: (r.deliveredOrders ?? []).filter(Boolean).length,
      returnedOrders: (r.returnedOrders ?? []).filter(Boolean).length,
      deliveredRevenueMinor: r.deliveredRevenueMinor ?? 0,
      deliveredQuantity: r.deliveredQuantity ?? 0,
    }))
    .sort((a, b) => b.deliveredRevenueMinor - a.deliveredRevenueMinor || b.orders - a.orders);
  return { period, currency: 'MAD', products };
}

export async function getCarriersAnalytics(workspaceId, filters = {}) {
  const period = resolvePeriod(filters);
  const range = { startDate: period.startDate, endDate: period.endDate };
  const [byCarrierProfit, orders, payouts] = await Promise.all([
    profitByDimension(workspaceId, range, 'carrier'),
    Order.find({
      workspaceId,
      deletedAt: null,
      createdAt: { $gte: period.start, $lte: period.end },
    })
      .select('carrierId status deliveredCodMinor settledMinor')
      .lean(),
    CarrierPayout.find({ workspaceId }).select('carrierName carrierId').lean(),
  ]);
  const nameById = new Map(
    payouts.filter((p) => p.carrierId).map((p) => [String(p.carrierId), p.carrierName]),
  );
  const counts = new Map();
  for (const o of orders) {
    const key = o.carrierId ? String(o.carrierId) : 'unassigned';
    if (!counts.has(key)) {
      counts.set(key, { orders: 0, delivered: 0, returned: 0, deliveredRevenue: 0, settled: 0 });
    }
    const g = counts.get(key);
    g.orders += 1;
    if (o.status === 'delivered') {
      g.delivered += 1;
      g.deliveredRevenue += o.deliveredCodMinor ?? 0;
      g.settled += o.settledMinor ?? 0;
    }
    if (o.status === 'returned') g.returned += 1;
  }
  const profitByCarrier = new Map(
    byCarrierProfit.map((r) => [r.carrierId ? String(r.carrierId) : 'unassigned', r]),
  );
  const carriers = [...counts.entries()]
    .map(([key, c]) => {
      const p = profitByCarrier.get(key) ?? {};
      return {
        carrierId: key === 'unassigned' ? null : key,
        name: key === 'unassigned' ? null : (nameById.get(key) ?? p.name ?? null),
        orders: c.orders,
        deliveredOrders: c.delivered,
        returnedOrders: c.returned,
        deliveredRevenueMinor: c.deliveredRevenue,
        settledMinor: c.settled,
        outstandingMinor: c.deliveredRevenue - c.settled,
        grossProfitMinor: p.grossProfit ?? 0,
        netProfitMinor: p.netProfit ?? 0,
        returnRate: c.delivered + c.returned > 0 ? roundRate(c.returned / (c.delivered + c.returned)) : 0,
      };
    })
    .sort((a, b) => b.deliveredRevenueMinor - a.deliveredRevenueMinor || b.orders - a.orders);
  return { period, currency: 'MAD', carriers };
}

// ---- Natural-language analytics (read-only) ----

const WRITE_WORDS = [
  'create',
  'delete',
  'update',
  'send',
  'cancel',
  'refund',
  'change',
  'add',
  'remove',
  'set ',
  'mark ',
  'pay',
  'charge',
  'edit',
  'import',
  'export',
  'order ',
  'buy',
  'sell',
];

const STATUS_WORDS = [
  'delivered',
  'returned',
  'cancelled',
  'new',
  'confirmed',
  'shipped',
  'in_transit',
  'delivery_problem',
  'no_answer',
  'pending_confirmation',
  'ready_to_ship',
];

/** Resolve a date-range phrase; default is the last 30 days. */
export function parseRangePhrase(text) {
  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  const daysAgo = (n) => {
    const d = new Date(now.getTime() - n * 24 * 60 * 60 * 1000);
    return d.toISOString().slice(0, 10);
  };
  if (/\btoday\b/.test(text)) return { startDate: today, endDate: today, label: 'today' };
  if (/\bthis week\b/.test(text)) {
    const day = now.getUTCDay();
    const diff = (day + 6) % 7; // Monday start
    return { startDate: daysAgo(diff), endDate: today, label: 'this week' };
  }
  if (/\bthis month\b/.test(text)) {
    return { startDate: today.slice(0, 8) + '01', endDate: today, label: 'this month' };
  }
  if (/\blast 7 days\b/.test(text)) return { startDate: daysAgo(6), endDate: today, label: 'last 7 days' };
  if (/\blast 30 days\b/.test(text)) return { startDate: daysAgo(29), endDate: today, label: 'last 30 days' };
  if (/\blast month\b/.test(text)) {
    const first = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
    const last = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0));
    return {
      startDate: first.toISOString().slice(0, 10),
      endDate: last.toISOString().slice(0, 10),
      label: 'last month',
    };
  }
  return { startDate: daysAgo(29), endDate: today, label: 'last 30 days' };
}

function unparseable(query, reason) {
  throw ApiError.unprocessable(
    `Could not understand this analytics question: ${reason}`,
    'NL_QUERY_UNPARSEABLE',
    [{ field: 'query', message: reason }],
  );
}

export async function naturalLanguageQuery(workspaceId, query) {
  const raw = String(query ?? '').trim();
  if (!raw) unparseable(query, 'Empty query');
  const text = raw.toLowerCase();
  // Anything requesting a write/action is rejected outright — this
  // endpoint is read-only by design.
  if (WRITE_WORDS.some((w) => text.includes(w))) {
    throw ApiError.unprocessable(
      'Natural-language analytics is read-only — it cannot create, update, delete, send, cancel or refund anything',
      'NL_QUERY_READ_ONLY',
      [{ field: 'query', message: 'Write/action requests are not supported' }],
    );
  }
  const range = parseRangePhrase(text);
  const rangeQuery = { startDate: range.startDate, endDate: range.endDate };
  const knownCities = await Order.distinct('city', { workspaceId, deletedAt: null });
  const city = knownCities.find((c) => c && text.includes(String(c).toLowerCase())) || null;
  const status = STATUS_WORDS.find((s) => text.includes(s.replace('_', ' ')) || text.includes(s)) || null;

  const wrap = (intent, answer, data, extra = {}) => ({
    query: raw,
    understood: { intent, range, ...(city ? { city } : {}), ...(status ? { status } : {}), ...extra },
    answer,
    data,
  });

  if (/return rate|returns rate|%.*return|return.*%/.test(text)) {
    const report = await computeProfitReport(workspaceId, rangeQuery);
    const pct = Math.round(report.returnRate * 1000) / 10;
    return wrap(
      'return_rate',
      `The return rate ${range.label} is ${pct}% (${report.returnedOrders} returned out of ${report.deliveredOrders + report.returnedOrders} delivered + returned orders).`,
      {
        returnRate: report.returnRate,
        returnedOrders: report.returnedOrders,
        deliveredOrders: report.deliveredOrders,
      },
    );
  }
  if (/net profit|profit/.test(text)) {
    const report = await computeProfitReport(workspaceId, rangeQuery);
    return wrap(
      'profit',
      `Net profit ${range.label} is ${(report.profit.netProfit / 100).toFixed(2)} MAD on ${(report.revenue.delivered / 100).toFixed(2)} MAD delivered revenue (${report.deliveredOrders} delivered orders).`,
      {
        netProfitMinor: report.profit.netProfit,
        grossProfitMinor: report.profit.grossProfit,
        deliveredRevenueMinor: report.revenue.delivered,
        deliveredOrders: report.deliveredOrders,
      },
    );
  }
  if (/delivered revenue|revenue|sales|how much.*(made|earned)|total.*sales/.test(text)) {
    const report = await computeProfitReport(workspaceId, rangeQuery);
    return wrap(
      'delivered_revenue',
      `Delivered revenue ${range.label} is ${(report.revenue.delivered / 100).toFixed(2)} MAD (${report.deliveredOrders} delivered orders, ${(report.revenue.settled / 100).toFixed(2)} MAD settled).`,
      {
        deliveredRevenueMinor: report.revenue.delivered,
        settledRevenueMinor: report.revenue.settled,
        deliveredOrders: report.deliveredOrders,
      },
    );
  }
  if (/top products|best.?selling|best products/.test(text)) {
    const { products } = await getProductsAnalytics(workspaceId, rangeQuery);
    const top = products.slice(0, 5);
    const answer =
      top.length === 0
        ? `No products sold ${range.label}.`
        : `Top products ${range.label}: ` +
          top
            .map(
              (p, i) =>
                `${i + 1}. ${p.name} — ${(p.deliveredRevenueMinor / 100).toFixed(2)} MAD (${p.deliveredOrders} delivered orders)`,
            )
            .join('; ') +
          '.';
    return wrap('top_products', answer, { products: top });
  }
  if (/top cities|best cit/.test(text)) {
    const { cities } = await getCitiesAnalytics(workspaceId, rangeQuery);
    const top = cities.slice(0, 5);
    const answer =
      top.length === 0
        ? `No orders ${range.label}.`
        : `Top cities ${range.label}: ` +
          top
            .map(
              (c, i) =>
                `${i + 1}. ${c.city} — ${(c.deliveredRevenueMinor / 100).toFixed(2)} MAD (${c.orders} orders)`,
            )
            .join('; ') +
          '.';
    return wrap('top_cities', answer, { cities: top });
  }
  if (/top carriers|best carrier/.test(text)) {
    const { carriers } = await getCarriersAnalytics(workspaceId, rangeQuery);
    const top = carriers.slice(0, 5);
    const answer =
      top.length === 0
        ? `No carriers used ${range.label}.`
        : `Top carriers ${range.label}: ` +
          top
            .map(
              (c, i) =>
                `${i + 1}. ${c.name || c.carrierId || 'Unassigned'} — ${(c.deliveredRevenueMinor / 100).toFixed(2)} MAD (${c.orders} orders)`,
            )
            .join('; ') +
          '.';
    return wrap('top_carriers', answer, { carriers: top });
  }
  if (/how many|count|orders.*(status|in|from)|number of orders/.test(text) || status) {
    const filter = {
      workspaceId,
      deletedAt: null,
      createdAt: { $gte: new Date(range.startDate), $lte: new Date(`${range.endDate}T23:59:59.999Z`) },
    };
    if (city) filter.city = city;
    if (status) filter.status = status;
    const [total, byStatus] = await Promise.all([
      Order.countDocuments(filter),
      Order.aggregate([{ $match: filter }, { $group: { _id: '$status', count: { $sum: 1 } } }]),
    ]);
    const counts = Object.fromEntries(byStatus.map((r) => [r._id, r.count]));
    const where = [city ? `in ${city}` : null, status ? `with status ${status}` : null]
      .filter(Boolean)
      .join(' ');
    return wrap('orders_by_status', `${total} order(s) ${range.label}${where ? ` ${where}` : ''}.`, {
      total,
      byStatus: counts,
    });
  }
  return unparseable(
    query,
    'Supported questions: delivered revenue, profit, return rate, top products / cities / carriers, and order counts by status or city (with today / this week / this month / last 30 days).',
  );
}

export default {
  getCohorts,
  getCitiesAnalytics,
  getProductsAnalytics,
  getCarriersAnalytics,
  parseRangePhrase,
  naturalLanguageQuery,
};
