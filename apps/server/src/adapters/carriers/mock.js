// MOCK carrier adapter — the ONLY carrier adapter in Phase 4 (see the
// blocker note in adapters/carriers/base.js). Labelled `mock` everywhere;
// it makes NO network calls. It proves the adapter pattern end-to-end:
// deterministic tracking numbers, status transitions, cancellation, and
// COD settlement data shaped for the Phase 3 reconciliation flow.
//
// Deterministic rules (tests rely on them):
//   - trackingNumber = `MOCK-<orderNumber>` (e.g. MOCK-CMD-000001)
//   - externalShipmentId = `mock_<shipmentNumber>` (e.g. mock_SHP-CMD-000001)
//   - shippingCostMinor = 2500 (flat mock rate — a placeholder, not a real
//     carrier tariff; the real tariff comes from the chosen carrier)
//   - trackShipment: 'created' → 'in_transit' for a live shipment; a
//     tracking number ending in '-DELIVERED' reports 'delivered'.
//   - cancelShipment always succeeds for a non-delivered shipment.
// Webhook payload shape (documented mock contract — see docs:
// POST /api/v1/webhooks/carriers/mock):
//   { eventId, trackingNumber, status, occurredAt?, codAmountMinor? }
//   status ∈ created|picked_up|in_transit|out_for_delivery|
//            delivery_problem|delivered|returned_to_sender|cancelled
// Signature: the mock accepts an HMAC-SHA256 signature when a webhook
// secret is configured (header X-Carrier-Signature); with no secret
// configured it accepts unsigned payloads (dev only — production carriers
// must verify).
import crypto from 'node:crypto';
import { CarrierAdapter, CARRIER_SHIPMENT_STATUSES } from './base.js';

export const MOCK_SHIPPING_COST_MINOR = 2500;

export class MockCarrierAdapter extends CarrierAdapter {
  get adapterName() {
    return 'mock';
  }

  get carrierCode() {
    return 'mock';
  }

  async healthCheck() {
    // The mock needs no credentials; it is always "reachable".
    return { ok: true, detail: 'Mock carrier adapter: no live call made (test adapter)' };
  }

  trackingFor(orderNumber) {
    return `MOCK-${orderNumber}`;
  }

  async createShipment({ order, recipient: _recipient, codAmountMinor, currency = 'MAD' }) {
    const trackingNumber = this.trackingFor(order.orderNumber);
    const shipmentNumber = `SHP-${order.orderNumber}`;
    return {
      trackingNumber,
      externalShipmentId: `mock_${shipmentNumber}`,
      shipmentNumber,
      labelUrl: null,
      shippingCostMinor: MOCK_SHIPPING_COST_MINOR,
      codAmountMinor,
      currency,
      status: 'created',
    };
  }

  async trackShipment({ trackingNumber }) {
    if (!trackingNumber) throw new Error('trackingNumber is required');
    const delivered = String(trackingNumber).endsWith('-DELIVERED');
    const status = delivered ? 'delivered' : 'in_transit';
    return {
      trackingNumber,
      status,
      occurredAt: new Date(),
      events: [{ status, label: delivered ? 'Delivered' : 'In transit', at: new Date().toISOString() }],
      raw: { adapter: 'mock', trackingNumber, status },
    };
  }

  async cancelShipment({ externalShipmentId, trackingNumber }) {
    if (!externalShipmentId && !trackingNumber)
      throw new Error('externalShipmentId or trackingNumber required');
    return {
      cancelled: true,
      status: 'cancelled',
      externalShipmentId: externalShipmentId ?? null,
      trackingNumber: trackingNumber ?? null,
    };
  }

  async getCodSettlementData({ trackingNumbers = [] }) {
    // Mock: every tracked parcel reports its COD as collected by the
    // carrier but NOT settled — settlement only ever happens via an
    // explicit CarrierPayout (Phase 3 finance rule, never auto-settled).
    return {
      settlements: trackingNumbers.map((trackingNumber) => ({
        trackingNumber,
        collectedMinor: null,
        settledMinor: 0,
        status: 'awaiting_payout',
      })),
      note: 'Mock carrier: no live settlement data; use a CarrierPayout to settle.',
    };
  }
}

/** Map a mock webhook status string to a Shipment status (or null if unknown). */
export function normaliseMockStatus(status) {
  if (!status) return null;
  const s = String(status).toLowerCase();
  return CARRIER_SHIPMENT_STATUSES.includes(s) ? s : null;
}

export function mockTrackingHash(seed) {
  return crypto.createHash('sha256').update(String(seed)).digest('hex').slice(0, 12);
}

export default MockCarrierAdapter;
