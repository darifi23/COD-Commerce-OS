// Sendit carrier adapter — the FIRST live carrier for COD Commerce OS
// API surface as evidenced by Sendit's official WooCommerce plugin
// ("Sendit.ma for WooCommerce", wordpress.org/plugins/sendit-ma-integration,
// read 2026-12-10) and the Storeep/Dropify Sendit help pages:
//
//   POST https://app.sendit.ma/api/v1/login
//     — public key + secret key, in exchange for a session token.
//   GET  https://app.sendit.ma/api/v1/districts
//     — cities/districts and rates; fetched on connect, refreshed weekly.
//   POST https://app.sendit.ma/api/v1/deliveries
//     — recipient name/phone/address, order reference, items +
//       quantities, amount to collect, parcel options. A creation that
//       gets no answer is retried by first searching this endpoint by
//       the recipient's phone number for a parcel that may already exist.
//   GET / PUT https://app.sendit.ma/api/v1/deliveries/{code}
//     — fetch / update a parcel's options by its code.
//   GET  https://app.sendit.ma/api/v1/deliveries/getlabels
//     — download a label for a parcel code.
//
// Webhook (inbound): Sendit calls the merchant's webhook URL, which
// carries a token (`?token=…`); requests without a valid token are
// rejected. Notifications carry the parcel in `code` and the new status
// in `newStatus` (the plugin also reads `reference`/`status`, possibly
// nested in a `data`/`delivery` object, or sent as a form — plugin
// changelog v2.2.11).
//
// EVIDENCE GAPS — marked [AMBIGUOUS] below. The public plugin page
// documents the ENDPOINTS and the DATA that crosses them, but not the
// exact JSON field names of the login body, the auth header, the
// delivery body, or the districts response. Where a field name is not
// evidenced, the most conservative name is chosen and flagged; verify
// each [AMBIGUOUS] field against a real Sendit account before going
// live (the adapter has NEVER been exercised against Sendit — no keys
// exist yet, see the blocker note in adapters/carriers/base.js).
//
// There is NO Sendit settlement API. getCodSettlementData() throws
// NOT_IMPLEMENTED and points at the remittance-statement CSV import
// (services/senditService.importSenditStatement). Nothing in this
// adapter ever settles money.
//
// The HTTP client is injected (fetch-compatible) so tests mock HTTP —
// this adapter makes NO live network call unless constructed with the
// real global fetch AND real credentials.
import { CarrierAdapter, CARRIER_SHIPMENT_STATUSES } from './base.js';
import { ApiError } from '../../../../../packages/shared/src/errors.js';
import { normalizeMoroccanPhone } from '../../../../../packages/shared/src/phone.js';
import logger from '../../utils/logger.js';

export const SENDIT_BASE_URL = 'https://app.sendit.ma/api/v1';

/** Max COD per parcel: 5,000 MAD = 500,000 centimes (Sendit limit). */
export const SENDIT_MAX_COD_MINOR = 500000;

/** Test parcel: 1 MAD = 100 centimes, never for pickup. */
export const SENDIT_TEST_PARCEL_AMOUNT_MINOR = 100;
export const SENDIT_TEST_PARCEL_NAME = 'TEST — NE PAS RAMASSER';

/** Cities where Sendit requires a neighbourhood per parcel. */
export const SENDIT_NEIGHBOURHOOD_CITIES = Object.freeze(['casablanca', 'mohammedia']);

/**
 * Map a Sendit status label to a canonical shipment status (or null).
 * Sendit reports statuses in French (plugin changelog v2.2.11: "Livré"
 * completes the order, "Annulé" cancels it) — the English canonical
 * names are accepted too, for forward-compatibility. Unknown labels
 * return null and are never invented into a status.
 */
