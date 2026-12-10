// Order lifecycle — single source of truth is packages/shared/src/orderStatus.js
// (DATABASE_SCHEMA.md §8.1 normative; PRD §6.3 rows that conflict with it —
// `new → no_answer` and bare `→ returned` — are NOT in the map). The
// lifecycle constants below are re-exported from the shared package; the
// badge-variant maps and sort list are UI-only and live here. The backend
// enforces the same table and rejects anything else with 409
// INVALID_TRANSITION, which the UI surfaces verbatim.
// NOTE: `delivered → returned` exists only via a Return record (Phase 5),
// never as a bare transition.
export {
  ORDER_STATUSES,
  ALLOWED_TRANSITIONS,
  PAYMENT_STATUSES,
  SHIPPING_STATUSES,
} from '@cod-commerce-os/shared/orderStatus'
import { ALLOWED_TRANSITIONS } from '@cod-commerce-os/shared/orderStatus'

/**
 * Next states the UI may offer as transition buttons for `status`.
 * `returned` is never offered (Returns module only) and `delivered`
 * requires Manager+ (handled by the caller via `canMarkDelivered`).
 */
export function nextStatuses(status) {
  return (ALLOWED_TRANSITIONS[(status || '').toLowerCase()] || []).filter((s) => s !== 'returned')
}

// Badge colours for the 11 lifecycle states (Badge.jsx variants).
export const ORDER_STATUS_VARIANTS = {
  new: 'info',
  pending_confirmation: 'warning',
  confirmed: 'info',
  ready_to_ship: 'info',
  shipped: 'info',
  in_transit: 'info',
  delivery_problem: 'danger',
  delivered: 'success',
  returned: 'warning',
  cancelled: 'danger',
  no_answer: 'warning',
}

export const PAYMENT_STATUS_VARIANTS = {
  unpaid: 'warning',
  cod_pending: 'info',
  collected: 'success',
  settled: 'success',
  refunded: 'default',
}

export const SHIPPING_STATUS_VARIANTS = {
  not_shipped: 'default',
  ready: 'info',
  shipped: 'info',
  in_transit: 'info',
  out_for_delivery: 'info',
  delivery_problem: 'danger',
  delivered: 'success',
  returned_to_sender: 'warning',
  cancelled: 'danger',
}

// Settlement states (PRD §6.4). The Phase 2 order serializer does not
// expose settlementStatus, so this is used only where the field exists.
export const SETTLEMENT_STATUSES = [
  'not_due',
  'awaiting_settlement',
  'partially_settled',
  'settled',
  'disputed',
]

// Order fields editable only while the order is in one of these states
// (API §8.2 PATCH returns 409 INVALID_TRANSITION otherwise).
export const ORDER_EDITABLE_STATUSES = ['new', 'pending_confirmation', 'confirmed']

export function isOrderEditable(status) {
  return ORDER_EDITABLE_STATUSES.includes((status || '').toLowerCase())
}

// Order list sort allow-list (ordersService SORT_FIELDS): createdAt,
// totalMinor, status, updatedAt. `codAmount` is NOT a valid sort field —
// the backend answers 400 for it.
export const ORDER_SORTS = ['-createdAt', 'createdAt', '-totalMinor', 'totalMinor', 'status', '-updatedAt']
