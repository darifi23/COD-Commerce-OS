// Roles & permission matrix — SYSTEM_ARCHITECTURE.md §6.3.
// Roles are PER WORKSPACE (stored on WorkspaceMembers.role). The global
// Users.role ('user' | 'admin') is platform-level only and NEVER authorises
// tenant data access.
//
// Permission matrix (✓ = allowed):
// | Capability                                | owner | admin | manager | operator | viewer |
// | Manage workspace / billing / subscription |   ✓   |   —   |    —    |    —     |   —    |
// | Read billing / subscription + usage       |   ✓   |   ✓   |    —    |    —     |   —    |
// (Phase 6 §6.6: billing READ is Owner/Admin per API docs §12.5; billing
// MANAGE — plan changes — is Owner only. The first matrix row above is
// the manage side.)
// | Manage team (invite, roles, remove)       |   ✓   |   ✓   |    —    |    —     |   —    |
// | Manage stores, integrations, fin. settings|   ✓   |   ✓   |    —    |    —     |   —    |
// | Create / edit products, stock             |   ✓   |   ✓   |    ✓    |    —     |   —    |
// | Create / edit / confirm / ship orders     |   ✓   |   ✓   |    ✓    |    ✓     |   —    |
// | Mark Delivered manually                   |   ✓   |   ✓   |    ✓    |    —     |   —    |
// | Cancel / return orders, issue refunds     |   ✓   |   ✓   |    ✓    |    —     |   —    |
// | Record expenses, reconcile payouts        |   ✓   |   ✓   |    ✓    |    —     |   —    |
// | View finance / profit / reconciliation    |   ✓   |   ✓   |    ✓    |    —*   |   ✓    |
// | Manage automation rules, AI settings      |   ✓   |   ✓   |    ✓    |    —     |   —    |
// | Delete orders / customers / products      |   ✓   |   ✓   |    —    |    —     |   —    |
// | Read-only access to everything            |   ✓   |   ✓   |    ✓    |    ✓     |   ✓    |
// * Operator sees operational finance (COD to collect) but not profit margins
//   / cost prices, unless the workspace enables it — enforced in services.

export const ROLES = Object.freeze(['owner', 'admin', 'manager', 'operator', 'viewer']);

// Permission strings are the stable contract; role names are the enum.
export const PERMISSIONS = Object.freeze({
  WORKSPACE_MANAGE: 'workspace:manage',
  WORKSPACE_READ: 'workspace:read',
  TEAM_MANAGE: 'team:manage',
  TEAM_READ: 'team:read',
  STORE_MANAGE: 'stores:manage',
  STORE_READ: 'stores:read',
  PRODUCT_MANAGE: 'products:manage',
  PRODUCT_READ: 'products:read',
  CUSTOMER_MANAGE: 'customers:manage',
  CUSTOMER_READ: 'customers:read',
  ORDER_MANAGE: 'orders:manage',
  ORDER_CONFIRM: 'orders:confirm',
  ORDER_MARK_DELIVERED: 'orders:mark-delivered',
  ORDER_CANCEL: 'orders:cancel',
  ORDER_READ: 'orders:read',
  FINANCE_MANAGE: 'finance:manage',
  FINANCE_READ: 'finance:read',
  AUTOMATION_MANAGE: 'automation:manage',
  AUTOMATION_READ: 'automation:read',
  // Phase 5 permissions (automation tasks, returns, AI).
  TASKS_MANAGE: 'tasks:manage',
  TASKS_READ: 'tasks:read',
  RETURNS_MANAGE: 'returns:manage',
  RETURNS_READ: 'returns:read',
  AI_MANAGE: 'ai:manage',
  AI_READ: 'ai:read',
  AUDIT_READ: 'audit:read',
  // Phase 6 permissions (billing/subscriptions).
  BILLING_READ: 'billing:read',
  BILLING_MANAGE: 'billing:manage',
  // Phase 4 permissions (integrations, shipments, jobs, WhatsApp).
  INTEGRATION_MANAGE: 'integrations:manage',
  INTEGRATION_READ: 'integrations:read',
  SHIPMENT_MANAGE: 'shipments:manage',
  SHIPMENT_READ: 'shipments:read',
  JOB_READ: 'jobs:read',
  WHATSAPP_SEND: 'whatsapp:send',
});

