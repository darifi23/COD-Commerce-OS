// Role & permission enforcement — SYSTEM_ARCHITECTURE.md §6.3.
// Middleware AND service-level checks: UI hiding is not enforcement.
// `requireRole('owner','admin')` gates on the workspace membership role
// set by workspaceScope. `requirePermission('team:manage')` gates on the
// permission matrix in packages/shared/src/permissions.js. Either may be
// used; permissions are the stable contract, roles the shorthand.
import { ApiError } from '../../../../packages/shared/src/errors.js';
import { hasAnyPermission, PERMISSIONS } from '../../../../packages/shared/src/permissions.js';

export { PERMISSIONS };

export function requireRole(...roles) {
  return (req, _res, next) => {
    if (!req.membership) {
      return next(ApiError.forbidden('Workspace membership required', 'FORBIDDEN'));
    }
    if (!roles.includes(req.membership.role)) {
      return next(ApiError.forbidden(`Requires role: ${roles.join(' or ')}`, 'FORBIDDEN'));
    }
    next();
  };
}

export function requirePermission(...permissions) {
  return (req, _res, next) => {
    if (!req.membership) {
      return next(ApiError.forbidden('Workspace membership required', 'FORBIDDEN'));
    }
    // Explicit per-user overrides on the membership are honoured in addition
    // to the role matrix (rare; see DATABASE_SCHEMA.md §3).
    const override = req.membership.permissionsOverride || [];
    const granted =
      hasAnyPermission(req.membership.role, permissions) || permissions.some((p) => override.includes(p));
    if (!granted) {
      return next(ApiError.forbidden(`Requires permission: ${permissions.join(' or ')}`, 'FORBIDDEN'));
    }
    next();
  };
}

export default { requireRole, requirePermission };
