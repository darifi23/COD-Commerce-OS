// Zod validation — customers. Names follow DATABASE_SCHEMA.md §7
// (firstName/lastName); a single `name` is accepted as a convenience and
// split into first/last by the service.
import { z } from 'zod';

export const createCustomerSchema = z.object({
  name: z.string().trim().min(1, 'Customer name is required').max(200).optional(),
  firstName: z.string().trim().min(1).max(100).optional(),
  lastName: z.string().trim().max(100).optional(),
  phone: z.string().trim().min(1, 'Phone is required').max(30),
  phoneRaw: z.string().trim().max(30).optional(),
  phoneSecondary: z.string().trim().max(30).optional(),
  email: z.string().trim().toLowerCase().email('Invalid email address').optional().nullable(),
  city: z.string().trim().max(100).optional(),
  address: z.string().max(500).optional(),
  notes: z.string().max(5000).optional(),
  tags: z.array(z.string().trim().max(50)).max(20).optional(),
  whatsappConsent: z.enum(['granted', 'denied', 'unknown']).optional(),
});

export const updateCustomerSchema = z
  .object({
    name: z.string().trim().min(1).max(200).optional(),
    firstName: z.string().trim().min(1).max(100).optional(),
    lastName: z.string().trim().max(100).optional(),
    phone: z.string().trim().min(1).max(30).optional(),
    phoneSecondary: z.string().trim().max(30).optional().nullable(),
    email: z.string().trim().toLowerCase().email('Invalid email address').optional().nullable(),
    city: z.string().trim().max(100).optional().nullable(),
    address: z.string().max(500).optional().nullable(),
    notes: z.string().max(5000).optional(),
    tags: z.array(z.string().trim().max(50)).max(20).optional(),
    whatsappConsent: z.enum(['granted', 'denied', 'unknown']).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'At least one field must be provided' });

export const customersQuerySchema = z.object({
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  search: z.string().max(200).optional(),
  tag: z.string().max(50).optional(),
  returnRateBand: z.enum(['low', 'medium', 'high']).optional(),
});

export const customerOrdersQuerySchema = z.object({
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  status: z.string().max(50).optional(),
});

export default {
  createCustomerSchema,
  updateCustomerSchema,
  customersQuerySchema,
  customerOrdersQuerySchema,
};
