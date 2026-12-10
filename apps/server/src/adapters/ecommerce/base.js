// E-commerce adapter interfaces — Phase 4 §4.6. Interfaces only:
// YouCan and Shopify adapters are DEFINED here (order sync, product sync,
// webhook verification) with NOT_IMPLEMENTED methods. No live calls, no
// fake connected states — the UI must show both platforms as not
// connected until a real implementation + credentials exist.
//
// Imported orders must go through the SAME ordersService.createOrder as
// manual/CSV orders (SYSTEM_ARCHITECTURE §5.4), so duplicate detection,
// phone normalisation, and validation cannot be bypassed. `externalOrderId`
// + `source` ('youcan' | 'shopify') identify origin.
import { BaseAdapter } from '../base.js';
import { ApiError } from '../../../../../packages/shared/src/errors.js';

export class EcommerceAdapter extends BaseAdapter {
  get provider() {
    return 'ecommerce';
  }

  /** Fetch new/updated orders from the platform since `since` (ISO date). */
  async fetchOrders({ since: _since = null } = {}) {
    throw ApiError.notImplemented(`${this.adapterName} ecommerce adapter: fetchOrders is not implemented`);
  }

  /** Push an order status update to the platform. */
  async pushOrderStatus({ externalOrderId: _externalOrderId, status: _status }) {
    throw ApiError.notImplemented(
      `${this.adapterName} ecommerce adapter: pushOrderStatus is not implemented`,
    );
  }

  /** Fetch the platform's product catalogue (for product sync). */
  async fetchProducts() {
    throw ApiError.notImplemented(`${this.adapterName} ecommerce adapter: fetchProducts is not implemented`);
  }

  /** Push a product/stock update to the platform. */
  async pushProduct({ externalProductId: _externalProductId, stockQuantity: _stockQuantity }) {
    throw ApiError.notImplemented(`${this.adapterName} ecommerce adapter: pushProduct is not implemented`);
  }

  /**
   * Normalise a platform order payload into the shape
   * ordersService.createOrder expects:
   * { externalOrderId, customer: { name, phone, city, address, email? },
   *   items: [{ variantSku, quantity }], discountMinor?, shippingFeeMinor?,
   *   notes?, source } — variant resolution by SKU happens in the service.
   */
  normaliseOrder(_rawOrder) {
    throw ApiError.notImplemented(`${this.adapterName} ecommerce adapter: normaliseOrder is not implemented`);
  }

  async healthCheck() {
    return { ok: false, error: `${this.adapterName} ecommerce adapter is not implemented (interface only)` };
  }
}

// YouCan (youcan.shop / youcan.com) — Moroccan e-commerce platform.
// Interface only in Phase 4; no credentials, no sandbox exercised.
export class YouCanAdapter extends EcommerceAdapter {
  get adapterName() {
    return 'youcan';
  }

  get provider() {
    return 'youcan';
  }
}

// Shopify — interface only in Phase 4; no credentials, no sandbox exercised.
export class ShopifyAdapter extends EcommerceAdapter {
  get adapterName() {
    return 'shopify';
  }

  get provider() {
    return 'shopify';
  }
}

export default EcommerceAdapter;