export function mapSenditStatus(rawStatus) {
  if (!rawStatus) return null;
  const s = String(rawStatus).trim().toLowerCase();
  const map = {
    // English canonical (accepted as-is).
    created: 'created',
    label_printed: 'label_printed',
    picked_up: 'picked_up',
    in_transit: 'in_transit',
    out_for_delivery: 'out_for_delivery',
    delivery_problem: 'delivery_problem',
    delivered: 'delivered',
    returned_to_sender: 'returned_to_sender',
    cancelled: 'cancelled',
    // French labels reported by Sendit (plugin changelog + Storeep help).
    'en attente': 'created',
    'créé': 'created',
    'crée': 'created',
    'ramassé': 'picked_up',
    'ramasse': 'picked_up',
    'récupéré': 'picked_up',
    'recupere': 'picked_up',
    'en cours de livraison': 'in_transit',
    'en transit': 'in_transit',
    'en cours': 'in_transit',
    'expédié': 'in_transit',
    'expedie': 'in_transit',
    'en cours de distribution': 'out_for_delivery',
    'livré': 'delivered',
    'livre': 'delivered',
    'non joignable': 'delivery_problem',
    'injoignable': 'delivery_problem',
    'non joint': 'delivery_problem',
    'échec de livraison': 'delivery_problem',
    'echec de livraison': 'delivery_problem',
    'problème de livraison': 'delivery_problem',
    'probleme de livraison': 'delivery_problem',
    'refusé': 'returned_to_sender',
    'refuse': 'returned_to_sender',
    'rejeté': 'returned_to_sender',
    'rejete': 'returned_to_sender',
    'retourné': 'returned_to_sender',
    'retourne': 'returned_to_sender',
    'retour': 'returned_to_sender',
    'annulé': 'cancelled',
    'annule': 'cancelled',
  };
  if (CARRIER_SHIPMENT_STATUSES.includes(s)) return s;
  return map[s] ?? null;
}

/** Sendit wants Moroccan numbers in 0XXXXXXXXX format (Dropify/Storeep docs). */
export function toSenditPhone(phone) {
  const normalized = normalizeMoroccanPhone(phone);
  if (!normalized) return null;
  return `0${normalized.slice(4)}`;
}

/** Parse a "24h" / "24-48h" / "48-96h" delivery window into day bounds. */
export function parseDeliveryWindow(value) {
  if (value === null || value === undefined) return { minDays: null, maxDays: null };
  if (typeof value === 'object') {
    return {
      minDays: Number.isInteger(value.min) ? value.min : null,
      maxDays: Number.isInteger(value.max) ? value.max : null,
    };
  }
  const m = String(value).match(/(\d+)\s*(?:-\s*(\d+))?\s*h/i);
  if (!m) return { minDays: null, maxDays: null };
  const minHours = Number(m[1]);
  const maxHours = m[2] ? Number(m[2]) : minHours;
  return { minDays: Math.ceil(minHours / 24), maxDays: Math.ceil(maxHours / 24) };
}

/** MAD (possibly fractional) → integer centimes, or null when absent. */
export function madToMinor(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 100);
}

function safeErrorDetail(text, fallback) {
  // Provider error bodies are shown to the merchant in `lastError` —
  // keep them short and never echo a request body (it may hold keys).
  if (!text) return fallback;
  const trimmed = String(text).trim().slice(0, 300);
  try {
    const parsed = JSON.parse(trimmed);
    const msg = parsed?.message ?? parsed?.error?.message ?? parsed?.error;
    if (typeof msg === 'string' && msg) return msg.slice(0, 300);
  } catch {
    // Not JSON — use the raw text if it looks like a plain message.
  }
  return trimmed || fallback;
}

export class SenditCarrierAdapter extends CarrierAdapter {
  get adapterName() {
    return 'sendit';
  }

  get carrierCode() {
    return 'sendit';
  }

  constructor({ credentials = {}, config = {}, workspaceId = null, fetchImpl = null } = {}) {
    super({ credentials, config, workspaceId });
    // fetch-compatible HTTP client (global fetch in production; a stub in
    // tests). Never a live call without real credentials.
    this.fetchImpl = fetchImpl || globalThis.fetch?.bind(globalThis);
    this.sessionToken = null;
    this.sessionExpiresAt = null;
  }

  get publicKey() {
    return this.credentials?.publicKey ?? this.credentials?.public_key ?? null;
  }

  get secretKey() {
    return this.credentials?.secretKey ?? this.credentials?.secret_key ?? null;
  }

  // -- HTTP ---------------------------------------------------------------

