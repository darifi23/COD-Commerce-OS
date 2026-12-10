// Sendit service — workspace Sendit operations built on the adapter
// (adapters/carriers/sendit.js): credential resolution, district
// resolution, rates lookup, districts sync, test parcels, and the
// remittance-statement import.
//
// Settlement rule (normative): Sendit has NO settlement API. Money is
// settled ONLY by an explicit matched CarrierPayout (financeService.
// createPayout) — the statement import below feeds that flow and never
// settles anything itself. Test parcels never enter finance.
import crypto from 'node:crypto';
import { parse } from 'csv-parse/sync';
import { ApiError } from '../../../../packages/shared/src/errors.js';
import { parsePagination, buildMeta } from '../../../../packages/shared/src/pagination.js';
import { normalizeMoroccanPhone } from '../../../../packages/shared/src/phone.js';
import Integration from '../models/Integration.js';
import Carrier from '../models/Carrier.js';
import Order from '../models/Order.js';
import Shipment from '../models/Shipment.js';
import SenditDistrict from '../models/SenditDistrict.js';
import { SenditCarrierAdapter, SENDIT_NEIGHBOURHOOD_CITIES } from '../adapters/carriers/sendit.js';
import { encryptCredentials, decryptCredentials } from '../utils/encryption.js';
import { writeAudit } from '../utils/audit.js';
import { publicPayout } from '../utils/serializers.js';
import { createPayout } from './financeService.js';
import logger from '../utils/logger.js';

/** Districts refresh interval: weekly, like the official plugin. */
export const SENDIT_DISTRICTS_SYNC_INTERVAL_DAYS = 7;
const SYNC_STALE_MS = SENDIT_DISTRICTS_SYNC_INTERVAL_DAYS * 24 * 60 * 60 * 1000;

/**
 * Idempotency key for one districts-sync enqueue. Unique per trigger:
 * JobRecord has a partial unique index on (workspaceId, idempotencyKey),
 * so re-using a stable key 409s once the first job has completed (the
 * queue only dedupes pending/running jobs). The sync itself is an
 * idempotent upsert, so two concurrent runs are harmless.
 */
