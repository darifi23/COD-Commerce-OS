// Handler: integration.sync — provider sync started from
// POST /integrations/:provider/sync (§12.2). Idempotent: re-running a
// carrier sync re-applies the latest tracking state, which is itself a
// no-op when nothing changed (shipmentsService.applyCarrierStatus).
// Payload: { workspaceId, provider, kind? }.
//   carrier  — pull the latest tracking state for every open shipment
//              (delivered / cancelled / returned_to_sender are final).
//   whatsapp — the mock adapter has no provider-side state to pull;
//              the sync just counts the workspace's local templates so
//              the job result is honest about what was done.
import Shipment from '../../models/Shipment.js';
import WhatsAppTemplate from '../../models/WhatsAppTemplate.js';
import { syncShipment } from '../../services/shipmentsService.js';
import { ApiError } from '../../../../../packages/shared/src/errors.js';

const FINAL_SHIPMENT_STATUSES = ['delivered', 'cancelled', 'returned_to_sender'];

export async function syncIntegration(payload) {
  const { workspaceId, provider } = payload ?? {};
  if (provider === 'carrier') {
    const open = await Shipment.find({
      workspaceId,
      status: { $nin: FINAL_SHIPMENT_STATUSES },
      deletedAt: null,
    })
      .select('_id trackingNumber')
      .lean();
    let synced = 0;
    const failures = [];
    for (const s of open) {
      try {
        await syncShipment(workspaceId, String(s._id), null);
        synced += 1;
      } catch (err) {
        failures.push({ shipmentId: String(s._id), error: String(err?.message || 'Sync failed') });
      }
    }
    return { provider, total: open.length, synced, failures };
  }
  if (provider === 'whatsapp') {
    const templates = await WhatsAppTemplate.countDocuments({ workspaceId });
    return {
      provider,
      templates,
      note: 'No provider-side sync for the mock WhatsApp adapter; local templates counted.',
    };
  }
  throw ApiError.notImplemented(`Integration sync is not implemented for provider: ${provider}`);
}

export default syncIntegration;
