// Order lifecycle — single source of truth.
// DATABASE_SCHEMA.md §8.1 (normative) + PRODUCT_REQUIREMENTS.md §6.3.
// A transition not in ALLOWED_TRANSITIONS is rejected with 409
// INVALID_TRANSITION. Terminal states have no outgoing bare transitions:
//  - delivered → returned goes ONLY through the Returns module (Phase 5),
//    never through the bare transition endpoint.
//  - returned / cancelled / no_answer are terminal except no_answer,
//    which may return to pending_confirmation (retry), confirmed, or
//    cancelled.
//
// Note on the PRD §6.3 table: it also lists `new → no_answer` and
// `shipped/in_transit/delivery_problem → returned` as bare transitions.
// DATABASE_SCHEMA §8.1 is normative and the Phase 2 brief is explicit —
// no_answer is reachable only from pending_confirmation/confirmed, and a
// bare transition to `returned` is rejected everywhere — so those PRD rows
// are NOT in this map. See the Phase 2 delivery report for the full list
// of doc conflicts.

export const ORDER_STATUSES = Object.freeze([
  'new',
  'pending_confirmation',
  'confirmed',
  'ready_to_ship',
  'shipped',
  'in_transit',
  'delivery_problem',
  'delivered',
  'returned',
  'cancelled',
  'no_answer',
]);

export const ALLOWED_TRANSITIONS = Object.freeze({
  new: Object.freeze(['pending_confirmation', 'confirmed', 'cancelled']),
  pending_confirmation: Object.freeze(['confirmed', 'cancelled', 'no_answer', 'new']),
  confirmed: Object.freeze(['ready_to_ship', 'cancelled', 'no_answer']),
  ready_to_ship: Object.freeze(['shipped', 'cancelled']),
  shipped: Object.freeze(['in_transit', 'delivery_problem', 'delivered']),
  in_transit: Object.freeze(['delivery_problem', 'delivered']),
  delivery_problem: Object.freeze(['in_transit', 'delivered', 'cancelled']),
  delivered: Object.freeze([]),
  returned: Object.freeze([]),
  cancelled: Object.freeze([]),
  no_answer: Object.freeze(['pending_confirmation', 'confirmed', 'cancelled']),
});

// Statuses in which an order's items/prices may still be edited (PRD §6.5 O8).
export const EDITABLE_STATUSES = Object.freeze(['new', 'pending_confirmation', 'confirmed']);

export const TERMINAL_STATUSES = Object.freeze(['delivered', 'returned', 'cancelled']);

// DATABASE_SCHEMA.md §8.2 — payment state, independent of `status`.
// `delivered` sets paymentStatus 'collected'; only a matched CarrierPayout
// (Phase 3) sets 'settled'. Never set to 'settled' by a status change.
export const PAYMENT_STATUSES = Object.freeze(['unpaid', 'cod_pending', 'collected', 'settled', 'refunded']);

// DATABASE_SCHEMA.md §8.2 — carrier/parcel state, independent of `status`.
export const SHIPPING_STATUSES = Object.freeze([
  'not_shipped',
  'ready',
  'shipped',
  'in_transit',
  'out_for_delivery',
  'delivery_problem',
  'delivered',
  'returned_to_sender',
  'cancelled',
]);

export function isValidOrderStatus(status) {
  return ORDER_STATUSES.includes(status);
}

export function allowedTransitionsFrom(status) {
  return ALLOWED_TRANSITIONS[status] ? [...ALLOWED_TRANSITIONS[status]] : [];
}

export function canTransition(from, to) {
  return allowedTransitionsFrom(from).includes(to);
}

export function isTerminalStatus(status) {
  return TERMINAL_STATUSES.includes(status);
}

export function isEditableStatus(status) {
  return EDITABLE_STATUSES.includes(status);
}

export default {
  ORDER_STATUSES,
  ALLOWED_TRANSITIONS,
  EDITABLE_STATUSES,
  TERMINAL_STATUSES,
  PAYMENT_STATUSES,
  SHIPPING_STATUSES,
  isValidOrderStatus,
  allowedTransitionsFrom,
  canTransition,
  isTerminalStatus,
  isEditableStatus,
};
