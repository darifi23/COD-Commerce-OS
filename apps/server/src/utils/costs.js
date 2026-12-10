// Cost visibility — DATABASE_SCHEMA.md §2 `settings.showCostsToOperators`
// (default false) + §6: cost prices are never sent to Operator/Viewer
// unless the workspace enables it. Owner/Admin/Manager always see costs.
// workspaceScope (Phase 1) does not load settings, so this reads the
// workspace directly — one small query per request that serialises costs.
import Workspace from '../models/Workspace.js';

const COST_PRIVILEGED_ROLES = ['owner', 'admin', 'manager'];

export async function canViewCosts(workspaceId, role) {
  if (COST_PRIVILEGED_ROLES.includes(role)) return true;
  const ws = await Workspace.findById(workspaceId).select('settings.showCostsToOperators').lean();
  return ws?.settings?.showCostsToOperators === true;
}

export default { canViewCosts };
