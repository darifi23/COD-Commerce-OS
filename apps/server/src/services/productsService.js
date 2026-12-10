// Product + variant + inventory service — DATABASE_SCHEMA.md §5–6,
// PRODUCT_REQUIREMENTS.md §8. Stock moves ONLY through adjustStock:
// atomic $inc with a `stockQuantity >= -delta` guard + a StockMovement row.
// Manual adjustments are also written to AuditLogs.
import mongoose from 'mongoose';
import { ApiError } from '../../../../packages/shared/src/errors.js';
import Product from '../models/Product.js';
import ProductVariant from '../models/ProductVariant.js';
import Order from '../models/Order.js';
import StockMovement from '../models/StockMovement.js';
import Workspace from '../models/Workspace.js';
import { generateUniqueSlug } from './authService.js';
import { writeAudit } from '../utils/audit.js';
import { publicProduct, publicVariant, publicStockMovement } from '../utils/serializers.js';
import { parsePagination, buildMeta } from '../../../../packages/shared/src/pagination.js';

const MANUAL_REASONS = ['manual_adjustment', 'restock', 'damage', 'correction'];

export async function listProducts(workspaceId, query = {}, showCosts = false) {
  const { page, limit, skip } = parsePagination(query);
  const filter = { workspaceId, deletedAt: null };
  if (query.status) filter.status = query.status;
  if (query.storeId) filter.storeId = query.storeId;
  if (query.search) {
    const q = query.search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    filter.$or = [{ name: { $regex: q, $options: 'i' } }, { slug: { $regex: q, $options: 'i' } }];
  }
  const [items, total] = await Promise.all([
    Product.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    Product.countDocuments(filter),
  ]);
  const productIds = items.map((p) => p._id);
  const variants = await ProductVariant.find({
    workspaceId,
    productId: { $in: productIds },
    deletedAt: null,
  }).lean();
  const byProduct = new Map();
  for (const v of variants) {
    const key = String(v.productId);
    if (!byProduct.has(key)) byProduct.set(key, []);
    byProduct.get(key).push(v);
  }
  return {
    products: items.map((p) => publicProduct(p, { showCosts, variants: byProduct.get(String(p._id)) ?? [] })),
    meta: buildMeta({ page, limit, total }),
  };
}

async function assertSkuFree(workspaceId, sku, excludeId = null) {
  const clash = await ProductVariant.findOne({
    workspaceId,
    sku: sku.toUpperCase(),
    deletedAt: null,
    ...(excludeId ? { _id: { $ne: excludeId } } : {}),
  })
    .select('_id')
    .lean();
  if (clash) {
    throw ApiError.conflict(`SKU ${sku.toUpperCase()} already exists in this workspace`, 'CONFLICT', [
      { field: 'sku', message: 'Duplicate SKU' },
    ]);
  }
}

async function createVariantDocs(workspaceId, product, variantsInput) {
  const created = [];
  for (const v of variantsInput) {
    await assertSkuFree(workspaceId, v.sku);
    created.push(
      await ProductVariant.create({
        workspaceId,
        productId: product._id,
        sku: v.sku.toUpperCase(),
        name: v.name || `${product.name} — ${v.sku.toUpperCase()}`,
        attributes: { colour: v.attributes?.colour ?? null, size: v.attributes?.size ?? null },
        sellingPriceMinor: v.sellingPriceMinor,
        costPriceMinor: v.costPriceMinor,
        currency: v.currency || 'MAD',
        stockQuantity: v.stockQuantity ?? 0,
        lowStockThreshold: v.lowStockThreshold ?? null,
        barcode: v.barcode || null,
        weightGrams: v.weightGrams ?? null,
        status: v.status || 'active',
      }),
    );
  }
  return created;
}

export async function createProduct(workspaceId, actor, data, meta = {}) {
  const slug = await generateUniqueSlug(data.name, async (candidate) =>
    Product.findOne({ workspaceId, slug: candidate }).select('_id').lean(),
  );
  const product = await Product.create({
    workspaceId,
    storeId: data.storeId || null,
    name: data.name,
    slug,
    description: data.description || '',
    category: data.category || null,
    images: data.images || [],
    status: data.status || 'draft',
    tags: data.tags || [],
  });
  const variants = data.variants?.length ? await createVariantDocs(workspaceId, product, data.variants) : [];
  await writeAudit({
    workspaceId,
    actor,
    action: 'product.created',
    entityType: 'Product',
    entityId: String(product._id),
    after: { name: product.name, slug },
    ...meta,
  });
  return publicProduct(product, { showCosts: true, variants });
}

