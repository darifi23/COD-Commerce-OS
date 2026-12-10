// Base adapter — SYSTEM_ARCHITECTURE.md §5. Every provider adapter
// extends this class (or implements the same method names). Business code
// depends on the interface; only adapters/ knows provider specifics.
// An adapter must NEVER log credentials or return them to callers.
export class BaseAdapter {
  constructor({ credentials = {}, config = {}, workspaceId = null } = {}) {
    this.credentials = credentials;
    this.config = config;
    this.workspaceId = workspaceId;
  }

  /** Provider key, e.g. 'whatsapp', 'mock'. */
  get provider() {
    return 'base';
  }

  /** Adapter implementation label: 'mock' or the real provider name. */
  get adapterName() {
    return 'base';
  }

  /** True only for the labelled mock/test adapters — never live. */
  get isMock() {
    return this.adapterName === 'mock';
  }

  /**
   * Verify the stored credentials against the provider (or the mock's
   * documented rules). Must pass before an integration is shown as
   * `connected`. Returns { ok: true, detail } or throws/returns
   * { ok: false, error } — never throws a raw provider secret.
   */
  async healthCheck() {
    throw new Error(`${this.provider} adapter does not implement healthCheck()`);
  }

  /** Verify a webhook signature for this provider (raw body, header). */
  verifyWebhookSignature(_rawBody, _signature, _secret) {
    return false;
  }
}

export default BaseAdapter;
