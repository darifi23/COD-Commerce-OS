// Zod validation — orders. Money is integer centimes; the client sends
// only variantId + quantity per line — prices are snapshotted server-side.
// Client-supplied price keys are rejected with 422 by the
// rejectClientPrices middleware (it must run BEFORE validate(), because
// validate() strips unknown fields).
import { z } from 'zod';
import { ApiError } from '../../../../packages/shared/src/errors.js';
import { ORDER_STATUSES } from '../../../../packages/shared/src/orderStatus.js';

const intMinor = z.number().int('Must be an integer number of centimes').min(0);

const ORDER_SOURCES = ['manual', 'website', 'youcan', 'shopify', 'whatsapp', 'instagram', 'csv'];

// Price/cost keys a client must never send — sending one is a 422, not a
// silent strip (API_DOCUMENTATION.md §8.3).
const FORBIDDEN_PRICE_KEYS = [
  'unitPriceMinor',
  'unitCostMinor',
  'lineTotalMinor',
  'codAmountMinor',
  'totalMinor',
  'subtotalMinor',
  'productCostMinor',
  'expectedCodMinor',
  'deliveredCodMinor',
  'settledMinor',
  'unitPrice',
  'unitCost',
  'lineTotal',
  'codAmount',
  'subtotal',
  'total',
  'price',
  'costPrice',
];

export function rejectClientPrices(req, _res, next) {
  const found = [];
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  for (const key of FORBIDDEN_PRICE_KEYS) {
    if (Object.prototype.hasOwnProperty.call(body, key)) found.push(key);
  }
  if (Array.isArray(body.items)) {
    for (const item of body.items) {
      if (item && typeof item === 'object') {
        for (const key of FORBIDDEN_PRICE_KEYS) {
          if (Object.prototype.hasOwnProperty.call(item, key)) found.push(`items.${key}`);
        }
      }
    }
  }
  if (found.length) {
    return next(
      ApiError.unprocessable(
        'Prices are set server-side from the variant — do not send price fields',
        'UNPROCESSABLE',
        found.map((field) => ({ field, message: 'Client-supplied price is not allowed' })),
      ),
    );
  }
  next();
}

const orderItemInputSchema = z.object({
  variantId: z.string().min(1, 'variantId is required'),
  quantity: z.number().int('Quantity must be an integer').min(1, 'Quantity must be at least 1'),
});

export const createOrderSchema = z.object({
  storeId: z.string().trim().optional(),
  source: z.enum(ORDER_SOURCES).optional(),
  customer: z.object({
    name: z.string().trim().min(1, 'Customer name is required').max(200),
    phone: z.string().trim().min(1, 'Customer phone is required').max(30),
    city: z.string().trim().min(1, 'City is required').max(100),
    address: z.string().trim().min(1, 'Address is required').max(500),
    email: z.string().trim().toLowerCase().email('Invalid email address').optional(),
    notes: z.string().max(2000).optional(),
  }),
  items: z.array(orderItemInputSchema).min(1, 'At least one item is required').max(20),
  discountMinor: intMinor.optional(),
  shippingFeeMinor: intMinor.optional(),
  externalOrderId: z.string().trim().max(200).optional(),
  notes: z.string().max(2000).optional(),
  customerNotes: z.string().max(2000).optional(),
  tags: z.array(z.string().trim().max(50)).max(20).optional(),
  allowDuplicate: z.boolean().optional(),
  duplicateReason: z.string().trim().max(500).optional(),
});

export const updateOrderSchema = z
  .object({
    customer: z
      .object({
        name: z.string().trim().min(1).max(200).optional(),
        phone: z.string().trim().min(1).max(30).optional(),
        city: z.string().trim().max(100).optional(),
        address: z.string().trim().max(500).optional(),
        email: z.string().trim().toLowerCase().email('Invalid email address').optional().nullable(),
      })
      .optional(),
    city: z.string().trim().min(1).max(100).optional(),
    address: z.string().trim().max(500).optional(),
    notes: z.string().max(2000).optional(),
    customerNotes: z.string().max(2000).optional(),
    tags: z.array(z.string().trim().max(50)).max(20).optional(),
    discountMinor: intMinor.optional(),
    shippingFeeMinor: intMinor.optional(),
    items: z.array(orderItemInputSchema).min(1).max(20).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'At least one field must be provided' });

export const transitionOrderSchema = z
  .object({
    to: z.enum(ORDER_STATUSES),
    note: z.string().max(2000).optional(),
  })
  .superRefine((v, ctx) => {
    if ((v.to === 'delivered' || v.to === 'cancelled') && !v.note?.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['note'],
        message: `A note is required when moving an order to ${v.to}`,
      });
    }
  });

export const bulkOrdersSchema = z.object({
  action: z.enum(['confirm', 'cancel', 'assign_carrier', 'add_tag', 'export']),
  orderIds: z.array(z.string().min(1)).min(1, 'At least one order id is required').max(200),
  params: z
    .object({
      carrierId: z.string().optional(),
      tag: z.string().trim().max(50).optional(),
      tags: z.array(z.string().trim().max(50)).max(20).optional(),
    })
    .optional(),
});

export const orderNoteSchema = z.object({
  text: z.string().trim().min(1, 'Note text is required').max(2000),
});

export const resolveDuplicateSchema = z.object({
  resolution: z.enum(['not_duplicate', 'duplicate_cancel']),
  duplicateOfId: z.string().optional(),
});

const dateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD');

export const ordersQuerySchema = z.object({
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  sort: z.string().max(50).optional(),
  search: z.string().max(200).optional(),
  status: z.enum(ORDER_STATUSES).optional(),
  paymentStatus: z.enum(['unpaid', 'cod_pending', 'collected', 'settled', 'refunded']).optional(),
  shippingStatus: z
    .enum([
      'not_shipped',
      'ready',
      'shipped',
      'in_transit',
      'out_for_delivery',
      'delivery_problem',
      'delivered',
      'returned_to_sender',
      'cancelled',
    ])
    .optional(),
  city: z.string().max(100).optional(),
  storeId: z.string().optional(),
  source: z.enum(ORDER_SOURCES).optional(),
  customerId: z.string().optional(),
  tag: z.string().max(50).optional(),
  startDate: dateString.optional(),
  endDate: dateString.optional(),
});

export const importQuerySchema = z.object({
  storeId: z.string().optional(),
  defaultSource: z.enum(ORDER_SOURCES).optional(),
});

export default {
  rejectClientPrices,
  createOrderSchema,
  updateOrderSchema,
  transitionOrderSchema,
  bulkOrdersSchema,
  orderNoteSchema,
  resolveDuplicateSchema,
  ordersQuerySchema,
  importQuerySchema,
};