export async function getProduct(workspaceId, productId, showCosts = false) {
  const product = await Product.findOne({ _id: productId, workspaceId, deletedAt: null }).lean();
  if (!product) throw ApiError.notFound('Product not found', 'NOT_FOUND');
  const variants = await ProductVariant.find({ workspaceId, productId, deletedAt: null }).lean();
  return publicProduct(product, { showCosts, variants });
}

export async function updateProduct(workspaceId, actor, productId, patch, meta = {}) {
  const product = await Product.findOne({ _id: productId, workspaceId, deletedAt: null }).exec();
  if (!product) throw ApiError.notFound('Product not found', 'NOT_FOUND');
  for (const field of ['name', 'description', 'category', 'images', 'status', 'tags', 'storeId']) {
    if (patch[field] !== undefined) product[field] = patch[field];
  }
  await product.save();
  await writeAudit({
    workspaceId,
    actor,
    action: 'product.updated',
    entityType: 'Product',
    entityId: String(product._id),
    ...meta,
  });
  return getProduct(workspaceId, productId, true);
}

export async function deleteProduct(workspaceId, actor, productId, meta = {}) {
  const product = await Product.findOne({ _id: productId, workspaceId, deletedAt: null }).exec();
  if (!product) throw ApiError.notFound('Product not found', 'NOT_FOUND');
  const referenced = await Order.findOne({ workspaceId, 'items.productId': product._id, deletedAt: null })
    .select('_id')
    .lean();
  if (referenced) {
    throw ApiError.conflict('Product has orders — archive it instead of deleting', 'CONFLICT', [
      { field: 'productId', message: 'Product is referenced by orders' },
    ]);
  }
  product.deletedAt = new Date();
  product.status = 'archived';
  await product.save();
  await ProductVariant.updateMany(
    { workspaceId, productId, deletedAt: null },
    { $set: { deletedAt: new Date(), status: 'archived' } },
  );
  await writeAudit({
    workspaceId,
    actor,
    action: 'product.deleted',
    entityType: 'Product',
    entityId: String(product._id),
    before: { name: product.name },
    ...meta,
  });
  return { deleted: true };
}

// ---- Variants ----

export async function createVariant(workspaceId, actor, productId, data, meta = {}) {
  const product = await Product.findOne({ _id: productId, workspaceId, deletedAt: null }).lean();
  if (!product) throw ApiError.notFound('Product not found', 'NOT_FOUND');
  const [variant] = await createVariantDocs(workspaceId, product, [data]);
  await writeAudit({
    workspaceId,
    actor,
    action: 'product.variant.created',
    entityType: 'ProductVariant',
    entityId: String(variant._id),
    after: { sku: variant.sku },
    ...meta,
  });
  return publicVariant(variant, true);
}

export async function getVariant(workspaceId, productId, variantId, showCosts = false) {
  const variant = await ProductVariant.findOne({
    _id: variantId,
    productId,
    workspaceId,
    deletedAt: null,
  }).lean();
  if (!variant) throw ApiError.notFound('Variant not found', 'NOT_FOUND');
  return publicVariant(variant, showCosts);
}

export async function updateVariant(workspaceId, actor, productId, variantId, patch, meta = {}) {
  const variant = await ProductVariant.findOne({
    _id: variantId,
    productId,
    workspaceId,
    deletedAt: null,
  }).exec();
  if (!variant) throw ApiError.notFound('Variant not found', 'NOT_FOUND');
  if (patch.sku !== undefined && patch.sku.toUpperCase() !== variant.sku) {
    await assertSkuFree(workspaceId, patch.sku, variant._id);
    variant.sku = patch.sku.toUpperCase();
  }
  if (patch.name !== undefined) variant.name = patch.name;
  if (patch.attributes !== undefined) {
    variant.attributes = {
      colour: patch.attributes.colour ?? variant.attributes?.colour ?? null,
      size: patch.attributes.size ?? variant.attributes?.size ?? null,
    };
  }
  if (patch.sellingPriceMinor !== undefined) variant.sellingPriceMinor = patch.sellingPriceMinor;
  if (patch.costPriceMinor !== undefined) variant.costPriceMinor = patch.costPriceMinor;
  if (patch.lowStockThreshold !== undefined) variant.lowStockThreshold = patch.lowStockThreshold;
  if (patch.barcode !== undefined) variant.barcode = patch.barcode;
  if (patch.weightGrams !== undefined) variant.weightGrams = patch.weightGrams;
  if (patch.status !== undefined) variant.status = patch.status;
  await variant.save();
  // stockQuantity is a *correction*: never a silent set — it goes through
  // adjustStock, which writes the StockMovement + audit rows.
  if (patch.stockQuantity !== undefined && patch.stockQuantity !== variant.stockQuantity) {
    const delta = patch.stockQuantity - variant.stockQuantity;
    await adjustStock(workspaceId, {
      variantId: variant._id,
      delta,
      reason: 'correction',
      referenceType: 'ProductVariant',
      referenceId: variant._id,
      actorId: actor?.id,
      note: patch.stockNote || 'Stock correction via variant update',
    });
  }
  await writeAudit({
    workspaceId,
    actor,
    action: 'product.variant.updated',
    entityType: 'ProductVariant',
    entityId: String(variant._id),
    ...meta,
  });
  const fresh = await ProductVariant.findById(variant._id).lean();
  return publicVariant(fresh, true);
}

