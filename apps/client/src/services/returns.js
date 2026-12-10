import { api, unwrap } from './api'
import { buildQuery } from './products'

// Returns — implemented backend contract (Phase 5 §5.3):
// routes/v1/returns.js + services/returnsService.js +
// models/Return.js + validation/returns.js. Base: `/api/v1/returns`.
// Roles: Manager+ (RETURNS_MANAGE / RETURNS_READ).
//
// Flow: requested -> approved -> received/restocked -> exchanged/refunded
// (or requested/approved -> rejected). There is NO `resolve` endpoint
// and NO disposition/resolution concept on the backend — the old
// doc §9.2 resolve flow was never implemented.
// - Request: only a `delivered` order (or an already-`returned` order
//   with no active Return); otherwise 422. Items default to every
//   not-yet-returned line. `restock` (default true) is only a REQUEST:
//   stock is restored at `receive`, and only when the return was
//   approved and restock=true, via StockMovement reason `return_restock`.
// - Receive: approved -> `restocked` (restock=true) or `received`
//   (restock=false).
// - Refund / exchange: received/restocked -> refunded/exchanged. The
//   finance effect (delivered revenue reversed, return shipping costed
//   once, settlement reversed if settled, order -> returned) is applied
//   exactly once — Return.financeApplied + ledger idempotency keys
//   guard retries. Exchange creates the replacement order itself from
//   the return items (no body); the replacement order id is
//   `replacementOrderId` on the return.
// - This module SUPERSEDES the Phase 3 finance-only endpoint
//   POST /finance/returns/:orderId (kept working for backwards
//   compatibility): use /returns for new returns.
export const returnsService = {
  listReturns: async ({ page = 1, limit = 20, status, reason, orderId } = {}) =>
    api.get(`/returns${buildQuery({ page, limit, status, reason, orderId })}`),

  createReturn: async ({ orderId, reason, items = [], notes, note, restock, returnShippingMinor } = {}) =>
    unwrap(
      await api.post('/returns', {
        orderId,
        reason,
        items: items.map((item) => ({
          variantId: item.variantId,
          ...(item.productId ? { productId: item.productId } : {}),
          quantity: item.quantity ?? item.qty,
        })),
        ...(notes ?? note ? { notes: notes ?? note } : {}),
        ...(restock !== undefined ? { restock } : {}),
        ...(returnShippingMinor !== undefined ? { returnShippingMinor } : {}),
      }),
    ),

  getReturn: async (id) => unwrap(await api.get(`/returns/${encodeURIComponent(id)}`)),

  approveReturn: async (id) => unwrap(await api.post(`/returns/${encodeURIComponent(id)}/approve`, {})),

  rejectReturn: async (id, { notes, note } = {}) =>
    unwrap(
      await api.post(`/returns/${encodeURIComponent(id)}/reject`, {
        ...(notes ?? note ? { notes: notes ?? note } : {}),
      }),
    ),

  /** Receive the returned items. Restocks only if restock was requested. */
  receiveReturn: async (id, { notes, note } = {}) =>
    unwrap(
      await api.post(`/returns/${encodeURIComponent(id)}/receive`, {
        ...(notes ?? note ? { notes: notes ?? note } : {}),
      }),
    ),

  /** Apply the finance effect exactly once and mark the return refunded. */
  refundReturn: async (id) => unwrap(await api.post(`/returns/${encodeURIComponent(id)}/refund`, {})),

  /**
   * Exchange: applies the finance effect exactly once, then creates the
   * replacement order from the return items. Returns
   * { return, replacementOrder }.
   */
  exchangeReturn: async (id) => unwrap(await api.post(`/returns/${encodeURIComponent(id)}/exchange`, {})),
}

/** Return reasons (models/Return.js RETURN_REASONS). */
export const RETURN_REASONS = ['damaged', 'wrong_item', 'size_fit', 'customer_refused', 'other']

/** Return statuses (models/Return.js RETURN_STATUSES). */
export const RETURN_STATUSES = [
  'requested',
  'approved',
  'received',
  'restocked',
  'exchanged',
  'refunded',
  'rejected',
]

/** Statuses in which a return can still move forward (not terminal). */
export const RETURN_ACTIVE_STATUSES = ['requested', 'approved', 'received', 'restocked']
