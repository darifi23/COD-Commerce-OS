// Customer service — DATABASE_SCHEMA.md §7.
// Keyed by normalised phone per workspace. Metrics are computed from Orders
// (recomputeMetrics), never hand-entered.
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { ApiError } from '../../../../packages/shared/src/errors.js';
import { normalizeMoroccanPhone } from '../../../../packages/shared/src/phone.js';
import Customer from '../models/Customer.js';
import Order from '../models/Order.js';
import { writeAudit } from '../utils/audit.js';
import { publicCustomer, publicOrder } from '../utils/serializers.js';
import { parsePagination, buildMeta } from '../../../../packages/shared/src/pagination.js';

export function splitName(name) {
  const parts = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  return { firstName: parts[0] || '', lastName: parts.slice(1).join(' ') };
}

export function fullNameOf(customer) {
  return `${customer.firstName} ${customer.lastName || ''}`.trim();
}

/** Resolve an existing customer by normalised phone, or create one.
 * Atomic: a single findOneAndUpdate with upsert, so two simultaneous
 * order creates for the same phone cannot both pass the "does the
 * customer exist yet?" check and then collide on the unique
 * `customers_workspace_phone_unique` index (the transient 409
 * duplicate-key flake seen under parallel load — the old
 * find-then-create raced; see DATABASE_SCHEMA Appendix E). The
 * refresh semantics of the old code are preserved: last-known contact
 * details are refreshed from the newest order, and `consentSource` is
 * only recorded while `whatsappConsent` is still 'unknown'. */
export async function upsertByPhone(workspaceId, input) {
  const phone = normalizeMoroccanPhone(input.phone);
  if (!phone)
    throw ApiError.unprocessable('Invalid Moroccan phone number', 'UNPROCESSABLE', [
      { field: 'phone', message: 'Invalid Moroccan phone number' },
    ]);
  const { firstName, lastName } = input.firstName
    ? { firstName: input.firstName, lastName: input.lastName || '' }
    : splitName(input.name || '');
  // Refresh last-known contact details from the newest order; the
  // customer's own profile fields are the source of truth otherwise.
  const set = {};
  if (firstName) set.firstName = firstName;
  if (lastName !== undefined && lastName !== '') set.lastName = lastName;
  if (input.email) set.email = input.email;
  if (input.city) set.city = input.city;
  if (input.address) set.address = input.address;
  if (input.phoneRaw) set.phoneRaw = input.phoneRaw;
  const update = {
    ...(Object.keys(set).length > 0 ? { $set: set } : {}),
    // $setOnInsert must NOT repeat any path in $set — MongoDB rejects
    // the update ("Updating the path … would create a conflict").
    // Fields present in $set already apply on insert; only the
    // creation-only fallbacks go here.
    $setOnInsert: {
      workspaceId,
      phone,
      consentSource: input.consentSource || null,
      ...(set.firstName ? {} : { firstName: 'Customer' }),
      ...('lastName' in set ? {} : { lastName: '' }),
      ...('email' in set ? {} : { email: null }),
      ...('city' in set ? {} : { city: null }),
      ...('address' in set ? {} : { address: null }),
      ...('phoneRaw' in set ? {} : { phoneRaw: input.phoneRaw || input.phone || null }),
    },
  };
  // Two concurrent upserts for a not-yet-existing customer can both
  // attempt the insert; MongoDB then rejects the loser with E11000 even
  // though findOneAndUpdate is atomic per operation (Phase 6: billing
  // 101st-order test reproduced this with 25-way parallel creates).
  // Retry once — the second attempt finds the winner's document.
  const runUpsert = () =>
    Customer.findOneAndUpdate({ workspaceId, phone, deletedAt: null }, update, {
      upsert: true,
      new: true,
      runValidators: true,
    }).exec();
  let customer;
  try {
    customer = await runUpsert();
  } catch (err) {
    if (err?.code !== 11000) throw err;
    customer = await runUpsert();
  }
  if (input.consentSource) {
    // Best-effort, race-safe (a plain updateOne can never 409): record
    // where consent came from while the customer has never answered.
    await Customer.updateOne(
      { _id: customer._id, whatsappConsent: 'unknown', consentSource: { $ne: input.consentSource } },
      { $set: { consentSource: input.consentSource } },
    ).exec();
  }
  return customer;
}

