import { z } from 'zod';

export const createWorkspaceSchema = z.object({
  name: z.string().trim().min(1, 'Workspace name is required').max(120),
  currency: z.enum(['MAD']).optional(),
  timezone: z.string().max(100).optional(),
  locale: z.enum(['en', 'fr', 'ar']).optional(),
  contactEmail: z.string().trim().toLowerCase().email('Invalid email address').optional(),
  contactPhone: z.string().trim().max(30).optional(),
});

export const updateWorkspaceSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    locale: z.enum(['en', 'fr', 'ar']).optional(),
    timezone: z.string().max(100).optional(),
    contactEmail: z.string().trim().toLowerCase().email('Invalid email address').optional().nullable(),
    contactPhone: z.string().trim().max(30).optional().nullable(),
    settings: z
      .object({
        adsAllocation: z.enum(['per_order', 'per_delivered_order', 'revenue_based', 'manual']).optional(),
        showCostsToOperators: z.boolean().optional(),
        codConfirmationRequired: z.boolean().optional(),
        lowStockThreshold: z.number().int().min(0).optional(),
        orderNumberPrefix: z.string().max(10).optional(),
      })

      .optional(),
  })

  .refine((v) => Object.keys(v).length > 0, { message: 'At least one field must be provided' });

export const inviteMemberSchema = z.object({
  email: z.string().trim().toLowerCase().email('Invalid email address'),
  role: z.enum(['admin', 'manager', 'operator', 'viewer']),
});

export const acceptInviteSchema = z.object({ token: z.string().min(1, 'Invitation token is required') });

export const changeRoleSchema = z.object({
  role: z.enum(['owner', 'admin', 'manager', 'operator', 'viewer']),
});

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

export default {
  createWorkspaceSchema,
  updateWorkspaceSchema,
  inviteMemberSchema,
  acceptInviteSchema,
  changeRoleSchema,
  paginationQuerySchema,
};
