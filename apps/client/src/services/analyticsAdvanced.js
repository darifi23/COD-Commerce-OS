import { api, unwrap } from './api'
import { buildQuery } from './products'

// Advanced analytics — implemented backend contract (Phase 5 §5.6):
// routes/v1/analytics.js + services/advancedAnalyticsService.js.
// Base: `/api/v1/analytics`, FINANCE_READ gate. Every figure comes from
// a backend endpoint; an empty workspace shows empty states, never
// invented numbers. All money is integer centimes (`*Minor` fields).
//
// - GET /analytics/cohorts -> { period, currency, cohorts:
//   [{ cohortMonth, customers, orders, deliveredOrders, returnedOrders,
//   deliveredRevenueMinor, returnRate }] } — cohort month = month of
//   the customer's FIRST order ever. (It exists; the old "not available
//   yet" fallback was wrong and has been removed.)
// - GET /analytics/cities -> { period, currency, cities:
//   [{ city, orders, deliveredOrders, returnedOrders, cancelledOrders,
//   deliveredRevenueMinor, grossProfitMinor, netProfitMinor, returnRate }] }
// - GET /analytics/products -> { period, currency, products:
//   [{ productId, name, orders, quantity, deliveredOrders,
//   returnedOrders, deliveredRevenueMinor, deliveredQuantity }] }
//   (no profit split per product — shared costs are not split across
//   lines, so there is deliberately no netProfit here)
// - GET /analytics/carriers -> { period, currency, carriers:
//   [{ carrierId, name, orders, deliveredOrders, returnedOrders,
//   deliveredRevenueMinor, settledMinor, outstandingMinor,
//   grossProfitMinor, netProfitMinor, returnRate }] }
// - POST /analytics/natural-language { query } -> { query, understood:
//   { intent, range, city?, status? }, answer, data } — READ-ONLY:
//   an unparseable question or a write/action request comes back 422
//   and the UI shows that message honestly. (It is NOT POST /ai/ask.)
export const analyticsAdvancedService = {
  /** Cohort table (repeat-purchase behaviour by first-order period). */
  getCohorts: async ({ startDate, endDate } = {}) =>
    unwrap(await api.get(`/analytics/cohorts${buildQuery({ startDate, endDate })}`)),

  /** Delivered/profit breakdown by city. */
  getCityBreakdown: async ({ startDate, endDate } = {}) =>
    unwrap(await api.get(`/analytics/cities${buildQuery({ startDate, endDate })}`)),

  /** Delivered-revenue breakdown by product (no profit split). */
  getProductBreakdown: async ({ startDate, endDate } = {}) =>
    unwrap(await api.get(`/analytics/products${buildQuery({ startDate, endDate })}`)),

  /** Delivered/profit breakdown by carrier. */
  getCarrierBreakdown: async ({ startDate, endDate } = {}) =>
    unwrap(await api.get(`/analytics/carriers${buildQuery({ startDate, endDate })}`)),

  /**
   * Natural-language analytics query. Returns { query, understood,
   * answer, data } as-is. On a 422 the ApiError carries the server's
   * message — the caller shows it verbatim (unknown/unparseable query
   * or a write request, which this endpoint refuses).
   */
  askNaturalLanguage: async (question) =>
    unwrap(await api.post('/analytics/natural-language', { query: question })),
}