/** Recompute cached metrics from the customer's real order history. */
export async function recomputeMetrics(workspaceId, customerId) {
  const [agg] = await Order.aggregate([
    {
      $match: {
        workspaceId: new mongoose.Types.ObjectId(workspaceId),
        customerId: new mongoose.Types.ObjectId(customerId),
        deletedAt: null,
      },
    },
    {
      $group: {
        _id: null,
        totalOrders: { $sum: 1 },
        deliveredOrders: { $sum: { $cond: [{ $eq: ['$status', 'delivered'] }, 1, 0] } },
        cancelledOrders: { $sum: { $cond: [{ $eq: ['$status', 'cancelled'] }, 1, 0] } },
        returnedOrders: { $sum: { $cond: [{ $eq: ['$status', 'returned'] }, 1, 0] } },
        noAnswerOrders: { $sum: { $cond: [{ $eq: ['$status', 'no_answer'] }, 1, 0] } },
        totalDeliveredRevenueMinor: {
          $sum: { $cond: [{ $eq: ['$status', 'delivered'] }, '$totalMinor', 0] },
        },
        totalSpentMinor: {
          $sum: { $cond: [{ $ne: ['$status', 'cancelled'] }, '$totalMinor', 0] },
        },
        firstOrderAt: { $min: '$createdAt' },
        lastOrderAt: { $max: '$createdAt' },
      },
    },
  ]);
  const delivered = agg?.deliveredOrders ?? 0;
  const returned = agg?.returnedOrders ?? 0;
  const returnRate = Math.round((returned / Math.max(delivered + returned, 1)) * 10000) / 10000;
  await Customer.updateOne(
    { _id: customerId, workspaceId },
    {
      $set: {
        metrics: {
          totalOrders: agg?.totalOrders ?? 0,
          deliveredOrders: delivered,
          cancelledOrders: agg?.cancelledOrders ?? 0,
          returnedOrders: returned,
          noAnswerOrders: agg?.noAnswerOrders ?? 0,
          returnRate,
          totalDeliveredRevenueMinor: agg?.totalDeliveredRevenueMinor ?? 0,
          totalSpentMinor: agg?.totalSpentMinor ?? 0,
          firstOrderAt: agg?.firstOrderAt ?? null,
          lastOrderAt: agg?.lastOrderAt ?? null,
        },
        metricsUpdatedAt: new Date(),
      },
    },
  );
}

export async function listCustomers(workspaceId, query = {}) {
  const { page, limit, skip } = parsePagination(query);
  const filter = { workspaceId, deletedAt: null };
  if (query.tag) filter.tags = query.tag;
  if (query.search) {
    const q = query.search.trim();
    const safe = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const phone = normalizeMoroccanPhone(q);
    const or = [
      { firstName: { $regex: safe, $options: 'i' } },
      { lastName: { $regex: safe, $options: 'i' } },
    ];
    if (phone) or.push({ phone });
    else if (/^\+?\d[\d\s\-().]*$/.test(q)) {
      or.push({ phone: { $regex: q.replace(/[^\d]/g, ''), $options: 'i' } });
    }
    filter.$or = or;
  }
  if (query.returnRateBand) {
    const bands = { low: [0, 0.1], medium: [0.1, 0.3], high: [0.3, 1] };
    const [lo, hi] = bands[query.returnRateBand] || [0, 1];
    filter['metrics.returnRate'] = { $gte: lo, ...(query.returnRateBand === 'high' ? {} : { $lt: hi }) };
  }
  const [items, total] = await Promise.all([
    Customer.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    Customer.countDocuments(filter),
  ]);
  return { customers: items.map(publicCustomer), meta: buildMeta({ page, limit, total }) };
}