export async function deleteVariant(workspaceId, actor, productId, variantId, meta = {}) {
  const variant = await ProductVariant.findOne({
    _id: variantId,
    productId,
    workspaceId,
    deletedAt: null,
  }).exec();
  if (!variant) throw ApiError.notFound('Variant not found', 'NOT_FOUND');
  const referenced = await Order.findOne({ workspaceId, 'items.variantId': variant._id, deletedAt: null })
    .select('_id')
    .lean();
  if (referenced) {
    throw ApiError.conflict('Variant has orders — archive it instead of deleting', 'CONFLICT', [
      { field: 'variantId', message: 'Variant is referenced by orders' },
    ]);
  }
  variant.deletedAt = new Date();
  variant.status = 'archived';
  await variant.save();
  await writeAudit({
    workspaceId,
    actor,
    action: 'product.variant.deleted',
    entityType: 'ProductVariant',
    entityId: String(variant._id),
    before: { sku: variant.sku },
    ...meta,
  });
  return { deleted: true };
}

// ---- Stock ----

/**
 * The ONLY way stockQuantity changes (DATABASE_SCHEMA.md §6.1).
 * Atomic $inc with a `stockQuantity >= -delta` guard so stock never goes
 * negative and two orders for the last unit cannot both succeed — the
 * second fails with INSUFFICIENT_STOCK instead of overselling.
 */
export async function adjustStock(
  workspaceId,
  { variantId, delta, reason, referenceType = null, referenceId = null, actorId = null, note = '' },
) {
  if (!Number.isInteger(delta) || delta === 0) {
    throw ApiError.unprocessable('Stock delta must be a non-zero integer', 'UNPROCESSABLE', [
      { field: 'delta', message: 'Stock delta must be a non-zero integer' },
    ]);
  }
  const guard = delta < 0 ? { stockQuantity: { $gte: -delta } } : {};
  const variant = await ProductVariant.findOneAndUpdate(
    { _id: variantId, workspaceId, deletedAt: null, ...guard },
    { $inc: { stockQuantity: delta } },
    { new: true },
  ).exec();
  if (!variant) {
    const exists = await ProductVariant.findOne({ _id: variantId, workspaceId })
      .select('_id stockQuantity')
      .lean();
    if (!exists) throw ApiError.notFound('Variant not found', 'NOT_FOUND');
    throw new ApiError(409, 'Insufficient stock', 'INSUFFICIENT_STOCK', [
      { field: 'stockQuantity', message: `Only ${exists.stockQuantity} unit(s) available` },
    ]);
  }
  const movement = await StockMovement.create({
    workspaceId,
    variantId: variant._id,
    productId: variant.productId,
    delta,
    quantityAfter: variant.stockQuantity,
    reason,
    referenceType,
    referenceId,
    actorId: actorId ? new mongoose.Types.ObjectId(actorId) : null,
    note,
  });
  if (MANUAL_REASONS.includes(reason)) {
    await writeAudit({
      workspaceId,
      actor: actorId ? { id: actorId } : null,
      action: 'stock.adjusted',
      entityType: 'ProductVariant',
      entityId: String(variant._id),
      after: { delta, reason, quantityAfter: variant.stockQuantity, note },
    });
  }
  return { variant, movement };
}

export async function listVariantStock(workspaceId, productId, variantId, query = {}) {
  const variant = await ProductVariant.findOne({
    _id: variantId,
    productId,
    workspaceId,
    deletedAt: null,
  }).lean();
  if (!variant) throw ApiError.notFound('Variant not found', 'NOT_FOUND');
  const { page, limit, skip } = parsePagination(query);
  const filter = { workspaceId, variantId: variant._id };
  const [movements, total] = await Promise.all([
    StockMovement.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    StockMovement.countDocuments(filter),
  ]);
  return {
    variantId: String(variant._id),
    stockQuantity: variant.stockQuantity,
    movements: movements.map(publicStockMovement),
    meta: buildMeta({ page, limit, total }),
  };
}

