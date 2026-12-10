// Role-based UI gating for Phase 2 pages.
// These helpers only hide/disable actions the backend forbids (the API
// re-checks every call and returns 403); they are never a security
// mechanism. Capability checks reuse the shared matrix
// (packages/shared/src/permissions.js); rank checks cover the cases the
// matrix does not distinguish (e.g. bulk actions are Manager+ while
// ORDER_MANAGE is also granted to Operator).
import { hasPermission, PERMISSIONS } from '@cod-commerce-os/shared/permissions'

const ROLE_RANK = { viewer: 0, operator: 1, manager: 2, admin: 3, owner: 4 }

function norm(role) {
  return (role || '').toLowerCase()
}

export function roleRank(role) {
  return ROLE_RANK[norm(role)] ?? 0
}

export function isAtLeast(role, minimum) {
  return roleRank(role) >= roleRank(minimum)
}

/** Products: create/edit/variants/stock — Manager+ (matrix PRODUCT_MANAGE). */
export function canManageProducts(role) {
  return hasPermission(norm(role), PERMISSIONS.PRODUCT_MANAGE)
}

/** Products/customers delete + import-job delete — Owner/Admin only. */
export function canDelete(role) {
  return isAtLeast(role, 'admin')
}

/** Orders: create/edit/confirm/ship — Operator+ (matrix ORDER_MANAGE). */
export function canManageOrders(role) {
  return hasPermission(norm(role), PERMISSIONS.ORDER_MANAGE)
}

/** Customers: create/edit/notes/tags — Operator+ (matrix CUSTOMER_MANAGE). */
export function canManageCustomers(role) {
  return hasPermission(norm(role), PERMISSIONS.CUSTOMER_MANAGE)
}

/** Manual `delivered` transition — Manager+ (matrix ORDER_MARK_DELIVERED). */
export function canMarkDelivered(role) {
  return hasPermission(norm(role), PERMISSIONS.ORDER_MARK_DELIVERED)
}

/** Cancel / return orders — Manager+ (matrix ORDER_CANCEL). */
export function canCancelOrders(role) {
  return hasPermission(norm(role), PERMISSIONS.ORDER_CANCEL)
}

/** Bulk actions and CSV import/export — Manager+ (API §8.2, §8.5). */
export function canBulk(role) {
  return isAtLeast(role, 'manager')
}

export function canManageImports(role) {
  return isAtLeast(role, 'manager')
}

/**
 * Finance pages (Finance, Reconciliation, Analytics) — Manager+.
 * The shared matrix also grants FINANCE_READ to Viewer (read-only
 * accountant role), but the Phase 3 nav spec keeps finance behind
 * Manager+; the backend still enforces its own role checks per endpoint.
 */
export function canViewFinance(role) {
  return isAtLeast(role, 'manager')
}

/** Finance mutations (expenses, payouts) — Manager+ (matrix FINANCE_MANAGE). */
export function canManageFinance(role) {
  return hasPermission(norm(role), PERMISSIONS.FINANCE_MANAGE)
}