export async function createCustomer(workspaceId, actor, data, meta = {}) {
  const phone = normalizeMoroccanPhone(data.phone);
  if (!phone)
    throw ApiError.unprocessable('Invalid Moroccan phone number', 'UNPROCESSABLE', [
      { field: 'phone', message: 'Invalid Moroccan phone number' },
    ]);
  const clash = await Customer.findOne({ workspaceId, phone, deletedAt: null }).select('_id').lean();
  if (clash) {
    throw ApiError.conflict('A customer with this phone already exists', 'CONFLICT', [
      { field: 'phone', message: 'Duplicate phone number', customerId: String(clash._id) },
    ]);
  }
  const { firstName, lastName } = data.firstName
    ? { firstName: data.firstName, lastName: data.lastName || '' }
    : splitName(data.name || '');
  const customer = await Customer.create({
    workspaceId,
    firstName,
    lastName,
    phone,
    phoneRaw: data.phoneRaw || data.phone,
    phoneSecondary: data.phoneSecondary ? normalizeMoroccanPhone(data.phoneSecondary) : null,
    email: data.email || null,
    city: data.city || null,
    address: data.address || null,
    notes: data.notes || '',
    tags: data.tags || [],
    whatsappConsent: data.whatsappConsent || 'unknown',
  });
  await writeAudit({
    workspaceId,
    actor,
    action: 'customer.created',
    entityType: 'Customer',
    entityId: String(customer._id),
    after: { phone },
    ...meta,
  });
  return publicCustomer(customer);
}

export async function getCustomer(workspaceId, customerId) {
  const customer = await Customer.findOne({ _id: customerId, workspaceId, deletedAt: null }).lean();
  if (!customer) throw ApiError.notFound('Customer not found', 'NOT_FOUND');
  return publicCustomer(customer);
}

export async function updateCustomer(workspaceId, actor, customerId, patch, meta = {}) {
  const customer = await Customer.findOne({ _id: customerId, workspaceId, deletedAt: null }).exec();
  if (!customer) throw ApiError.notFound('Customer not found', 'NOT_FOUND');
  if (patch.name !== undefined || patch.firstName !== undefined || patch.lastName !== undefined) {
    const { firstName, lastName } = patch.firstName
      ? { firstName: patch.firstName, lastName: patch.lastName ?? customer.lastName }
      : splitName(patch.name);
    customer.firstName = firstName;
    customer.lastName = lastName;
  }
  if (patch.phone !== undefined) {
    const phone = normalizeMoroccanPhone(patch.phone);
    if (!phone)
      throw ApiError.unprocessable('Invalid Moroccan phone number', 'UNPROCESSABLE', [
        { field: 'phone', message: 'Invalid Moroccan phone number' },
      ]);
    const clash = await Customer.findOne({
      workspaceId,
      phone,
      _id: { $ne: customer._id },
      deletedAt: null,
    })
      .select('_id')
      .lean();
    if (clash) throw ApiError.conflict('A customer with this phone already exists', 'CONFLICT');
    customer.phone = phone;
    customer.phoneRaw = patch.phone;
  }
  for (const field of ['email', 'city', 'address', 'notes', 'tags', 'phoneSecondary']) {
    if (patch[field] !== undefined) customer[field] = patch[field];
  }
  if (patch.whatsappConsent !== undefined) {
    customer.whatsappConsent = patch.whatsappConsent;
    if (patch.whatsappConsent === 'granted') customer.consentedAt = new Date();
  }
  await customer.save();
  await writeAudit({
    workspaceId,
    actor,
    action: 'customer.updated',
    entityType: 'Customer',
    entityId: String(customer._id),
    ...meta,
  });
  return publicCustomer(customer);
}

export async function listCustomerOrders(workspaceId, customerId, query = {}, showCosts = false) {
  const customer = await Customer.findOne({ _id: customerId, workspaceId, deletedAt: null })
    .select('_id')
    .lean();
  if (!customer) throw ApiError.notFound('Customer not found', 'NOT_FOUND');
  const { page, limit, skip } = parsePagination(query);
  const filter = { workspaceId, customerId, deletedAt: null };
  if (query.status) filter.status = query.status;
  const [items, total] = await Promise.all([
    Order.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    Order.countDocuments(filter),
  ]);
  return { orders: items.map((o) => publicOrder(o, showCosts)), meta: buildMeta({ page, limit, total }) };
}

