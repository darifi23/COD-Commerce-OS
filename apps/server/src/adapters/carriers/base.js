// Carrier adapter interface — SYSTEM_ARCHITECTURE.md §5.1.
// Every carrier implements these methods; business code (shipmentsService,
// webhookService) depends only on this interface.
//
// BLOCKER (Phase 4, 2026-12-10): Waha has NOT chosen a first carrier and
// no carrier account/sandbox exists. Only the `mock` adapter is
// implemented. A web search on 2026-12-10 found no verifiable public
// sandbox/docs for Amana (Barid Al-Maghrib); do not add a live carrier
// adapter until its real docs/sandbox are verified and credentials exist.
import { BaseAdapter } from '../base.js';

export const CARRIER_SHIPMENT_STATUSES = Object.freeze([
  'created',
  'label_printed',
  'picked_up',
  'in_transit',
  'out_for_delivery',
  'delivery_problem',
  'delivered',
  'returned_to_sender',
  'cancelled',
]);

export class CarrierAdapter extends BaseAdapter {
  get provider() {
    return 'carrier';
  }

  /**
   * Create a shipment with the carrier.
   * @returns {Promise<{trackingNumber, externalShipmentId, labelUrl,
   *   shippingCostMinor, status}>} — shippingCostMinor is what the
   *   merchant pays the carrier (integer centimes).
   */
  async createShipment({
    order: _order,
    recipient: _recipient,
    codAmountMinor: _codAmountMinor,
    currency: _currency = 'MAD',
  }) {
    throw new Error(`${this.adapterName} carrier adapter does not implement createShipment`);
  }

  /** Latest tracking state for a tracking number. */
  async trackShipment({ trackingNumber: _trackingNumber }) {
    throw new Error(`${this.adapterName} carrier adapter does not implement trackShipment`);
  }

  /** Cancel a shipment that has not been picked up / delivered. */
  async cancelShipment({ externalShipmentId: _externalShipmentId, trackingNumber: _trackingNumber }) {
    throw new Error(`${this.adapterName} carrier adapter does not implement cancelShipment`);
  }

  /**
   * Pull the latest delivery state and return the normalised status the
   * caller should apply (same shape as trackShipment).
   */
  async syncDeliveryStatus({ trackingNumber, externalShipmentId }) {
    return this.trackShipment({ trackingNumber, externalShipmentId });
  }

  /**
   * COD settlement data for reconciliation: what the carrier reports as
   * collected/settled for the given shipments. Returns
   * { settlements: [{ trackingNumber, collectedMinor, settledMinor,
   *   status }], note }. The mock returns the shipment's COD as
   * collected-but-unsettled; NOTHING here ever settles an order — only
   * an explicit CarrierPayout (Phase 3) does that.
   */
  async getCodSettlementData({ trackingNumbers: _trackingNumbers = [] }) {
    throw new Error(`${this.adapterName} carrier adapter does not implement getCodSettlementData`);
  }

  /**
   * Normalise a carrier webhook payload into
   * { eventId, trackingNumber, status, occurredAt, codAmountMinor? }.
   * The mock payload shape is documented in adapters/carriers/mock.js.
   */
  normaliseWebhookEvent(rawEvent) {
    return {
      eventId: rawEvent?.eventId ?? rawEvent?.id ?? null,
      trackingNumber: rawEvent?.trackingNumber ?? rawEvent?.tracking_number ?? null,
      status: rawEvent?.status ?? null,
      occurredAt: rawEvent?.occurredAt ? new Date(rawEvent.occurredAt) : new Date(),
      codAmountMinor: rawEvent?.codAmountMinor ?? null,
    };
  }
}

export default CarrierAdapter;
