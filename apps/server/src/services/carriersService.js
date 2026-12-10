// Carriers service — DATABASE_SCHEMA.md §12.
// GET /api/v1/carriers merges three sources (Phase 3 shape preserved):
//   1. Carrier configuration rows (this phase — source 'carrier'),
//   2. distinct carriers seen in CarrierPayouts / Orders (Phase 3 —
//      sources 'payout' / 'order'),
//   3. the labelled Mock Carrier once a mock Carrier row exists
//      (configured, or auto-created by the first mock shipment) —
//      source 'carrier', adapter 'mock'. An empty workspace returns [].
import { ApiError } from '../../../../packages/shared/src/errors.js';
import Carrier from '../models/Carrier.js';
import Order from '../models/Order.js';
import { listCarriers as listLegacyCarriers } from './analyticsService.js';
import { writeAudit } from '../utils/audit.js';

export function publicCarrier(c) {
  const row = typeof c.toObject === 'function' ? c.toObject() : c;
  return {
    id: String(row._id),
    workspaceId: String(row.workspaceId),
    name: row.name,
    code: row.code,
    adapter: row.code,
    status: row.status,
    settlementDelayDays: row.settlementDelayDays ?? 7,
    codFeeMinor: row.codFeeMinor ?? 0,
    returnFeeMinor: row.returnFeeMinor ?? 0,
    config: row.config ?? {},
    credentialsRef: row.credentialsRef ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export async function createCarrier(workspaceId, actor, data) {
  const carrier = await Carrier.create({
    workspaceId,
    name: data.name,
    code: data.code.toLowerCase(),
    status: data.status || 'active',
    config: data.config || {},
    settlementDelayDays: data.settlementDelayDays ?? 7,
    codFeeMinor: data.codFeeMinor ?? 0,
    returnFeeMinor: data.returnFeeMinor ?? 0,
    credentialsRef: data.integrationId ? String(data.integrationId) : null,
  });
  await writeAudit({
    workspaceId,
    actor,
    action: 'integration.created',
    entityType: 'Carrier',
    entityId: String(carrier._id),
    after: { name: carrier.name, code: carrier.code },
  });
  return publicCarrier(carrier);
}

export async function getCarrier(workspaceId, id) {
  const carrier = await Carrier.findOne({ _id: id, workspaceId, deletedAt: null }).lean();
  if (!carrier) throw ApiError.notFound('Carrier not found', 'NOT_FOUND');
  return publicCarrier(carrier);
}

export async function updateCarrier(workspaceId, actor, id, patch) {
  const carrier = await Carrier.findOne({ _id: id, workspaceId, deletedAt: null }).exec();
  if (!carrier) throw ApiError.notFound('Carrier not found', 'NOT_FOUND');
  for (const field of ['name', 'status', 'config', 'settlementDelayDays', 'codFeeMinor', 'returnFeeMinor']) {
    if (patch[field] !== undefined) carrier[field] = patch[field];
  }
  await carrier.save();
  await writeAudit({
    workspaceId,
    actor,
    action: 'integration.updated',
    entityType: 'Carrier',
    entityId: String(carrier._id),
    after: { name: carrier.name, code: carrier.code },
  });
  return publicCarrier(carrier);
}

export async function getOrCreateMockCarrier(workspaceId) {
  let carrier = await Carrier.findOne({ workspaceId, code: 'mock', deletedAt: null }).exec();
  if (!carrier) {
    carrier = await Carrier.create({ workspaceId, name: 'Mock Carrier', code: 'mock', status: 'active' });
  }
  return carrier;
}

export async function listCarriersMerged(workspaceId) {
  const legacy = await listLegacyCarriers(workspaceId);
  const carriers = [...legacy.carriers];
  const configured = await Carrier.find({ workspaceId, deletedAt: null }).lean();
  for (const c of configured) {
    const orderCount = await Order.countDocuments({ workspaceId, carrierId: c._id, deletedAt: null });
    const existing = carriers.find((x) => x.carrierId === String(c._id));
    const entry = {
      id: String(c._id),
      name: c.name,
      carrierId: String(c._id),
      carrierName: c.name,
      code: c.code,
      adapter: c.code,
      status: c.status,
      source: 'carrier',
      orderCount,
      payoutCount: 0,
    };
    if (existing) Object.assign(existing, entry);
    else carriers.push(entry);
  }
  // The mock carrier appears once a mock Carrier row exists (configured
  // via POST /carriers, or auto-created by the first mock shipment). An
  // empty workspace returns [] — the Phase 3 contract ("empty list, not
  // an error, when none exist") is preserved; inventing a carrier the
  // merchant never configured would break it.
  carriers.sort((a, b) => (a.name ?? a.carrierId ?? '').localeCompare(b.name ?? b.carrierId ?? ''));
  return { carriers };
}

export default {
  publicCarrier,
  createCarrier,
  getCarrier,
  updateCarrier,
  getOrCreateMockCarrier,
  listCarriersMerged,
};
