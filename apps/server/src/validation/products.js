// Zod validation — products & variants. Money is integer centimes;
// field names follow DATABASE_SCHEMA.md §5–6 (sellingPriceMinor,
// costPriceMinor, stockQuantity) — the API doc's price/costPrice/stockQty
// aliases are NOT accepted.
import { z } from 'zod';

const intMinor = z.number().int('Must be an integer number of centimes').min(0);

export const variantInputSchema = z.object({
  sku: z.string().trim().min(1, 'SKU is required').max(50),
  name: z.string().trim().min(1).max(200).optional(),
  attributes: z
    .object({ colour: z.string().trim().max(100).optional(), size: z.string().trim().max(100).optional() })
    .optional(),
  sellingPriceMinor: intMinor,
  costPriceMinor: intMinor,
  currency: z.enum(['MAD']).optional(),
  stockQuantity: z.number().int().min(0).optional(),
  lowStockThreshold: z.number().int().min(0).optional().nullable(),
  barcode: z.string().trim().max(100).optional().nullable(),
  weightGrams: z.number().int().min(0).optional().nullable(),
  status: z.enum(['active', 'archived']).optional(),
});

export const createProductSchema = z.object({
  name: z.string().trim().min(1, 'Product name is required').max(200),
  storeId: z.string().trim().optional(),
  description: z.string().max(5000).optional(),
  category: z.string().trim().max(100).optional().nullable(),
  images: z
    .array(
      z.object({
        key: z.string().max(500).optional(),
        url: z.string().max(2000).optional(),
        alt: z.string().max(200).optional(),
        sortOrder: z.number().int().optional(),
      }),
    )
    .max(10)
    .optional(),
  status: z.enum(['active', 'draft', 'archived']).optional(),
  tags: z.array(z.string().trim().max(50)).max(20).optional(),
  variants: z.array(variantInputSchema).max(100).optional(),
});

export const updateProductSchema = z
  .object({
    name: z.string().trim().min(1).max(200).optional(),
    storeId: z.string().trim().optional().nullable(),
    description: z.string().max(5000).optional(),
    category: z.string().trim().max(100).optional().nullable(),
    images: z
      .array(
        z.object({
          key: z.string().max(500).optional(),
          url: z.string().max(2000).optional(),
          alt: z.string().max(200).optional(),
          sortOrder: z.number().int().optional(),
        }),
      )
      .max(10)
      .optional(),
    status: z.enum(['active', 'draft', 'archived']).optional(),
    tags: z.array(z.string().trim().max(50)).max(20).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'At least one field must be provided' });

export const updateVariantSchema = z
  .object({
    sku: z.string().trim().min(1).max(50).optional(),
    name: z.string().trim().min(1).max(200).optional(),
    attributes: z
      .object({ colour: z.string().trim().max(100).optional(), size: z.string().trim().max(100).optional() })
      .optional(),
    sellingPriceMinor: intMinor.optional(),
    costPriceMinor: intMinor.optional(),
    stockQuantity: z.number().int().min(0).optional(),
    stockNote: z.string().max(1000).optional(),
    lowStockThreshold: z.number().int().min(0).optional().nullable(),
    barcode: z.string().trim().max(100).optional().nullable(),
    weightGrams: z.number().int().min(0).optional().nullable(),
    status: z.enum(['active', 'archived']).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'At least one field must be provided' });

export const stockAdjustmentSchema = z.object({
  type: z.enum(['restock', 'adjustment', 'damage', 'loss']),
  qtyDelta: z
    .number()
    .int()
    .refine((n) => n !== 0, { message: 'qtyDelta must be non-zero' }),
  reason: z.string().trim().min(1, 'Reason is required').max(500),
  note: z.string().max(1000).optional(),
});

export const productsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  search: z.string().max(200).optional(),
  status: z.enum(['active', 'draft', 'archived']).optional(),
  storeId: z.string().optional(),
});

export const performanceQuerySchema = z.object({
  startDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'startDate must be YYYY-MM-DD')
    .optional(),
  endDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'endDate must be YYYY-MM-DD')
    .optional(),
});

export default {
  variantInputSchema,
  createProductSchema,
  updateProductSchema,
  updateVariantSchema,
  stockAdjustmentSchema,
  productsQuerySchema,
  performanceQuerySchema,
};