export function senditDistrictsSyncKey(workspaceId) {
  return `sendit-districts:${workspaceId}:${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function publicSenditDistrict(row) {
  const r = typeof row.toObject === 'function' ? row.toObject() : row;
  return {
    id: String(r._id),
    workspaceId: String(r.workspaceId),
    districtId: r.districtId,
    name: r.name,
    nameAr: r.nameAr ?? null,
    city: r.city ?? null,
    rateMinor: r.rateMinor ?? null,
    deliveryDaysMin: r.deliveryDaysMin ?? null,
    deliveryDaysMax: r.deliveryDaysMax ?? null,
    isNeighbourhood: r.isNeighbourhood ?? false,
    syncedAt: r.syncedAt ?? null,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}

// -- Integration / adapter resolution ---------------------------------------

/** The workspace's Sendit carrier integration row + decrypted credentials (or null). */
export async function loadSenditIntegration(workspaceId) {
  const row = await Integration.findOne({ workspaceId, provider: 'carrier', 'config.carrierCode': 'sendit' })
    .select('+credentialsCiphertext')
    .exec();
  if (!row) return null;
  let credentials = {};
  try {
    credentials = row.credentialsCiphertext ? decryptCredentials(row.credentialsCiphertext) : {};
  } catch (err) {
    logger.warn('Sendit integration credentials could not be decrypted', { message: err.message });
    return { row, credentials: null };
  }
  return { row, credentials };
}

export async function getSenditAdapter(workspaceId, { fetchImpl = null } = {}) {
  const found = await loadSenditIntegration(workspaceId);
  if (!found || !found.credentials) {
    throw ApiError.unprocessable('Sendit is not connected — connect it in Integrations first', 'UNPROCESSABLE', [
      { field: 'provider', message: 'No Sendit integration configured' },
    ]);
  }
  if (found.row.status !== 'connected') {
    throw ApiError.unprocessable(
      `Sendit integration is not connected (status: ${found.row.status}) — run a health check first`,
      'UNPROCESSABLE',
      [{ field: 'provider', message: 'Sendit integration is not connected' }],
    );
  }
  return {
    adapter: new SenditCarrierAdapter({
      credentials: found.credentials,
      config: found.row.config ?? {},
      workspaceId: String(workspaceId),
      fetchImpl,
    }),
    integration: found.row,
    credentials: found.credentials,
    testMode: found.row.config?.testMode === true,
  };
}

/**
 * Adapter for a Carrier row: credentials come from the Sendit
 * integration the carrier references (Carrier.credentialsRef holds the
 * Integration _id) or, failing that, the workspace's Sendit integration.
 * Mock carriers need no credentials and resolve without an integration.
 */
export async function getSenditAdapterForCarrier(workspaceId, carrier, { fetchImpl = null } = {}) {
  if (!carrier || carrier.code !== 'sendit') {
    throw ApiError.notImplemented(`No Sendit adapter for carrier code: ${carrier?.code ?? 'unknown'}`);
  }
  let found = null;
  if (carrier.credentialsRef) {
    const row = await Integration.findOne({ _id: carrier.credentialsRef, workspaceId })
      .select('+credentialsCiphertext')
      .exec();
    if (row) {
      found = { row, credentials: row.credentialsCiphertext ? decryptCredentials(row.credentialsCiphertext) : {} };
    }
  }
  if (!found) found = await loadSenditIntegration(workspaceId);
  if (!found || !found.credentials) {
    throw ApiError.unprocessable('Sendit is not connected — connect it in Integrations first', 'UNPROCESSABLE', [
      { field: 'provider', message: 'No Sendit integration configured' },
    ]);
  }
  if (found.row.status !== 'connected') {
    throw ApiError.unprocessable(
      `Sendit integration is not connected (status: ${found.row.status}) — run a health check first`,
      'UNPROCESSABLE',
      [{ field: 'provider', message: 'Sendit integration is not connected' }],
    );
  }
  return {
    adapter: new SenditCarrierAdapter({
      credentials: found.credentials,
      config: { ...(found.row.config ?? {}), ...(carrier.config ?? {}) },
      workspaceId: String(workspaceId),
      fetchImpl,
    }),
    integration: found.row,
    credentials: found.credentials,
    testMode: found.row.config?.testMode === true,
  };
}

/** Generate + persist the per-workspace webhook token (once); return it. */
export async function ensureWebhookToken(row, credentials) {
  if (credentials?.webhookToken) return credentials.webhookToken;
  const token = crypto.randomBytes(16).toString('hex');
  const next = { ...(credentials ?? {}), webhookToken: token };
  row.credentialsCiphertext = encryptCredentials(next);
  await row.save();
  return token;
}

/** Relative webhook URL (the merchant prefixes their API host). */
export function senditWebhookPath(token) {
  return `/api/v1/webhooks/carriers/sendit?token=${token}`;
}

export async function getSenditWebhookUrl(workspaceId, req) {
  const found = await loadSenditIntegration(workspaceId);
  if (!found || !found.credentials?.webhookToken) {
    throw ApiError.notFound('No Sendit webhook token — connect Sendit first', 'NOT_FOUND');
  }
  const host = req ? `${req.protocol}://${req.get('host')}` : '';
  return { webhookUrl: `${host}${senditWebhookPath(found.credentials.webhookToken)}` };
}

// -- Districts ---------------------------------------------------------------