  async request(path, { method = 'GET', body = null, auth = true, retryOn401 = true } = {}) {
    if (!this.fetchImpl) throw new ApiError(502, 'No HTTP client available for Sendit', 'PROVIDER_ERROR');
    if (auth) await this.ensureSession();
    const headers = { 'Content-Type': 'application/json' };
    // [AMBIGUOUS] The plugin page evidences a session token from /login
    // but not the header that carries it. Bearer is the conservative
    // choice; verify against a real account before going live.
    if (auth && this.sessionToken) headers.Authorization = `Bearer ${this.sessionToken}`;
    let res;
    try {
      res = await this.fetchImpl(`${SENDIT_BASE_URL}${path}`, {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(15000),
      });
    } catch (err) {
      throw new ApiError(502, `Sendit request failed: ${err.message}`, 'PROVIDER_ERROR');
    }
    if (res.status === 401 && auth && retryOn401) {
      // Session expired — log in once more and retry exactly once.
      this.sessionToken = null;
      this.sessionExpiresAt = null;
      return this.request(path, { method, body, auth, retryOn401: false });
    }
    const text = await res.text();
    if (!res.ok) {
      throw new ApiError(
        502,
        `Sendit request failed (HTTP ${res.status}): ${safeErrorDetail(text, 'Provider error')}`,
        'PROVIDER_ERROR',
      );
    }
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }

  async ensureSession() {
    if (this.sessionToken && (!this.sessionExpiresAt || this.sessionExpiresAt > Date.now())) return;
    await this.login();
  }

