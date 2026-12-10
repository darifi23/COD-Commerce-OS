// Handler: carrier.sync — pull the latest tracking state for one
// shipment and apply it (shipment status + order status via the normal
// transition map). Idempotent: applying the same carrier status twice
// is a no-op (the service checks the current state first).
// Payload: { workspaceId, shipmentId }.
import { syncShipment } from '../../services/shipmentsService.js';

export async function syncShipmentTracking(payload) {
  const { workspaceId, shipmentId } = payload ?? {};
  return syncShipment(workspaceId, shipmentId, null);
}

export default syncShipmentTracking;
