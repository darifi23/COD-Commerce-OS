import { z } from 'zod';

export const createStoreSchema = z.object({
  name: z.string().trim().min(1, 'Store name is required').max(120),
  type: z.enum(['website', 'youcan', 'shopify', 'instagram', 'whatsapp', 'manual', 'other']).optional(),
  url: z.string().trim().url('Invalid URL').optional().nullable(),
  currency: z.enum(['MAD']).optional(),
  isDefault: z.boolean().optional(),
});

export const updateStoreSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    type: z.enum(['website', 'youcan', 'shopify', 'instagram', 'whatsapp', 'manual', 'other']).optional(),
    url: z.string().trim().url('Invalid URL').optional().nullable(),
    isDefault: z.boolean().optional(),
    status: z.enum(['active', 'archived']).optional(),
  })

  .refine((v) => Object.keys(v).length > 0, { message: 'At least one field must be provided' });

export default { createStoreSchema, updateStoreSchema };
