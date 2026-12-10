// Carrier adapter interface — SYSTEM_ARCHITECTURE.md §5.1.
// Every carrier implements these methods; business code (shipmentsService,
// webhookService) depends only on this interface.
//
// Sendit is the first live carrier (chosen 2026-12-10, adapter in
// adapters/carriers/sendit.js, built against Sendit's documented API
// surface via its official WooCommerce plugin). It has NEVER been
// exercised against Sendit — no merchant account/keys exist yet — so
// every live path is tested with mocked HTTP only. The `mock` adapter
// remains the labelled test carrier.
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

  /**
   * Download a parcel's shipping label. Optional: only adapters whose
   * carrier exposes labels implement it (Sendit: GET
   * /deliveries/getlabels). Returns { pdf: Buffer, contentType } or
   * { labelUrl }.
   */
  async getLabels({ externalShipmentId: _externalShipmentId, trackingNumber: _trackingNumber }) {
    throw new Error(`${this.adapterName} carrier adapter does not implement getLabels`);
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