export async function listLowStock(workspaceId, query = {}) {
  const ws = await Workspace.findById(workspaceId).select('settings.lowStockThreshold').lean();
  const defaultThreshold = ws?.settings?.lowStockThreshold ?? 5;
  const { page, limit, skip } = parsePagination(query);
  // Effective threshold = per-variant override, else the workspace default.
  const variants = await ProductVariant.find({ workspaceId, deletedAt: null, status: 'active' })
    .sort({ stockQuantity: 1 })
    .lean();
  const low = variants.filter((v) => v.stockQuantity <= (v.lowStockThreshold ?? defaultThreshold));
  const products = await Product.find({
    workspaceId,
    _id: { $in: low.map((v) => v.productId) },
  })
    .select('_id name')
    .lean();
  const names = new Map(products.map((p) => [String(p._id), p.name]));
  const pageItems = low.slice(skip, skip + limit);
  return {
    variants: pageItems.map((v) => ({
      variantId: String(v._id),
      productId: String(v.productId),
      productName: names.get(String(v.productId)) ?? null,
      sku: v.sku,
      stockQuantity: v.stockQuantity,
      lowStockThreshold: v.lowStockThreshold ?? defaultThreshold,
    })),
    meta: buildMeta({ page, limit, total: low.length }),
  };
}

// ---- Performance ----

/** Delivered-basis performance from Orders (PRD §8.2); created-order counts
 *  are reported separately and labelled as such. */
export async function getProductPerformance(workspaceId, productId, query = {}, showCosts = false) {
  const product = await Product.findOne({ _id: productId, workspaceId, deletedAt: null }).lean();
  if (!product) throw ApiError.notFound('Product not found', 'NOT_FOUND');
  const match = {
    workspaceId: new mongoose.Types.ObjectId(workspaceId),
    'items.productId': new mongoose.Types.ObjectId(productId),
    deletedAt: null,
  };
  if (query.startDate || query.endDate) {
    match.createdAt = {};
    if (query.startDate) match.createdAt.$gte = new Date(`${query.startDate}T00:00:00.000Z`);
    // End day is INCLUSIVE (end of day) — same fix as ordersService
    // (Phase 6 E2E finding): a range ending today must include today.
    if (query.endDate) match.createdAt.$lte = new Date(`${query.endDate}T23:59:59.999Z`);
  }
  const [agg] = await Order.aggregate([
    { $match: match },
    { $unwind: '$items' },
    { $match: { 'items.productId': new mongoose.Types.ObjectId(productId) } },
    {
      $group: {
        _id: null,
        createdOrders: { $addToSet: '$_id' },
        deliveredOrders: { $addToSet: { $cond: [{ $eq: ['$status', 'delivered'] }, '$_id', null] } },
        returnedOrders: { $addToSet: { $cond: [{ $eq: ['$status', 'returned'] }, '$_id', null] } },
        deliveredRevenueMinor: {
          $sum: { $cond: [{ $eq: ['$status', 'delivered'] }, '$items.lineTotalMinor', 0] },
        },
        deliveredCostMinor: {
          $sum: {
            $cond: [
              { $eq: ['$status', 'delivered'] },
              { $multiply: ['$items.unitCostMinor', '$items.quantity'] },
              0,
            ],
          },
        },
        deliveredQuantity: { $sum: { $cond: [{ $eq: ['$status', 'delivered'] }, '$items.quantity', 0] } },
      },
    },
  ]);
  const created = (agg?.createdOrders ?? []).filter(Boolean).length;
  const delivered = (agg?.deliveredOrders ?? []).filter(Boolean).length;
  const returned = (agg?.returnedOrders ?? []).filter(Boolean).length;
  const revenue = agg?.deliveredRevenueMinor ?? 0;
  const cost = agg?.deliveredCostMinor ?? 0;
  const returnRate = Math.round((returned / Math.max(delivered + returned, 1)) * 10000) / 10000;
  const out = {
    productId: String(product._id),
    productName: product.name,
    deliveredOrders: delivered,
    deliveredRevenueMinor: revenue,
    deliveredQuantity: agg?.deliveredQuantity ?? 0,
    returnedOrders: returned,
    returnRate,
    createdOrders: created,
  };
  if (showCosts) {
    out.deliveredCostMinor = cost;
    out.grossProfitMinor = revenue - cost;
  }
  return out;
}

export default {
  listProducts,
  createProduct,
  getProduct,
  updateProduct,
  deleteProduct,
  createVariant,
  getVariant,
  updateVariant,
  deleteVariant,
  adjustStock,
  listVariantStock,
  listLowStock,
  getProductPerformance,
};
