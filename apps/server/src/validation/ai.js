// AI validation — Phase 5 §5.4/§5.5.
import { z } from 'zod';

export const aiSettingsSchema = z
  .object({
    provider: z.enum(['deterministic', 'mock_llm']).optional(),
    enabled: z.boolean().optional(),
    monthlyLimitMinor: z.number().int().min(0).nullable().optional(),
    monthlyCallLimit: z.number().int().min(0).nullable().optional(),
  })
  .refine((d) => Object.keys(d).length > 0, { message: 'At least one field is required', path: [] });

export const suggestMessageSchema = z.object({
  orderId: z.string().min(1, 'orderId is required'),
  tone: z.enum(['friendly', 'formal', 'brief']).optional(),
});

export const orderRiskSchema = z.object({
  orderId: z.string().min(1, 'orderId is required'),
});

export const aiRangeSchema = z.object({
  startDate: z.string().optional(),
  endDate: z.string().optional(),
});

export const aiUsageQuerySchema = z.object({
  page: z.string().optional(),
  limit: z.string().optional(),
  feature: z.string().optional(),
  provider: z.enum(['deterministic', 'mock_llm']).optional(),
  status: z.enum(['completed', 'failed', 'limited']).optional(),
});
