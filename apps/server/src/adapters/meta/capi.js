// Meta Conversions API adapter — Phase 4 §4.7. PREPARED ONLY (interface +
// stub). Not implemented, not claimed as working: every method returns
// 501 NOT_IMPLEMENTED. Design rule (SYSTEM_ARCHITECTURE §5.6): a
// `Purchase` event may only ever be sent for a DELIVERED/SETTLED order —
// never for a merely-created COD order, which would corrupt the
// merchant's ad optimisation. When it is built, events go through the
// jobs queue and only fire on delivered/settled orders.
import { BaseAdapter } from '../base.js';
import { ApiError } from '../../../../../packages/shared/src/errors.js';

export class MetaCapiAdapter extends BaseAdapter {
  get provider() {
    return 'meta_capi';
  }

  get adapterName() {
    return 'meta_capi';
  }

  get isImplemented() {
    return false;
  }

  async sendEvent({ eventName, order }) {
    throw ApiError.notImplemented(
      `Meta Conversions API is not implemented (prepared only). Refusing to send ${eventName} for order ${order?.orderNumber ?? 'unknown'} — no event was sent.`,
    );
  }

  async healthCheck() {
    return {
      ok: false,
      error: 'Meta Conversions API is not implemented (prepared only, Phase 4 §4.7)',
    };
  }
}

export default MetaCapiAdapter;
