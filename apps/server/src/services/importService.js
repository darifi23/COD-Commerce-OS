// CSV order import — DATABASE_SCHEMA.md §8.4, PRODUCT_REQUIREMENTS.md §6.7.
// DEVIATION (documented): Phase 2 processes the file synchronously
// in-process instead of a BullMQ/Redis background job — no queue
// infrastructure exists yet (PRD §6.7 allows "in-process queue otherwise").
// POST /orders/import therefore returns 202 with the finished job; the
// client polls GET /imports/:id only for consistency with the documented
// contract. A real queue is a Phase 4/5 hardening task, not a silent
// behaviour change: the job record, counts, and per-row report are the
// same shape either way.
//
// Why csv-parse: real-world CSVs contain quoted fields, embedded commas
// and newlines — a naive String.split(',') corrupts them. csv-parse is a
// small, dependency-free RFC-4180 parser. A garbage file returns a
// validation report (job status 'failed' + errors), never a 500 — the KDP
// audit lesson (DATABASE_SCHEMA.md §8.4).
import { parse } from 'csv-parse/sync';
import { ApiError } from '../../../../packages/shared/src/errors.js';
import { normalizeMoroccanPhone } from '../../../../packages/shared/src/phone.js';
import { toMinor } from '../../../../packages/shared/src/money.js';
import ImportJob from '../models/ImportJob.js';
import Order from '../models/Order.js';
import ProductVariant from '../models/ProductVariant.js';
import Workspace from '../models/Workspace.js';
import { createOrder, computeDuplicateKey, dayStringInTimezone } from './ordersService.js';
import { writeAudit } from '../utils/audit.js';
import { publicImportJob } from '../utils/serializers.js';
import { parsePagination, buildMeta } from '../../../../packages/shared/src/pagination.js';

export const MAX_ROWS = 10000;
export const ERROR_CAP = 50;

// Documented template columns (PRD §6.7). Money in the file is in MAD
// (major units, e.g. 249 or 249.00) and converted to centimes server-side;
// the variant's price is authoritative — a unit_price that disagrees with
// the variant is an error row, never silently applied.
export const CSV_COLUMNS = [
  'external_order_id',
  'customer_name',
  'phone',
  'city',
  'address',
  'sku',
  'qty',
  'unit_price',
  'discount',
  'shipping',
  'source',
  'notes',
];

const HEADER_ALIASES = {
  externalorderid: 'external_order_id',
  external_orderid: 'external_order_id',
  customername: 'customer_name',
  customer: 'customer_name',
  name: 'customer_name',
  phonenumber: 'phone',
  telephone: 'phone',
  quantity: 'qty',
  unitprice: 'unit_price',
  price: 'unit_price',
  shippingfee: 'shipping',
  shippingcharge: 'shipping',
  shipping_fee: 'shipping',
};

const SOURCE_MAP = {
  csv_import: 'csv',
  csv: 'csv',
  web: 'website',
  website: 'website',
  phone: 'manual',
  manual: 'manual',
  whatsapp: 'whatsapp',
  instagram: 'instagram',
  youcan: 'youcan',
  shopify: 'shopify',
};

function normaliseHeader(raw) {
  const key = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  if (CSV_COLUMNS.includes(key)) return key;
  return HEADER_ALIASES[key] || key;
}

export function templateCsv() {
  const example = [
    'YC-88412',
    'Fatima Zahra',
    '0612345678',
    'Casablanca',
    '12 Rue Moussa Bnou Noussair',
    'RUFFLE-BORD-S',
    '1',
    '249',
    '0',
    '0',
    'csv',
    'Called, confirmed 10:30',
  ];
  const header = CSV_COLUMNS.join(',');
  const quoted = example.map((v) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)).join(',');
  return `${header}\n${quoted}\n`;
}

export function parseCsvBuffer(buffer) {
  const text = buffer.toString('utf8').replace(/^\uFEFF/, '');
  return parse(text, {
    columns: (header) => header.map(normaliseHeader),
    trim: true,
    skip_empty_lines: true,
    relax_column_count: true,
  });
}

