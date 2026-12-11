import { api, unwrap } from './api'
import { buildQuery } from './products'
import { madToMinor } from '../lib/utils'
import { addDaysToDateString, dateStringInTimezone } from '../lib/dates'

// Client-side validation errors carry a stable code so apiErrorMessage
// can render them in the UI language (errorCodes.* dictionary).
function codedError(code, message) {
  const err = new Error(message)
  err.code = code
  return err
}

// Finance — docs/API_DOCUMENTATION.md §10 (expenses, ledger, payouts,
// reconciliation, profit) and §11 (dashboard, analytics).
// All money on the wire is integer centimes (`*Minor` / `amount` in
// centimes). Amounts typed in MAD by the user are converted here, in the
// service layer, via `madToMinor` — pages never send floats to the API.
// List calls return the raw envelope (like orders.list) so callers can
// read `meta` (pagination, `adAllocationMode`, `computedAt`); single
// resources are unwrapped to `data`.
//
// Verified against the implemented backend
// (apps/server/src/routes/v1/finance.js, financeService.js,
// profitService.js) — where the implementation and the API doc differ,
// the implementation wins and the difference is flagged here:
// - GET /finance/profit returns per-order rows in `data.orders`
//   (computeOrderProfit rows: revenue, productCost, packagingCost,
//   outboundShippingCost, returnShippingCost, fees, allocatedAds,
//   grossProfit, netProfit). Basis is 'delivered', not 'realised'.
// - GET /finance/reconciliation summary keys are `*Minor`
//   (expectedCodMinor, deliveredCodMinor, settledMinor,
//   outstandingMinor, overdueMinor), not the doc's `expectedCod` etc.
// - POST /finance/carrier-payouts requires `carrierName` and is
//   Owner/Admin only (the doc §10.3 says Manager+); each allocated
//   order must be delivered AND paymentStatus 'collected'.
// - GET /finance/settings + PATCH exist (not in the API doc): the
//   workspace finance defaults (ad allocation mode, default packaging /
//   shipping costs, fees). PATCH is Owner/Admin only.
// - GET /finance/profit/by-carrier rows have no `deliveryRate`
//   (they do have returnRate, grossProfit, netProfit); carrier `name`
//   is the payout's carrierName when one exists, else the carrierId.
// - GET /dashboard/overview, GET /analytics/* and GET /carriers exist
//   (Phase 3 QA): dashboard `data.kpis` carries exactly the field names
//   the Dashboard page reads — `realisedProfit`, `expectedProfit`,
//   `outstandingCod`, `overdueCod` — where realised = settled-basis net
//   profit and expected = delivered-but-unsettled profit (see API docs
//   §11). Analytics series carry `date, settledRevenue, expectedRevenue,
//   netProfit` (revenue) and `date, delivered, returned, cancelled`
//   (orders). Carriers carry `{ id, name, carrierId, carrierName,
//   source, orderCount, payoutCount }`; `id` may be `name:<name>` when
//   the carrier is known only by name — never send `id` back as a
//   payout `carrierId`; send `carrierId` only when it is set.
export const financeService = {
  // -- Finance settings (workspace defaults) -----------------------------
  getSettings: async () => unwrap(await api.get('/finance/settings')),

  // MAD inputs are converted to centimes here; feePercentage is a
  // percent (e.g. 2.5) converted to basis points (250).
  updateSettings: async ({
    adsAllocation,
    packagingMinorMad,
    outboundShippingMinorMad,
    returnShippingMinorMad,
    feeFlatMinorMad,
    feePercentage,
  } = {}) => {
    const payload = {}
    if (adsAllocation !== undefined) payload.adsAllocation = adsAllocation
    const toMinor = (v) => (v === undefined || v === '' ? undefined : madToMinor(v))
    const packagingMinor = toMinor(packagingMinorMad)
    const outboundShippingMinor = toMinor(outboundShippingMinorMad)
    const returnShippingMinor = toMinor(returnShippingMinorMad)
    const feeFlatMinor = toMinor(feeFlatMinorMad)
    if (packagingMinor !== undefined) {
      if (packagingMinor === null) throw codedError('INVALID_AMOUNT', 'Invalid amount')
      payload.packagingMinor = packagingMinor
    }
    if (outboundShippingMinor !== undefined) {
      if (outboundShippingMinor === null) throw codedError('INVALID_AMOUNT', 'Invalid amount')
      payload.outboundShippingMinor = outboundShippingMinor
    }
    if (returnShippingMinor !== undefined) {
      if (returnShippingMinor === null) throw codedError('INVALID_AMOUNT', 'Invalid amount')
      payload.returnShippingMinor = returnShippingMinor
    }
    if (feeFlatMinor !== undefined) {
      if (feeFlatMinor === null) throw codedError('INVALID_AMOUNT', 'Invalid amount')
      payload.feeFlatMinor = feeFlatMinor
    }
    if (feePercentage !== undefined && feePercentage !== '') {
      const pct = Number(String(feePercentage).trim().replace(',', '.'))
      if (!Number.isFinite(pct) || pct < 0) throw codedError('INVALID_PERCENTAGE', 'Invalid percentage')
      payload.feePercentageBps = Math.round(pct * 100)
    }
    return unwrap(await api.patch('/finance/settings', payload))
  },
  // -- Profit report (§10.4) -------------------------------------------
  getProfit: async ({ startDate, endDate, storeId, city, carrierId, productId, adAllocationMode } = {}) =>
    api.get(
      `/finance/profit${buildQuery({ startDate, endDate, storeId, city, carrierId, productId, adAllocationMode })}`,
    ),

  getProfitByProduct: async ({ startDate, endDate } = {}) =>
    api.get(`/finance/profit/by-product${buildQuery({ startDate, endDate })}`),

  getProfitByCity: async ({ startDate, endDate } = {}) =>
    api.get(`/finance/profit/by-city${buildQuery({ startDate, endDate })}`),

  getProfitByCarrier: async ({ startDate, endDate } = {}) =>
    api.get(`/finance/profit/by-carrier${buildQuery({ startDate, endDate })}`),

  // -- Expenses (§10.1) -------------------------------------------------
  // `category` ∈ advertising, packaging, shipping, rent, salaries,
  // tools, fees, other. `amountMad` is converted to centimes here.
  listExpenses: async ({ page = 1, limit = 20, category, startDate, endDate } = {}) =>
    api.get(`/finance/expenses${buildQuery({ page, limit, category, startDate, endDate })}`),

  getExpense: async (id) => unwrap(await api.get(`/finance/expenses/${encodeURIComponent(id)}`)),

  createExpense: async ({ date, category, amountMad, note, campaignRef, orderId } = {}) => {
    const amount = madToMinor(amountMad)
    if (amount === null) throw codedError('INVALID_AMOUNT', 'Invalid amount')
    return unwrap(
      await api.post('/finance/expenses', {
        date,
        category,
        amount,
        ...(note ? { note } : {}),
        ...(campaignRef ? { campaignRef } : {}),
        ...(orderId ? { orderId } : {}),
      }),
    )
  },

  updateExpense: async (id, { date, category, amountMad, note } = {}) => {
    const payload = {}
    if (date !== undefined) payload.date = date
    if (category !== undefined) payload.category = category
    if (note !== undefined) payload.note = note
    if (amountMad !== undefined) {
      const amount = madToMinor(amountMad)
      if (amount === null) throw codedError('INVALID_AMOUNT', 'Invalid amount')
      payload.amount = amount
    }
    return unwrap(await api.patch(`/finance/expenses/${encodeURIComponent(id)}`, payload))
  },

  removeExpense: async (id) => unwrap(await api.delete(`/finance/expenses/${encodeURIComponent(id)}`)),

  // -- Ledger (§10.2, append-only) ---------------------------------------
  listLedger: async ({ page = 1, limit = 20, type, orderId, startDate, endDate } = {}) =>
    api.get(`/finance/ledger${buildQuery({ page, limit, type, orderId, startDate, endDate })}`),

  exportLedger: async ({ type, orderId, startDate, endDate } = {}) => {
    const { blob, filename } = await api.download(
      `/finance/ledger/export${buildQuery({ type, orderId, startDate, endDate, format: 'csv' })}`,
    )
    triggerDownload(blob, filename || 'ledger.csv')
    return { downloaded: true }
  },

  // -- COD reconciliation & carrier payouts (§10.3) -----------------------
  getReconciliation: async ({ startDate, endDate, carrierId, carrierName, status } = {}) =>
    api.get(`/finance/reconciliation${buildQuery({ startDate, endDate, carrierId, carrierName, status })}`),

  listExceptions: async ({ page = 1, limit = 20 } = {}) =>
    api.get(`/finance/reconciliation/exceptions${buildQuery({ page, limit })}`),

  listPayouts: async ({ page = 1, limit = 20, carrierId, carrierName, status, startDate, endDate } = {}) =>
    api.get(`/finance/carrier-payouts${buildQuery({ page, limit, carrierId, carrierName, status, startDate, endDate })}`),

  getPayout: async (id) => unwrap(await api.get(`/finance/carrier-payouts/${encodeURIComponent(id)}`)),

  // `totalAmountMad` is converted to centimes here; each allocation
  // amount is likewise MAD → centimes. The server rejects the call
  // (422) when the allocations do not sum to the total. `carrierName`
  // is required by the backend; `carrierId` is optional. Only
  // delivered orders with paymentStatus 'collected' can be settled —
  // the caller must filter the selection accordingly.
  createPayout: async ({ carrierId, carrierName, payoutReference, payoutDate, totalAmountMad, allocations = [] } = {}) => {
    const totalAmount = madToMinor(totalAmountMad)
    if (totalAmount === null) throw codedError('INVALID_AMOUNT', 'Invalid amount')
    if (!carrierName || !String(carrierName).trim()) throw codedError('CARRIER_NAME_REQUIRED', 'Carrier name is required')
    const mapped = allocations.map((a) => {
      const amount = madToMinor(a.amountMad ?? a.amount)
      if (amount === null) throw codedError('INVALID_ALLOCATION_AMOUNT', 'Invalid allocation amount')
      return { orderId: a.orderId, amount }
    })
    return unwrap(
      await api.post('/finance/carrier-payouts', {
        carrierName: String(carrierName).trim(),
        ...(carrierId ? { carrierId } : {}),
        payoutReference,
        payoutDate,
        totalAmount,
        allocations: mapped,
      }),
    )
  },

  updatePayoutStatus: async (id, { status, note } = {}) =>
    unwrap(
      await api.patch(`/finance/carrier-payouts/${encodeURIComponent(id)}`, {
        status,
        ...(note ? { note } : {}),
      }),
    ),

  importPayoutCsv: async (file) => {
    const formData = new FormData()
    formData.append('file', file)
    return unwrap(await api.upload('/finance/carrier-payouts/import', formData))
  },

  // -- Carriers (§9.1) — used by the payout modal and filters ------------
  listCarriers: async () => api.get('/carriers'),

  // -- Dashboard & analytics (§11) ---------------------------------------
  getDashboardOverview: async ({ startDate, endDate } = {}) =>
    api.get(`/dashboard/overview${buildQuery({ startDate, endDate })}`),

  getAnalyticsOrders: async ({ startDate, endDate, groupBy = 'day', storeId, city, carrierId } = {}) =>
    api.get(`/analytics/orders${buildQuery({ startDate, endDate, groupBy, storeId, city, carrierId })}`),

  getAnalyticsRevenue: async ({ startDate, endDate, groupBy = 'day', basis } = {}) =>
    api.get(`/analytics/revenue${buildQuery({ startDate, endDate, groupBy, basis })}`),

  getDeliveryPerformance: async ({ startDate, endDate } = {}) =>
    api.get(`/analytics/delivery-performance${buildQuery({ startDate, endDate })}`),

  getAnalyticsCustomers: async ({ startDate, endDate } = {}) =>
    api.get(`/analytics/customers${buildQuery({ startDate, endDate })}`),
}

/** Save a downloaded Blob as a file in the browser. */
export function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

/** Default date range for finance views: last 30 days, `YYYY-MM-DD`. */
export function defaultFinanceRange() {
  // D6: defaults in the workspace timezone (Africa/Casablanca), not UTC —
  // `toISOString()` near local midnight could shift the range by a day.
  const endDate = dateStringInTimezone(new Date())
  return { startDate: addDaysToDateString(endDate, -29), endDate }
}
