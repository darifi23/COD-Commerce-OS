// Dashboard / analytics / carriers validation — API docs §11, §9.1.
// Query strings only; Zod strips unknown fields.
import { z } from 'zod';

export const dashboardQuerySchema = z.object({
  startDate: z.string().optional(),
  endDate: z.string().optional(),
});

const GROUP_BY = ['day', 'week', 'month'];

export const analyticsOrdersQuerySchema = z.object({
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  groupBy: z.enum(GROUP_BY).optional(),
  storeId: z.string().optional(),
  city: z.string().optional(),
  carrierId: z.string().optional(),
});

export const analyticsRevenueQuerySchema = z.object({
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  groupBy: z.enum(GROUP_BY).optional(),
  basis: z.enum(['realised', 'expected', 'delivered']).optional(),
  storeId: z.string().optional(),
  city: z.string().optional(),
  carrierId: z.string().optional(),
});

export const deliveryPerformanceQuerySchema = z.object({
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  storeId: z.string().optional(),
  city: z.string().optional(),
  carrierId: z.string().optional(),
});

export const analyticsCustomersQuerySchema = z.object({
  startDate: z.string().optional(),
  endDate: z.string().optional(),
});

export const advancedAnalyticsQuerySchema = z.object({
  startDate: z.string().optional(),
  endDate: z.string().optional(),
});

export const naturalLanguageSchema = z.object({
  query: z.string().trim().min(1, 'query is required').max(1000),
});