const ROLE_PERMISSIONS = Object.freeze({
  owner: Object.values(PERMISSIONS),
  admin: [
    PERMISSIONS.WORKSPACE_READ,
    PERMISSIONS.TEAM_MANAGE,
    PERMISSIONS.TEAM_READ,
    PERMISSIONS.STORE_MANAGE,
    PERMISSIONS.STORE_READ,
    PERMISSIONS.PRODUCT_MANAGE,
    PERMISSIONS.PRODUCT_READ,
    PERMISSIONS.CUSTOMER_MANAGE,
    PERMISSIONS.CUSTOMER_READ,
    PERMISSIONS.ORDER_MANAGE,
    PERMISSIONS.ORDER_CONFIRM,
    PERMISSIONS.ORDER_MARK_DELIVERED,
    PERMISSIONS.ORDER_CANCEL,
    PERMISSIONS.ORDER_READ,
    PERMISSIONS.FINANCE_MANAGE,
    PERMISSIONS.FINANCE_READ,
    PERMISSIONS.AUTOMATION_MANAGE,
    PERMISSIONS.AUTOMATION_READ,
    PERMISSIONS.TASKS_MANAGE,
    PERMISSIONS.TASKS_READ,
    PERMISSIONS.RETURNS_MANAGE,
    PERMISSIONS.RETURNS_READ,
    PERMISSIONS.AI_MANAGE,
    PERMISSIONS.AI_READ,
    PERMISSIONS.AUDIT_READ,
    PERMISSIONS.BILLING_READ,
    PERMISSIONS.INTEGRATION_MANAGE,
    PERMISSIONS.INTEGRATION_READ,
    PERMISSIONS.SHIPMENT_MANAGE,
    PERMISSIONS.SHIPMENT_READ,
    PERMISSIONS.JOB_READ,
    PERMISSIONS.WHATSAPP_SEND,
  ],
  manager: [
    PERMISSIONS.WORKSPACE_READ,
    PERMISSIONS.TEAM_READ,
    PERMISSIONS.STORE_READ,
    PERMISSIONS.PRODUCT_MANAGE,
    PERMISSIONS.PRODUCT_READ,
    PERMISSIONS.CUSTOMER_MANAGE,
    PERMISSIONS.CUSTOMER_READ,
    PERMISSIONS.ORDER_MANAGE,
    PERMISSIONS.ORDER_CONFIRM,
    PERMISSIONS.ORDER_MARK_DELIVERED,
    PERMISSIONS.ORDER_CANCEL,
    PERMISSIONS.ORDER_READ,
    PERMISSIONS.FINANCE_MANAGE,
    PERMISSIONS.FINANCE_READ,
    PERMISSIONS.AUTOMATION_MANAGE,
    PERMISSIONS.AUTOMATION_READ,
    PERMISSIONS.TASKS_MANAGE,
    PERMISSIONS.TASKS_READ,
    PERMISSIONS.RETURNS_MANAGE,
    PERMISSIONS.RETURNS_READ,
    PERMISSIONS.AI_MANAGE,
    PERMISSIONS.AI_READ,
    PERMISSIONS.INTEGRATION_READ,
    PERMISSIONS.SHIPMENT_MANAGE,
    PERMISSIONS.SHIPMENT_READ,
    PERMISSIONS.JOB_READ,
    PERMISSIONS.WHATSAPP_SEND,
  ],
  operator: [
    PERMISSIONS.WORKSPACE_READ,
    PERMISSIONS.TEAM_READ,
    PERMISSIONS.STORE_READ,
    PERMISSIONS.PRODUCT_READ,
    PERMISSIONS.CUSTOMER_MANAGE,
    PERMISSIONS.CUSTOMER_READ,
    PERMISSIONS.ORDER_MANAGE,
    PERMISSIONS.ORDER_CONFIRM,
    PERMISSIONS.ORDER_READ,
    PERMISSIONS.SHIPMENT_MANAGE,
    PERMISSIONS.SHIPMENT_READ,
    PERMISSIONS.WHATSAPP_SEND,
    PERMISSIONS.AUTOMATION_READ,
    PERMISSIONS.TASKS_READ,
    PERMISSIONS.RETURNS_READ,
    PERMISSIONS.AI_READ,
  ],
  viewer: [
    PERMISSIONS.WORKSPACE_READ,
    PERMISSIONS.TEAM_READ,
    PERMISSIONS.STORE_READ,
    PERMISSIONS.PRODUCT_READ,
    PERMISSIONS.CUSTOMER_READ,
    PERMISSIONS.ORDER_READ,
    PERMISSIONS.FINANCE_READ,
    PERMISSIONS.INTEGRATION_READ,
    PERMISSIONS.SHIPMENT_READ,
    PERMISSIONS.AUTOMATION_READ,
    PERMISSIONS.TASKS_READ,
    PERMISSIONS.RETURNS_READ,
    PERMISSIONS.AI_READ,
  ],
});

export function permissionsForRole(role) {
  return ROLE_PERMISSIONS[role] ? [...ROLE_PERMISSIONS[role]] : [];
}

export function hasPermission(role, permission) {
  return permissionsForRole(role).includes(permission);
}

export function hasAnyPermission(role, permissions) {
  return permissions.some((p) => hasPermission(role, p));
}

export default { ROLES, PERMISSIONS, permissionsForRole, hasPermission, hasAnyPermission };