function rowError(errors, rowNumber, field, message, raw) {
  if (errors.length < ERROR_CAP) errors.push({ rowNumber, field, message, raw: raw ?? null });
}

async function processRow(workspaceId, actor, job, rawRow, rowNumber, counters, errors) {
  const row = rawRow;
  try {
    const phone = normalizeMoroccanPhone(String(row.phone ?? ''));
    if (!phone) throw Object.assign(new Error('Invalid Moroccan phone number'), { field: 'phone' });
    if (!String(row.customer_name ?? '').trim()) {
      throw Object.assign(new Error('Customer name is required'), { field: 'customer_name' });
    }
    if (!String(row.city ?? '').trim()) throw Object.assign(new Error('City is required'), { field: 'city' });
    if (!String(row.address ?? '').trim()) {
      throw Object.assign(new Error('Address is required'), { field: 'address' });
    }
    const sku = String(row.sku ?? '')
      .trim()
      .toUpperCase();
    if (!sku) throw Object.assign(new Error('SKU is required'), { field: 'sku' });
    const qty = Number(row.qty);
    if (!Number.isInteger(qty) || qty < 1) {
      throw Object.assign(new Error('Quantity must be an integer >= 1'), { field: 'qty' });
    }
    const variant = await ProductVariant.findOne({ workspaceId, sku, deletedAt: null }).lean();
    if (!variant) throw Object.assign(new Error(`Unknown SKU: ${sku}`), { field: 'sku' });
    let unitPriceMinor = null;
    if (row.unit_price !== undefined && String(row.unit_price).trim() !== '') {
      try {
        unitPriceMinor = toMinor(String(row.unit_price).trim());
      } catch {
        throw Object.assign(new Error('Invalid unit price'), { field: 'unit_price' });
      }
      if (unitPriceMinor !== variant.sellingPriceMinor) {
        throw Object.assign(
          new Error(
            `Unit price ${unitPriceMinor} does not match the variant price ${variant.sellingPriceMinor} (centimes)`,
          ),
          { field: 'unit_price' },
        );
      }
    }
    let discountMinor = 0;
    let shippingFeeMinor = 0;
    try {
      if (row.discount !== undefined && String(row.discount).trim() !== '') {
        discountMinor = toMinor(String(row.discount).trim());
      }
      if (row.shipping !== undefined && String(row.shipping).trim() !== '') {
        shippingFeeMinor = toMinor(String(row.shipping).trim());
      }
    } catch {
      throw Object.assign(new Error('Invalid discount or shipping amount'), { field: 'discount' });
    }
    if (discountMinor < 0 || shippingFeeMinor < 0) {
      throw Object.assign(new Error('Discount and shipping must be >= 0'), { field: 'discount' });
    }
    // Duplicate pre-check: in the CSV importer a hit is an ERROR row, not
    // a created order (DATABASE_SCHEMA.md §8.3) — unlike the manual API,
    // which warns but allows creation.
    const totalMinor = variant.sellingPriceMinor * qty - discountMinor + shippingFeeMinor;
    const ws = await Workspace.findById(workspaceId).select('timezone').lean();
    const duplicateKey = computeDuplicateKey(
      workspaceId,
      phone,
      [{ variantId: String(variant._id), quantity: qty }],
      totalMinor,
      dayStringInTimezone(new Date(), ws?.timezone || 'Africa/Casablanca'),
    );
    const externalOrderId = row.external_order_id ? String(row.external_order_id).trim() : null;
    const duplicate = externalOrderId
      ? await Order.findOne({ workspaceId, externalOrderId, deletedAt: null })
          .select('_id orderNumber')
          .lean()
      : await Order.findOne({
          workspaceId,
          duplicateKey,
          createdAt: { $gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
          deletedAt: null,
        })
          .select('_id orderNumber')
          .lean();
    if (duplicate) {
      const err = new Error(
        externalOrderId
          ? `An order with externalOrderId ${externalOrderId} already exists (${duplicate.orderNumber})`
          : `A similar order already exists (${duplicate.orderNumber})`,
      );
      err.code = 'DUPLICATE_ORDER';
      err.details = [{ field: externalOrderId ? 'external_order_id' : 'duplicate', message: err.message }];
      throw err;
    }
    const source =
      SOURCE_MAP[
        String(row.source ?? '')
          .trim()
          .toLowerCase()
      ] ||
      job.defaultSource ||
      'csv';
    const { order } = await createOrder(
      workspaceId,
      actor,
      {
        storeId: job.storeId ? String(job.storeId) : undefined,
        customer: {
          name: String(row.customer_name).trim(),
          phone: String(row.phone).trim(),
          city: String(row.city).trim(),
          address: String(row.address).trim(),
        },
        items: [{ variantId: String(variant._id), quantity: qty }],
        discountMinor,
        shippingFeeMinor,
        externalOrderId: row.external_order_id ? String(row.external_order_id).trim() : undefined,
        notes: row.notes ? String(row.notes) : '',
      },
      { source, importId: job._id, importRowNumber: rowNumber },
    );
    counters.createdCount += 1;
    return { created: true, orderId: String(order._id) };
  } catch (err) {
    const isDuplicate =
      err.code === 'DUPLICATE_ORDER' || (err.code === 'CONFLICT' && /duplicate/i.test(err.message));
    const message = err.details?.[0]?.message || err.message || 'Row could not be imported';
    const field = err.details?.[0]?.field || err.field || null;
    if (isDuplicate) {
      counters.duplicateCount += 1;
      counters.errorCount += 1;
      rowError(errors, rowNumber, field || 'duplicate', `Duplicate order: ${message}`, row);
      return { created: false, duplicate: true };
    }
    counters.errorCount += 1;
    rowError(errors, rowNumber, field, message, row);
    return { created: false, error: message };
  }
}

async function runImport(workspaceId, actor, job, rawRows) {
  job.status = 'processing';
  await job.save();
  const counters = { createdCount: 0, duplicateCount: 0, errorCount: 0 };
  const errors = [];
  const rows = rawRows.slice(0, MAX_ROWS);
  if (rawRows.length > MAX_ROWS) {
    rowError(
      errors,
      0,
      null,
      `File has ${rawRows.length} rows; only the first ${MAX_ROWS} were processed`,
      null,
    );
    counters.errorCount += 1;
  }
  // Idempotency: rows this job already imported (e.g. on reprocess) are
  // counted as duplicates, never created twice.
  for (let i = 0; i < rows.length; i++) {
    const rowNumber = i + 2; // header is row 1
    const already = await Order.findOne({
      workspaceId,
      importId: job._id,
      importRowNumber: rowNumber,
      deletedAt: null,
    })
      .select('_id')
      .lean();
    if (already) {
      counters.duplicateCount += 1;
      counters.errorCount += 1;
      rowError(errors, rowNumber, 'duplicate', 'Row was already imported by this job', rows[i]);
      continue;
    }
    await processRow(workspaceId, actor, job, rows[i], rowNumber, counters, errors);
  }
  job.createdCount = counters.createdCount;
  job.duplicateCount = counters.duplicateCount;
  job.errorCount = counters.errorCount;
  job.errors = errors;
  job.status = 'completed';
  job.completedAt = new Date();
  await job.save();
  await writeAudit({
    workspaceId,
    actor,
    action: 'order.import.completed',
    entityType: 'ImportJob',
    entityId: String(job._id),
    after: { ...counters, fileName: job.fileName },
  });
  return job;
}

export async function createImportJob(
  workspaceId,
  actor,
  file,
  { storeId = null, defaultSource = 'csv' } = {},
) {
  const job = await ImportJob.create({
    workspaceId,
    kind: 'orders',
    fileName: file.originalname || 'import.csv',
    fileKey: null,
    status: 'pending',
    storeId: storeId || null,
    defaultSource,
  });
  let rows;
  try {
    rows = parseCsvBuffer(file.buffer);
  } catch (err) {
    job.status = 'failed';
    job.totalRows = 0;
    job.errorCount = 1;
    job.errors = [{ rowNumber: 0, field: null, message: `Could not parse CSV: ${err.message}`, raw: null }];
    job.completedAt = new Date();
    await job.save();
    return publicImportJob(job);
  }
  if (!rows.length) {
    job.status = 'failed';
    job.totalRows = 0;
    job.errorCount = 1;
    job.errors = [{ rowNumber: 0, field: null, message: 'CSV file has no data rows', raw: null }];
    job.completedAt = new Date();
    await job.save();
    return publicImportJob(job);
  }
  // A file whose headers contain none of the documented columns is not a
  // valid import file at all — fail the job with a report, never a 500.
  const hasKnownColumn = Object.keys(rows[0]).some((k) => CSV_COLUMNS.includes(k));
  if (!hasKnownColumn) {
    job.status = 'failed';
    job.totalRows = rows.length;
    job.errorCount = 1;
    job.errors = [
      {
        rowNumber: 0,
        field: null,
        message: `No recognised columns — expected: ${CSV_COLUMNS.join(', ')}`,
        raw: null,
      },
    ];
    job.completedAt = new Date();
    await job.save();
    return publicImportJob(job);
  }
  job.totalRows = rows.length;
  job.rawRows = rows.slice(0, MAX_ROWS);
  await job.save();
  await runImport(workspaceId, actor, job, rows);
  const fresh = await ImportJob.findById(job._id).lean();
  return publicImportJob(fresh);
}

export async function listImportJobs(workspaceId, query = {}) {
  const { page, limit, skip } = parsePagination(query);
  const filter = { workspaceId };
  if (query.status) filter.status = query.status;
  if (query.kind) filter.kind = query.kind;
  const [items, total] = await Promise.all([
    ImportJob.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    ImportJob.countDocuments(filter),
  ]);
  return { importJobs: items.map(publicImportJob), meta: buildMeta({ page, limit, total }) };
}

export async function getImportJob(workspaceId, jobId) {
  const job = await ImportJob.findOne({ _id: jobId, workspaceId }).lean();
  if (!job) throw ApiError.notFound('Import job not found', 'NOT_FOUND');
  return publicImportJob(job);
}

export async function reprocessImportJob(workspaceId, actor, jobId) {
  const job = await ImportJob.findOne({ _id: jobId, workspaceId }).exec();
  if (!job) throw ApiError.notFound('Import job not found', 'NOT_FOUND');
  if (!job.rawRows?.length) {
    throw ApiError.unprocessable('This import has no stored rows to reprocess', 'UNPROCESSABLE', [
      { field: 'rawRows', message: 'No stored rows' },
    ]);
  }
  job.createdCount = 0;
  job.duplicateCount = 0;
  job.errorCount = 0;
  job.errors = [];
  job.completedAt = null;
  await runImport(workspaceId, actor, job, job.rawRows);
  const fresh = await ImportJob.findById(job._id).lean();
  return publicImportJob(fresh);
}

export async function deleteImportJob(workspaceId, actor, jobId, meta = {}) {
  const job = await ImportJob.findOne({ _id: jobId, workspaceId }).exec();
  if (!job) throw ApiError.notFound('Import job not found', 'NOT_FOUND');
  await job.deleteOne();
  await writeAudit({
    workspaceId,
    actor,
    action: 'order.import.deleted',
    entityType: 'ImportJob',
    entityId: String(job._id),
    before: { fileName: job.fileName },
    ...meta,
  });
  return { deleted: true };
}

export default {
  CSV_COLUMNS,
  templateCsv,
  parseCsvBuffer,
  createImportJob,
  listImportJobs,
  getImportJob,
  reprocessImportJob,
  deleteImportJob,
};
