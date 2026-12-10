// Returns validation — Phase 5 §5.3.
import { z } from 'zod';

export const RETURN_REASONS = ['damaged', 'wrong_item', 'size_fit', 'customer_refused', 'other'];

const intMinor = z.number().int('Must be an integer number of centimes').min(0);

export const requestReturnSchema = z.object({
  orderId: z.string().min(1, 'orderId is required'),
  reason: z.enum(RETURN_REASONS),
  items: z
    .array(
      z.object({
        variantId: z.string().min(1, 'variantId is required'),
        productId: z.string().optional(),
        quantity: z.number().int().min(1),
      }),
    )
    .min(1)
    .max(50)
    .optional(),
  restock: z.boolean().optional(),
  returnShippingMinor: intMinor.optional(),
  notes: z.string().max(2000).optional(),
});

export const returnsQuerySchema = z.object({
  page: z.string().optional(),
  limit: z.string().optional(),
  status: z
    .enum(['requested', 'approved', 'received', 'restocked', 'exchanged', 'refunded', 'rejected'])
    .optional(),
  orderId: z.string().optional(),
  reason: z.enum(RETURN_REASONS).optional(),
});

export const returnNoteSchema = z.object({
  notes: z.string().max(2000).optional(),
});