  /**
   * POST /login — public + secret key in exchange for a session token.
   * [AMBIGUOUS] The plugin page evidences the endpoint and that keys are
   * exchanged for a session token, but not the login body's field names.
   * `public_key` / `secret_key` (snake_case, matching the plugin's
   * SENDIT_MA_PUBLIC_KEY / SENDIT_MA_SECRET_KEY constants) is the
   * conservative choice. The response token field is read flexibly
   * (token / access_token / session_token, top-level or under `data`).
   */
  async login() {
    if (!this.publicKey || !this.secretKey) {
      throw new ApiError(
        502,
        'Sendit credentials are missing (publicKey and secretKey are required)',
        'PROVIDER_ERROR',
      );
    }
    let data;
    try {
      const res = await this.fetchImpl(`${SENDIT_BASE_URL}/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ public_key: this.publicKey, secret_key: this.secretKey }),
        signal: AbortSignal.timeout(15000),
      });
      const text = await res.text();
      if (!res.ok) {
        throw new ApiError(
          502,
          `Sendit login failed (HTTP ${res.status}): ${safeErrorDetail(text, 'Invalid Sendit keys')}`,
          'PROVIDER_ERROR',
        );
      }
      data = text ? JSON.parse(text) : {};
    } catch (err) {
      if (err instanceof ApiError) throw err;
      throw new ApiError(502, `Sendit login failed: ${err.message}`, 'PROVIDER_ERROR');
    }
    const token =
      data?.token ?? data?.access_token ?? data?.session_token ?? data?.data?.token ?? data?.data?.access_token;
    if (!token || typeof token !== 'string') {
      throw new ApiError(502, 'Sendit login returned no session token', 'PROVIDER_ERROR');
    }
    this.sessionToken = token;
    const expiresIn = data?.expires_in ?? data?.data?.expires_in;
    this.sessionExpiresAt =
      Number.isFinite(Number(expiresIn)) && Number(expiresIn) > 0
        ? Date.now() + Number(expiresIn) * 1000
        : null; // No expiry reported — the token lives until a 401 refreshes it.
    return token;
  }

  // -- Health check ---------------------------------------------------------

  async healthCheck() {
    try {
      await this.login();
      const districts = await this.listDistricts();
      return {
        ok: true,
        detail: `Sendit reachable — ${districts.length} district(s) listed`,
      };
    } catch (err) {
      // Never leak the keys/token in the health error: login/request
      // errors are already safe short strings by construction.
      return { ok: false, error: `Sendit health check failed: ${err.message}` };
    }
  }

  // -- Districts / rates ----------------------------------------------------

  /**
   * GET /districts — the list of cities/districts and rates.
   * [AMBIGUOUS] The response shape is not public: the list may be a bare
   * array or under `data`/`districts`, and per-district fields may use
   * several spellings. normaliseDistricts() accepts the plausible ones
   * and keeps unknown shapes out (a district without an id/name is
   * skipped, never invented).
   */
  async listDistricts() {
    const raw = await this.request('/districts');
    return normaliseDistricts(raw);
  }

  // -- Parcels ---------------------------------------------------------------

  /**
   * Find a parcel Sendit may already hold for this order — the plugin
   * workaround for a creation that got no answer: search by the
   * recipient's phone, then match the order reference client-side.
   * [AMBIGUOUS] The list endpoint's phone filter parameter is not
   * public; `phone` is the conservative name. A failed lookup never
   * blocks creation — it only means the duplicate check could not run.
   */
  async findExistingParcel({ phone, reference }) {
    const senditPhone = phone ? toSenditPhone(phone) : null;
    if (!senditPhone || !reference) return null;
    let raw;
    try {
      raw = await this.request(`/deliveries?phone=${encodeURIComponent(senditPhone)}`);
    } catch (err) {
      logger.warn('Sendit duplicate lookup failed; proceeding with creation', {
        message: err.message,
      });
      return null;
    }
    const list = Array.isArray(raw) ? raw : (raw?.data ?? raw?.deliveries ?? []);
    if (!Array.isArray(list)) return null;
    const match = list.find(
      (d) => String(d?.reference ?? d?.order_reference ?? '') === String(reference),
    );
    if (!match) return null;
    return {
      code: match.code ?? match.delivery_code ?? match.id ?? null,
      status: mapSenditStatus(match.status ?? match.newStatus ?? match.new_status),
      raw: match,
    };
  }

  buildDeliveryBody({ order, recipient, codAmountMinor, district, neighbourhood, items, options }) {
    // [AMBIGUOUS] The plugin page evidences WHAT is sent (recipient
    // name/phone/address, order reference, items + quantities, amount to
    // collect, parcel options) but not the exact JSON field names. The
    // names below are the conservative mapping; verify against a real
    // Sendit account before going live. Sendit collects in dirhams
    // (plugin FAQ), while this codebase stores integer centimes.
    const body = {
      name: recipient.name,
      phone: toSenditPhone(recipient.phone),
      address: recipient.address,
      reference: order.orderNumber,
      items: (items ?? []).map((it) => ({ name: it.name, quantity: it.quantity })),
      amount: codAmountMinor / 100,
      allow_try_on: options?.allowTryOn ?? false,
      allow_opening: options?.allowOpening ?? true,
    };
    // District: required per parcel. Send the provider district id when
    // known, else the district name — the id is what the synced
    // districts store, so it is preferred.
    if (district?.districtId) body.district_id = district.districtId;
    else if (district?.name) body.district = district.name;
    if (neighbourhood) body.neighbourhood = neighbourhood;
    if (recipient.city) body.city = recipient.city;
    const note = [order.notes, `Ref ${order.orderNumber}`].filter(Boolean).join(' — ');
    if (note) body.comment = note;
    return body;
  }

  validateCreateShipment({ recipient, codAmountMinor, district, isTest }) {
    if (!isTest) {
      if (!Number.isInteger(codAmountMinor) || codAmountMinor <= 0) {
        throw ApiError.unprocessable('COD amount must be a positive integer number of centimes', 'UNPROCESSABLE', [
          { field: 'codAmountMinor', message: 'COD amount must be positive' },
        ]);
      }
      if (codAmountMinor > SENDIT_MAX_COD_MINOR) {
        throw ApiError.unprocessable(
          'Sendit does not accept COD above 5,000 MAD per parcel — split the order or use another carrier',
          'SENDIT_COD_CAP_EXCEEDED',
          [
            {
              field: 'codAmountMinor',
              message: 'Sendit maximum COD is 5,000 MAD (500,000 centimes) per parcel',
            },
          ],
        );
      }
    }
    const senditPhone = toSenditPhone(recipient?.phone);
    if (!senditPhone) {
      throw ApiError.unprocessable(
        'Sendit requires a Moroccan phone number in 0XXXXXXXXX format — fix the customer phone on the order',
        'SENDIT_INVALID_PHONE',
        [{ field: 'phone', message: 'Moroccan phone number required (0XXXXXXXXX or +212)' }],
      );
    }
    if (!district || (!district.districtId && !district.name)) {
      throw ApiError.unprocessable(
        'A Sendit district is required for every parcel — pick a district (sync districts first if the list is empty)',
        'SENDIT_DISTRICT_REQUIRED',
        [{ field: 'districtId', message: 'Sendit district is required' }],
      );
    }
    if (!recipient?.name || !recipient?.address) {
      throw ApiError.unprocessable('Recipient name and address are required for a Sendit parcel', 'UNPROCESSABLE', [
        { field: 'recipient', message: 'Recipient name and address are required' },
      ]);
    }
    return senditPhone;
  }

  async createShipment({
    order,
    recipient,
    codAmountMinor,
    currency = 'MAD',
    district = null,
    neighbourhood = null,
    items = [],
    options = {},
    isTest = false,
  }) {
    if (currency && currency !== 'MAD') {
      throw ApiError.unprocessable('Sendit collects in dirhams (MAD) only', 'UNPROCESSABLE', [
        { field: 'currency', message: 'Only MAD is supported for Sendit' },
      ]);
    }
    this.validateCreateShipment({ recipient, codAmountMinor, district, isTest });
    const amountMinor = isTest ? SENDIT_TEST_PARCEL_AMOUNT_MINOR : codAmountMinor;
    const displayName = isTest ? SENDIT_TEST_PARCEL_NAME : recipient.name;
    // Idempotency (plugin workaround): a creation that got no answer may
    // already exist at Sendit — search by phone + reference first, so a
    // retry never creates a duplicate parcel.
    if (!isTest) {
      const existing = await this.findExistingParcel({ phone: recipient.phone, reference: order.orderNumber });
      if (existing?.code) {
        return {
          trackingNumber: existing.code,
          externalShipmentId: existing.code,
          labelUrl: null,
          shippingCostMinor: null,
          codAmountMinor: amountMinor,
          currency: 'MAD',
          status: existing.status ?? 'created',
          duplicate: true,
        };
      }
    }
    const body = this.buildDeliveryBody({
      order,
      recipient: { ...recipient, name: displayName },
      codAmountMinor: amountMinor,
      district,
      neighbourhood,
      items,
      options,
    });
    const data = await this.request('/deliveries', { method: 'POST', body });
    const parcel = data?.data ?? data ?? {};
    const code = parcel.code ?? parcel.delivery_code ?? parcel.id;
    if (!code) {
      throw new ApiError(502, 'Sendit parcel creation returned no delivery code', 'PROVIDER_ERROR');
    }
    return {
      trackingNumber: String(code),
      externalShipmentId: String(code),
      labelUrl: parcel.label_url ?? parcel.labelUrl ?? null,
      shippingCostMinor: madToMinor(parcel.shipping_cost ?? parcel.price ?? parcel.shippingCost),
      codAmountMinor: amountMinor,
      currency: 'MAD',
      status: mapSenditStatus(parcel.status ?? parcel.newStatus) ?? 'created',
      duplicate: false,
    };
  }

  /**
   * The 1 MAD test parcel ("TEST — NE PAS RAMASSER", not for pickup):
   * verifies the connection without shipping a real order. Creates NO
   * local shipment/order/ledger record — that gating lives in the
   * service layer (services/senditService.createTestParcel).
   */
  async createTestParcel({ district, neighbourhood = null, phone, address, city = null }) {
    const recipient = { name: SENDIT_TEST_PARCEL_NAME, phone, address };
    this.validateCreateShipment({
      recipient,
      codAmountMinor: SENDIT_TEST_PARCEL_AMOUNT_MINOR,
      district,
      isTest: true,
    });
    const body = this.buildDeliveryBody({
      order: { orderNumber: 'TEST', notes: 'TEST — NE PAS RAMASSER — do not pick up' },
      recipient,
      codAmountMinor: SENDIT_TEST_PARCEL_AMOUNT_MINOR,
      district,
      neighbourhood,
      items: [{ name: SENDIT_TEST_PARCEL_NAME, quantity: 1 }],
      options: {},
    });
    if (city) body.city = city;
    const data = await this.request('/deliveries', { method: 'POST', body });
    const parcel = data?.data ?? data ?? {};
    const code = parcel.code ?? parcel.delivery_code ?? parcel.id;
    if (!code) {
      throw new ApiError(502, 'Sendit test parcel creation returned no delivery code', 'PROVIDER_ERROR');
    }
    return {
      code: String(code),
      trackingNumber: String(code),
      externalShipmentId: String(code),
      status: mapSenditStatus(parcel.status ?? parcel.newStatus) ?? 'created',
      amountMinor: SENDIT_TEST_PARCEL_AMOUNT_MINOR,
      isTest: true,
    };
  }

  /** GET /deliveries/{code} — fetch a parcel by its Sendit code. */
  async getShipment({ code, trackingNumber }) {
    const id = code ?? trackingNumber;
    if (!id) throw new Error('code or trackingNumber is required');
    const data = await this.request(`/deliveries/${encodeURIComponent(String(id))}`);
    const parcel = data?.data ?? data ?? {};
    return {
      code: String(parcel.code ?? parcel.delivery_code ?? id),
      status: mapSenditStatus(parcel.status ?? parcel.newStatus ?? parcel.new_status),
      raw: parcel,
    };
  }

  /** GET /deliveries/{code} via the base trackShipment interface. */
  async trackShipment({ trackingNumber }) {
    const found = await this.getShipment({ code: trackingNumber });
    return {
      trackingNumber: found.code,
      status: found.status ?? 'created',
      occurredAt: new Date(),
      events: [{ status: found.status ?? 'created', label: found.status ?? 'created', at: new Date().toISOString() }],
      raw: found.raw,
    };
  }

  /**
   * PUT /deliveries/{code} — update a parcel's options (amount to
   * collect, try-on/opening) while it has not been picked up.
   */
  async updateShipment({ code, trackingNumber, codAmountMinor, options = {} }) {
    const id = code ?? trackingNumber;
    if (!id) throw new Error('code or trackingNumber is required');
    const body = {};
    if (Number.isInteger(codAmountMinor)) {
      if (codAmountMinor > SENDIT_MAX_COD_MINOR) {
        throw ApiError.unprocessable(
          'Sendit does not accept COD above 5,000 MAD per parcel',
          'SENDIT_COD_CAP_EXCEEDED',
          [{ field: 'codAmountMinor', message: 'Sendit maximum COD is 5,000 MAD per parcel' }],
        );
      }
      body.amount = codAmountMinor / 100;
    }
    if (options.allowTryOn !== undefined) body.allow_try_on = options.allowTryOn;
    if (options.allowOpening !== undefined) body.allow_opening = options.allowOpening;
    const data = await this.request(`/deliveries/${encodeURIComponent(String(id))}`, {
      method: 'PUT',
      body,
    });
    const parcel = data?.data ?? data ?? {};
    return {
      code: String(parcel.code ?? parcel.delivery_code ?? id),
      status: mapSenditStatus(parcel.status ?? parcel.newStatus),
      raw: parcel,
    };
  }

  async cancelShipment({ externalShipmentId, trackingNumber }) {
    const id = externalShipmentId ?? trackingNumber;
    if (!id) throw new Error('externalShipmentId or trackingNumber required');
    // Sendit has no documented dedicated cancel endpoint in the plugin
    // evidence; the parcel is cancelled by updating it to the cancelled
    // status. [AMBIGUOUS] — verify against a real account; if Sendit
    // exposes a DELETE /deliveries/{code}, prefer it.
    const data = await this.request(`/deliveries/${encodeURIComponent(String(id))}`, {
      method: 'PUT',
      body: { status: 'cancelled' },
    });
    const parcel = data?.data ?? data ?? {};
    return {
      cancelled: true,
      status: mapSenditStatus(parcel.status ?? parcel.newStatus) ?? 'cancelled',
      externalShipmentId: String(id),
      trackingNumber: String(id),
    };
  }

  /**
   * GET /deliveries/getlabels — download a parcel's label.
   * Returns { pdf: Buffer, contentType } for a binary PDF, or
   * { labelUrl } when Sendit answers with a download URL instead.
   */
  async getLabels({ code, trackingNumber }) {
    const id = code ?? trackingNumber;
    if (!id) throw new Error('code or trackingNumber is required');
    if (!this.fetchImpl) throw new ApiError(502, 'No HTTP client available for Sendit', 'PROVIDER_ERROR');
    await this.ensureSession();
    const url = `${SENDIT_BASE_URL}/deliveries/getlabels?code=${encodeURIComponent(String(id))}`;
    const res = await this.fetchImpl(url, {
      headers: { Authorization: `Bearer ${this.sessionToken}` },
      signal: AbortSignal.timeout(15000),
    });
    if (res.status === 401) {
      this.sessionToken = null;
      this.sessionExpiresAt = null;
      return this.getLabels({ code: id });
    }
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new ApiError(
        502,
        `Sendit label download failed (HTTP ${res.status}): ${safeErrorDetail(text, 'Provider error')}`,
        'PROVIDER_ERROR',
      );
    }
    const contentType = res.headers?.get?.('content-type') || '';
    if (contentType.includes('application/pdf')) {
      const buffer = Buffer.from(await res.arrayBuffer());
      return { pdf: buffer, contentType: 'application/pdf' };
    }
    const text = await res.text();
    try {
      const parsed = JSON.parse(text);
      const labelUrl = parsed?.label_url ?? parsed?.url ?? parsed?.data?.label_url ?? parsed?.data?.url;
      if (labelUrl) return { labelUrl: String(labelUrl) };
    } catch {
      // Not JSON — treat the body as a URL when it looks like one.
      if (/^https?:\/\//.test(text.trim())) return { labelUrl: text.trim() };
    }
    throw new ApiError(502, 'Sendit label download returned an unexpected response', 'PROVIDER_ERROR');
  }

  /**
   * NO settlement API exists at Sendit. Settlement happens only via the
   * remittance-statement CSV import (services/senditService) and the
   * existing CarrierPayout flow — never here.
   */
  async getCodSettlementData() {
    throw ApiError.notImplemented(
      'Sendit has no settlement API — import a Sendit remittance statement CSV to settle delivered orders',
    );
  }

  /**
   * Normalise a Sendit webhook payload. Per plugin changelog v2.2.11
   * the parcel arrives in `code` and the new status in `newStatus`;
   * the plugin also reads `reference`/`status`, possibly inside a
   * `data`/`delivery` object, or sent as a form.
   */
  normaliseWebhookEvent(rawEvent) {
    const payload = rawEvent?.data ?? rawEvent?.delivery ?? rawEvent ?? {};
    const code = payload.code ?? payload.delivery_code ?? payload.trackingNumber ?? payload.tracking_number ?? null;
    const reference = payload.reference ?? payload.order_reference ?? payload.orderNumber ?? null;
    const statusRaw = payload.newStatus ?? payload.new_status ?? payload.status ?? null;
    return {
      eventId: payload.eventId ?? payload.event_id ?? payload.id ?? null,
      trackingNumber: code ? String(code) : null,
      reference: reference ? String(reference) : null,
      status: mapSenditStatus(statusRaw),
      statusRaw: statusRaw ? String(statusRaw) : null,
      occurredAt: payload.occurredAt
        ? new Date(payload.occurredAt)
        : payload.timestamp
          ? new Date(Number(payload.timestamp) * 1000)
          : new Date(),
      codAmountMinor: payload.codAmountMinor ?? madToMinor(payload.amount ?? payload.cod_amount),
    };
  }

  verifyWebhookSignature() {
    // Sendit webhooks are authenticated by the token in the webhook URL
    // (?token=…), not by an HMAC signature — see
    // webhookService.verifySenditWebhookToken.
    return false;
  }
}

/**
 * Normalise a GET /districts response into
 * [{ districtId, name, nameAr, city, rateMinor, deliveryDaysMin,
 *    deliveryDaysMax, isNeighbourhood }].
 * The Casablanca tariff from research (19 DH Casa / 35 DH big cities /
 * 39–45 DH remote) is REFERENCE ONLY and is never hardcoded here — the
 * synced districts are the source of truth for rates.
 */
export function normaliseDistricts(raw) {
  const list = Array.isArray(raw) ? raw : (raw?.data ?? raw?.districts ?? []);
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const d of list) {
    if (!d || typeof d !== 'object') continue;
    const districtId = d.id ?? d.code ?? d.district_id ?? d.districtId;
    const name = d.name ?? d.label ?? d.district ?? null;
    if (districtId === null || districtId === undefined || !name) continue;
    const city = d.city ?? d.ville ?? d.city_name ?? null;
    const { minDays, maxDays } = parseDeliveryWindow(
      d.delivery_time ?? d.deliveryTime ?? d.delay ?? d.delivery_days ?? d.duree,
    );
    const cityNorm = String(city ?? '').trim().toLowerCase();
    out.push({
      districtId: String(districtId),
      name: String(name),
      nameAr: d.name_ar ?? d.ar_name ?? d.nameAr ?? null,
      city: city ? String(city) : null,
      rateMinor: madToMinor(d.price ?? d.rate ?? d.shipping_price ?? d.tarif),
      deliveryDaysMin: minDays ?? (Number.isInteger(d.delivery_days_min) ? d.delivery_days_min : null),
      deliveryDaysMax: maxDays ?? (Number.isInteger(d.delivery_days_max) ? d.delivery_days_max : null),
      isNeighbourhood: SENDIT_NEIGHBOURHOOD_CITIES.includes(cityNorm),
    });
  }
  return out;
}

export default SenditCarrierAdapter;
