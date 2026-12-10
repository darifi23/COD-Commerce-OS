// Store service — DATABASE_SCHEMA.md §4. Minimal Phase 1 CRUD; orders and
// products (Phase 2) will reference stores. Every query is workspace-scoped.
import { ApiError } from '../../../../packages/shared/src/errors.js';
import Store from '../models/Store.js';
import { generateUniqueSlug } from './authService.js';
import { writeAudit } from '../utils/audit.js';
import { publicStore } from '../utils/serializers.js';
import { parsePagination, buildMeta } from '../../../../packages/shared/src/pagination.js';

export async function listStores(workspaceId, query = {}) {
  const { page, limit, skip } = parsePagination(query);
  const filter = { workspaceId, deletedAt: null };
  const [items, total] = await Promise.all([
    Store.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    Store.countDocuments(filter),
  ]);
  return { stores: items.map(publicStore), meta: buildMeta({ page, limit, total }) };
}

export async function createStore(workspaceId, actor, data, meta = {}) {
  const slug = await generateUniqueSlug(data.name, async (candidate) =>
    Store.findOne({ workspaceId, slug: candidate }).select('_id').lean(),
  );
  const existingCount = await Store.countDocuments({ workspaceId, deletedAt: null });
  const isDefault = data.isDefault === true || existingCount === 0;
  if (isDefault) {
    await Store.updateMany({ workspaceId, isDefault: true }, { $set: { isDefault: false } });
  }
  const store = await Store.create({
    workspaceId,
    name: data.name,
    slug,
    type: data.type || 'website',
    url: data.url || null,
    currency: data.currency || 'MAD',
    isDefault,
  });
  await writeAudit({
    workspaceId,
    actor,
    action: 'store.created',
    entityType: 'Store',
    entityId: String(store._id),
    after: { name: store.name, slug: store.slug },
    ...meta,
  });
  return publicStore(store);
}

export async function getStore(workspaceId, storeId) {
  const store = await Store.findOne({ _id: storeId, workspaceId, deletedAt: null }).lean();
  if (!store) throw ApiError.notFound('Store not found', 'NOT_FOUND');
  return publicStore(store);
}

export async function updateStore(workspaceId, actor, storeId, patch, meta = {}) {
  const store = await Store.findOne({ _id: storeId, workspaceId, deletedAt: null }).exec();
  if (!store) throw ApiError.notFound('Store not found', 'NOT_FOUND');
  if (patch.isDefault === true && !store.isDefault) {
    await Store.updateMany(
      { workspaceId, isDefault: true, _id: { $ne: store._id } },
      { $set: { isDefault: false } },
    );
    store.isDefault = true;
  } else if (patch.isDefault === false && store.isDefault) {
    // Unsetting the only default is allowed; the next created store becomes default.
    store.isDefault = false;
  }
  if (patch.name !== undefined) store.name = patch.name;
  if (patch.type !== undefined) store.type = patch.type;
  if (patch.url !== undefined) store.url = patch.url;
  if (patch.status !== undefined) store.status = patch.status;
  await store.save();
  await writeAudit({
    workspaceId,
    actor,
    action: 'store.updated',
    entityType: 'Store',
    entityId: String(store._id),
    after: { name: store.name },
    ...meta,
  });
  return publicStore(store);
}

export async function deleteStore(workspaceId, actor, storeId, meta = {}) {
  const store = await Store.findOne({ _id: storeId, workspaceId, deletedAt: null }).exec();
  if (!store) throw ApiError.notFound('Store not found', 'NOT_FOUND');
  store.deletedAt = new Date();
  store.status = 'archived';
  store.isDefault = false;
  await store.save();
  await writeAudit({
    workspaceId,
    actor,
    action: 'store.deleted',
    entityType: 'Store',
    entityId: String(store._id),
    before: { name: store.name },
    ...meta,
  });
  return { deleted: true };
}

export default { listStores, createStore, getStore, updateStore, deleteStore };
