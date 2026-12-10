// Billing validation — API docs §12.5 (Phase 6).
import { z } from 'zod';
import { PLAN_IDS } from '../services/billingService.js';

export const changePlanSchema = z.object({
  planId: z.enum(PLAN_IDS, { errorMap: () => ({ message: `planId must be one of ${PLAN_IDS.join(', ')}` }) }),
});

export const billingUsageQuerySchema = z.object({
  startDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'startDate must be YYYY-MM-DD')
    .optional(),
  endDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'endDate must be YYYY-MM-DD')
    .optional(),
});