export async function addCustomerNote(workspaceId, actor, customerId, text, meta = {}) {
  const customer = await Customer.findOne({ _id: customerId, workspaceId, deletedAt: null }).exec();
  if (!customer) throw ApiError.notFound('Customer not found', 'NOT_FOUND');
  // Append-only: notes are never edited in place (API docs §7).
  const stamp = new Date().toISOString();
  customer.notes = customer.notes ? `${customer.notes}\n[${stamp}] ${text}` : `[${stamp}] ${text}`;
  await customer.save();
  await writeAudit({
    workspaceId,
    actor,
    action: 'customer.note.added',
    entityType: 'Customer',
    entityId: String(customer._id),
    ...meta,
  });
  return publicCustomer(customer);
}

export async function addCustomerTags(workspaceId, actor, customerId, tags, meta = {}) {
  const customer = await Customer.findOne({ _id: customerId, workspaceId, deletedAt: null }).exec();
  if (!customer) throw ApiError.notFound('Customer not found', 'NOT_FOUND');
  for (const tag of tags) {
    if (!customer.tags.includes(tag)) customer.tags.push(tag);
  }
  await customer.save();
  await writeAudit({
    workspaceId,
    actor,
    action: 'customer.tags.added',
    entityType: 'Customer',
    entityId: String(customer._id),
    after: { tags },
    ...meta,
  });
  return publicCustomer(customer);
}

export async function removeCustomerTag(workspaceId, actor, customerId, tag, meta = {}) {
  const customer = await Customer.findOne({ _id: customerId, workspaceId, deletedAt: null }).exec();
  if (!customer) throw ApiError.notFound('Customer not found', 'NOT_FOUND');
  customer.tags = customer.tags.filter((t) => t !== tag);
  await customer.save();
  await writeAudit({
    workspaceId,
    actor,
    action: 'customer.tag.removed',
    entityType: 'Customer',
    entityId: String(customer._id),
    after: { tag },
    ...meta,
  });
  return publicCustomer(customer);
}

/** GDPR-style anonymisation (PRD §7.2): the customer record is scrubbed and
 *  every order snapshot is anonymised; orders themselves (financial records)
 *  are retained. The phone is replaced by a deterministic placeholder derived
 *  from the customer id so the unique phone index never collides. */
export async function anonymiseCustomer(workspaceId, actor, customerId, meta = {}) {
  const customer = await Customer.findOne({ _id: customerId, workspaceId, deletedAt: null }).exec();
  if (!customer) throw ApiError.notFound('Customer not found', 'NOT_FOUND');
  const digest = crypto.createHash('sha256').update(String(customer._id)).digest('hex');
  const anonPhone = `+2126${[...digest]
    .slice(0, 8)
    .map((c) => String(c.charCodeAt(0) % 10))
    .join('')}`;
  customer.firstName = 'Anonymised';
  customer.lastName = '';
  customer.phone = anonPhone;
  customer.phoneRaw = null;
  customer.phoneSecondary = null;
  customer.email = null;
  customer.city = null;
  customer.address = null;
  customer.notes = '';
  customer.tags = [];
  customer.anonymisedAt = new Date();
  await customer.save();
  await Order.updateMany(
    { workspaceId, customerId },
    {
      $set: {
        'customerSnapshot.firstName': 'Anonymised',
        'customerSnapshot.lastName': '',
        'customerSnapshot.phone': anonPhone,
        'customerSnapshot.phoneRaw': null,
        'customerSnapshot.email': null,
        'customerSnapshot.address': null,
        'customerSnapshot.notes': '',
      },
    },
  );
  await writeAudit({
    workspaceId,
    actor,
    action: 'customer.anonymised',
    entityType: 'Customer',
    entityId: String(customer._id),
    ...meta,
  });
  return { anonymised: true };
}

export default {
  splitName,
  upsertByPhone,
  recomputeMetrics,
  listCustomers,
  createCustomer,
  getCustomer,
  updateCustomer,
  addCustomerNote,
  addCustomerTags,
  removeCustomerTag,
  listCustomerOrders,
  anonymiseCustomer,
};
