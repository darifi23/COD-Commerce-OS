// Handler: sendit.districts_sync — refresh the workspace's Sendit
// district/rate list from GET /districts (the official plugin refreshes
// weekly; this job is also triggered manually and on connect).
// Idempotent: re-running re-upserts the same districts (unique on
// workspaceId + districtId) and updates syncedAt. Payload: { workspaceId }.
import { syncSenditDistricts } from '../../services/senditService.js';

export async function syncSenditDistrictsJob(payload) {
  const { workspaceId } = payload ?? {};
  if (!workspaceId) throw new Error('sendit.districts_sync requires workspaceId');
  const result = await syncSenditDistricts(workspaceId);
  return { provider: 'sendit', ...result };
}

export default syncSenditDistrictsJob;