function escapeRegex(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Resolve the Sendit district for a parcel. A district is REQUIRED:
 * an explicit districtId/districtName wins; otherwise the order city
 * resolves only when it matches exactly ONE synced district. In
 * Casablanca/Mohammedia a neighbourhood is required unless the
 * district itself is a neighbourhood (Sendit lists Casa/Mohammedia
 * districts as neighbourhoods).
 */
export async function resolveDistrict(
  workspaceId,
  { districtId = null, districtName = null, city = null, neighbourhood = null } = {},
  { requireNeighbourhood = true } = {},
) {
  let district = null;
  if (districtId) {
    district = await SenditDistrict.findOne({ workspaceId, districtId: String(districtId) }).lean();
    if (!district) {
      throw ApiError.unprocessable(
        `Unknown Sendit district '${districtId}' — sync districts and pick one from the list`,
        'SENDIT_DISTRICT_REQUIRED',
        [{ field: 'districtId', message: 'Unknown Sendit district' }],
      );
    }
  } else if (districtName) {
    const matches = await SenditDistrict.find({
      workspaceId,
      name: new RegExp(`^${escapeRegex(districtName)}$`, 'i'),
    }).lean();
    if (matches.length === 0) {
      throw ApiError.unprocessable(
        `Unknown Sendit district '${districtName}' — sync districts and pick one from the list`,
        'SENDIT_DISTRICT_REQUIRED',
        [{ field: 'districtName', message: 'Unknown Sendit district' }],
      );
    }
    if (matches.length > 1) {
      throw ApiError.unprocessable(
        `Several Sendit districts are named '${districtName}' — pick one by its district id`,
        'SENDIT_DISTRICT_REQUIRED',
        [{ field: 'districtName', message: 'Ambiguous district name' }],
      );
    }
    district = matches[0];
  } else if (city) {
    const matches = await SenditDistrict.find({
      workspaceId,
      city: new RegExp(`^${escapeRegex(city)}$`, 'i'),
    }).lean();
    if (matches.length === 0) {
      throw ApiError.unprocessable(
        `No Sendit district found for city '${city}' — sync districts first, or pick a district explicitly`,
        'SENDIT_DISTRICT_REQUIRED',
        [{ field: 'districtId', message: 'Sendit district is required' }],
      );
    }
    if (matches.length > 1) {
      throw ApiError.unprocessable(
        `Sendit has ${matches.length} districts in '${city}' — a district is required for every parcel, pick one`,
        'SENDIT_DISTRICT_REQUIRED',
        [{ field: 'districtId', message: 'Sendit district is required' }],
      );
    }
    district = matches[0];
  } else {
    throw ApiError.unprocessable(
      'A Sendit district is required for every parcel — pick a district (sync districts first if the list is empty)',
      'SENDIT_DISTRICT_REQUIRED',
      [{ field: 'districtId', message: 'Sendit district is required' }],
    );
  }
  const cityNorm = String(district.city ?? '').trim().toLowerCase();
  if (
    requireNeighbourhood &&
    SENDIT_NEIGHBOURHOOD_CITIES.includes(cityNorm) &&
    !district.isNeighbourhood &&
    !neighbourhood
  ) {
    throw ApiError.unprocessable(
      `A neighbourhood is required for Sendit deliveries in ${district.city} — pick the neighbourhood district or provide one`,
      'SENDIT_DISTRICT_REQUIRED',
      [{ field: 'neighbourhood', message: 'Neighbourhood is required in Casablanca/Mohammedia' }],
    );
  }
  return { district, neighbourhood: neighbourhood ?? null };
}

export async function listSenditDistricts(workspaceId, query = {}) {
  const { page, limit, skip } = parsePagination(query);
  const filter = { workspaceId };
  if (query.city) filter.city = new RegExp(`^${escapeRegex(query.city)}$`, 'i');
  if (query.search) {
    const rx = new RegExp(escapeRegex(query.search), 'i');
    filter.$or = [{ name: rx }, { nameAr: rx }, { districtId: rx }, { city: rx }];
  }
  const [items, total] = await Promise.all([
    SenditDistrict.find(filter).sort({ city: 1, name: 1 }).skip(skip).limit(limit).lean(),
    SenditDistrict.countDocuments(filter),
  ]);
  return { districts: items.map(publicSenditDistrict), meta: buildMeta({ page, limit, total }) };
}

/** Rates lookup used by shipping pricing — the synced districts are the source of truth. */
export async function lookupSenditRate(workspaceId, { districtId = null, districtName = null, city = null } = {}) {
  const { district } = await resolveDistrict(
    workspaceId,
    { districtId, districtName, city },
    { requireNeighbourhood: false },
  );
  return publicSenditDistrict(district);
}

/** Core districts sync: fetch GET /districts and upsert the workspace's list. */
export async function syncSenditDistricts(workspaceId, { fetchImpl = null } = {}) {
  const { adapter, integration } = await getSenditAdapter(workspaceId, { fetchImpl });
  const districts = await adapter.listDistricts();
  const now = new Date();
  let created = 0;
  let updated = 0;
  for (const d of districts) {
    const res = await SenditDistrict.updateOne(
      { workspaceId, districtId: d.districtId },
      { $set: { ...d, workspaceId, syncedAt: now }, $setOnInsert: { createdAt: now } },
      { upsert: true },
    );
    if (res.upsertedCount > 0) created += 1;
    else updated += 1;
  }
  integration.lastSyncAt = now;
  integration.config = { ...(integration.config ?? {}), lastDistrictsSyncAt: now };
  await integration.save();
  return { synced: districts.length, created, updated, syncedAt: now };
}

/** True when the workspace's districts list is missing or older than a week. */
export async function districtsSyncIsStale(workspaceId) {
  const latest = await SenditDistrict.findOne({ workspaceId }).sort({ syncedAt: -1 }).select('syncedAt').lean();
  if (!latest?.syncedAt) return true;
  return Date.now() - new Date(latest.syncedAt).getTime() > SYNC_STALE_MS;
}

// -- Test parcels ------------------------------------------------------------

/**
 * Create the 1 MAD test parcel ("TEST — NE PAS RAMASSER", not for
 * pickup) to verify the Sendit connection without shipping a real
 * order. Creates NO Shipment, NO Order change and NO ledger entry —
 * a test parcel must never enter finance.
 */
export async function createTestParcel(workspaceId, actor, data = {}) {
  const { adapter, integration } = await getSenditAdapter(workspaceId);
  const { district, neighbourhood } = await resolveDistrict(workspaceId, {
    districtId: data.districtId ?? null,
    districtName: data.districtName ?? null,
    city: data.city ?? null,
    neighbourhood: data.neighbourhood ?? null,
  });
  const phone = normalizeMoroccanPhone(data.phone);
  if (!phone) {
    throw ApiError.unprocessable(
      'Sendit requires a Moroccan phone number in 0XXXXXXXXX format for the test parcel',
      'SENDIT_INVALID_PHONE',
      [{ field: 'phone', message: 'Moroccan phone number required (0XXXXXXXXX or +212)' }],
    );
  }
  const result = await adapter.createTestParcel({
    district: { districtId: district.districtId, name: district.name },
    neighbourhood,
    phone: data.phone,
    address: data.address || 'Test parcel — do not pick up',
    city: district.city,
  });
  await writeAudit({
    workspaceId,
    actor,
    action: 'sendit.test_parcel_created',
    entityType: 'Integration',
    entityId: String(integration._id),
    after: { code: result.code, districtId: district.districtId, isTest: true },
  });
  return { ...result, districtId: district.districtId, districtName: district.name };
}

// -- Remittance statement import --------------------------------------------

/**
 * Import a Sendit remittance statement CSV and settle matched delivered
 * orders EXACTLY like the existing CarrierPayout flow (createPayout):
 * partial / full / double-settle allocations are rejected (422) and
 * reported as per-line exceptions — nothing is settled silently.
 * There is NO Sendit settlement API; this CSV is the settlement source.
 *
 * Columns (header aliases accepted):
 *   deliveryCode | code | trackingNumber — Sendit delivery code
 *   orderReference | orderNumber | reference — order number (fallback)
 *   amountMinor | amount_minor | amount — centimes (or amount_mad in MAD)
 *   payoutReference | payout_reference — groups lines into one payout
 *   payoutDate — defaults to today
 */
export async function importSenditStatement(workspaceId, actor, { csvText, payoutDate = null } = {}) {
  let records;
  try {
    records = parse(csvText, { columns: true, skip_empty_lines: true, trim: true });
  } catch (err) {
    throw ApiError.badRequest(`Invalid CSV: ${err.message}`, 'VALIDATION_ERROR');
  }
  const byReference = new Map();
  const exceptions = [];
  const carrier = await Carrier.findOne({ workspaceId, code: 'sendit', deletedAt: null }).lean();
  for (const [i, row] of records.entries()) {
    const deliveryCode = row.deliveryCode || row.code || row.trackingNumber || row.tracking_number || null;
    const orderReference = row.orderReference || row.orderNumber || row.reference || row.order_number || null;
    const payoutRef = row.payoutReference || row.payout_reference || null;
    let amountMinor = null;
    if (row.amountMinor !== undefined && row.amountMinor !== '') {
      amountMinor = Number.parseInt(row.amountMinor ?? row.amount_minor, 10);
    } else if (row.amount_mad !== undefined && row.amount_mad !== '') {
      const mad = Number(row.amount_mad);
      amountMinor = Number.isFinite(mad) ? Math.round(mad * 100) : NaN;
    } else if (row.amount !== undefined && row.amount !== '') {
      amountMinor = Number.parseInt(row.amount, 10);
    }
    if ((!deliveryCode && !orderReference) || !Number.isInteger(amountMinor) || amountMinor <= 0) {
      exceptions.push({
        type: 'unmatched_payout_line',
        row: i + 2,
        orderNumber: orderReference || null,
        deliveryCode: deliveryCode || null,
        expected: null,
        settled: null,
        reason: 'Missing deliveryCode/orderReference or a positive integer amountMinor',
      });
      continue;
    }
    // Resolve the order: delivery code first (via the Shipment), then
    // the order reference.
    let order = null;
    let shipment = null;
    if (deliveryCode) {
      shipment = await Shipment.findOne({ workspaceId, trackingNumber: String(deliveryCode), deletedAt: null })
        .select('_id orderId isTest')
        .lean();
      if (shipment) {
        if (shipment.isTest) {
          exceptions.push({
            type: 'test_parcel',
            row: i + 2,
            orderNumber: null,
            deliveryCode: String(deliveryCode),
            expected: null,
            settled: null,
            reason: 'Test parcel — test parcels never enter finance and are never settled',
          });
          continue;
        }
        order = await Order.findOne({ _id: shipment.orderId, workspaceId, deletedAt: null })
          .select('_id orderNumber status paymentStatus deliveredCodMinor settledMinor')
          .lean();
      }
    }
    if (!order && orderReference) {
      order = await Order.findOne({ workspaceId, orderNumber: String(orderReference), deletedAt: null })
        .select('_id orderNumber status paymentStatus deliveredCodMinor settledMinor')
        .lean();
    }
    if (!order) {
      exceptions.push({
        type: 'unmatched_payout_line',
        row: i + 2,
        orderNumber: orderReference || null,
        deliveryCode: deliveryCode || null,
        expected: null,
        settled: null,
        reason: 'No such order in this workspace',
      });
      continue;
    }
    if (order.status !== 'delivered') {
      exceptions.push({
        type: 'unmatched_payout_line',
        row: i + 2,
        orderNumber: order.orderNumber,
        deliveryCode: deliveryCode || null,
        expected: order.deliveredCodMinor ?? null,
        settled: null,
        reason: `Order is '${order.status}', not delivered`,
      });
      continue;
    }
    const outstanding = (order.deliveredCodMinor ?? 0) - (order.settledMinor ?? 0);
    if (amountMinor > outstanding) {
      exceptions.push({
        type: 'over_paid',
        row: i + 2,
        orderId: String(order._id),
        orderNumber: order.orderNumber,
        deliveryCode: deliveryCode || null,
        expected: outstanding,
        settled: amountMinor,
        reason: `Line amount exceeds outstanding ${outstanding}`,
      });
      continue;
    }
    const key = payoutRef || `SENDIT-${new Date().toISOString().slice(0, 10)}`;
    if (!byReference.has(key)) byReference.set(key, []);
    byReference.get(key).push({ orderId: String(order._id), amountMinor });
  }
  const created = [];
  for (const [payoutReference, allocations] of byReference.entries()) {
    const total = allocations.reduce((s, a) => s + a.amountMinor, 0);
    try {
      const payout = await createPayout(
        workspaceId,
        actor,
        {
          carrierName: 'Sendit',
          carrierId: carrier ? String(carrier._id) : null,
          payoutReference,
          payoutDate: payoutDate || new Date().toISOString().slice(0, 10),
          amountMinor: total,
          allocations,
        },
        {},
      );
      created.push(publicPayout(payout));
    } catch (err) {
      exceptions.push({
        type: 'unmatched_payout_line',
        orderNumber: null,
        expected: null,
        settled: null,
        reason: `Payout ${payoutReference}: ${err.message}`,
      });
    }
  }
  return { payouts: created, exceptions, matched: created.length, unmatched: exceptions.length };
}

export default {
  publicSenditDistrict,
  senditDistrictsSyncKey,
  loadSenditIntegration,
  getSenditAdapter,
  getSenditAdapterForCarrier,
  ensureWebhookToken,
  senditWebhookPath,
  getSenditWebhookUrl,
  resolveDistrict,
  listSenditDistricts,
  lookupSenditRate,
  syncSenditDistricts,
  districtsSyncIsStale,
  createTestParcel,
  importSenditStatement,
};
