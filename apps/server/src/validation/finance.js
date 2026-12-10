// Finance validation — API docs §10. Money is integer centimes.
// The docs use `category` + `amount` for expenses (§10.1) while the schema
// (§18) uses `type` + `amountMinor`; both spellings are accepted and
// normalised in financeService. Currency must be MAD (multi-currency
// readiness: the field exists, conversion does not — a non-MAD amount is
// rejected, never silently treated as MAD).
import { z } from 'zod';

const intMinor = z.number().int('Must be an integer number of centimes').min(0);
const positiveMinor = z.number().int('Must be an integer number of centimes').min(1);

export const EXPENSE_TYPES = [
  'advertising',
  'packaging',
  'shipping',
  'return_shipping',
  'fees',
  'rent',
  'salaries',
  'software',
  'tools',
  'other',
];

export const AD_ALLOCATION_MODES = [
  'per_order',
  'per_delivered_order',
  'per_delivered',
  'revenue_based',
  'manual',
];

export const createExpenseSchema = z
  .object({
    date: z.string().min(1, 'date is required'),
    type: z.enum(EXPENSE_TYPES).optional(),
    category: z.enum(EXPENSE_TYPES).optional(),
    amountMinor: positiveMinor.optional(),
    amount: positiveMinor.optional(),
    currency: z.string().optional(),
    description: z.string().max(1000).optional(),
    note: z.string().max(1000).optional(),
    orderId: z.string().optional(),
    adPlatform: z.enum(['meta', 'tiktok', 'google', 'snapchat', 'other']).optional(),
    adCampaignRef: z.string().max(200).optional(),
    campaignRef: z.string().max(200).optional(),
    allocation: z.enum(AD_ALLOCATION_MODES).optional(),
    allocatedOrderIds: z.array(z.string()).max(500).optional(),
    receiptFileId: z.string().optional(),
    receiptKey: z.string().optional(),
    idempotencyKey: z.string().max(200).optional(),
  })
  .refine((d) => d.type || d.category, { message: 'type (or category) is required', path: ['type'] })
  .refine((d) => d.amountMinor !== undefined || d.amount !== undefined, {
    message: 'amountMinor (or amount) is required',
    path: ['amountMinor'],
  });

export const updateExpenseSchema = z
  .object({
    date: z.string().optional(),
    type: z.enum(EXPENSE_TYPES).optional(),
    category: z.string().max(100).optional(),
    amountMinor: positiveMinor.optional(),
    amount: positiveMinor.optional(),
    description: z.string().max(1000).optional(),
    note: z.string().max(1000).optional(),
  })
  .refine((d) => Object.keys(d).length > 0, { message: 'At least one field is required', path: [] });

export const expensesQuerySchema = z.object({
  page: z.string().optional(),
  limit: z.string().optional(),
  category: z.enum(EXPENSE_TYPES).optional(),
  type: z.enum(EXPENSE_TYPES).optional(),
  status: z.enum(['active', 'voided']).optional(),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
});

export const ledgerQuerySchema = z.object({
  page: z.string().optional(),
  limit: z.string().optional(),
  type: z.string().optional(),
  orderId: z.string().optional(),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
});

export const createPayoutSchema = z.object({
  carrierName: z.string().trim().min(1, 'carrierName is required').max(100),
  carrierId: z.string().optional(),
  payoutReference: z.string().trim().min(1, 'payoutReference is required').max(200),
  payoutDate: z.string().min(1, 'payoutDate is required'),
  periodStart: z.string().optional(),
  periodEnd: z.string().optional(),
  amountMinor: positiveMinor.optional(),
  totalAmount: positiveMinor.optional(),
  feesMinor: intMinor.optional(),
  currency: z.string().optional(),
  note: z.string().max(2000).optional(),
  allocations: z
    .array(
      z.object({
        orderId: z.string().min(1, 'orderId is required'),
        amountMinor: positiveMinor.optional(),
        amount: positiveMinor.optional(),
      }),
    )
    .min(1, 'At least one allocation is required')
    .max(1000),
});

export const updatePayoutSchema = z.object({
  status: z.enum(['received', 'confirmed', 'disputed']).optional(),
  note: z.string().max(2000).optional(),
});

export const payoutsQuerySchema = z.object({
  page: z.string().optional(),
  limit: z.string().optional(),
  carrierName: z.string().optional(),
  carrierId: z.string().optional(),
  status: z.enum(['pending', 'received', 'disputed']).optional(),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
});

export const profitQuerySchema = z.object({
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  storeId: z.string().optional(),
  city: z.string().optional(),
  carrierId: z.string().optional(),
  productId: z.string().optional(),
  adAllocationMode: z.enum(AD_ALLOCATION_MODES).optional(),
});

export const reconciliationQuerySchema = z.object({
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  carrierId: z.string().optional(),
  carrierName: z.string().optional(),
  status: z.string().optional(),
  page: z.string().optional(),
  limit: z.string().optional(),
});

export const financeSettingsSchema = z.object({
  adsAllocation: z.enum(['per_order', 'per_delivered_order', 'revenue_based', 'manual']).optional(),
  packagingMinor: intMinor.optional(),
  outboundShippingMinor: intMinor.optional(),
  returnShippingMinor: intMinor.optional(),
  feeFlatMinor: intMinor.optional(),
  feePercentageBps: z.number().int().min(0).max(10000).optional(),
});

export const recordReturnSchema = z.object({
  returnShippingCostMinor: intMinor.optional(),
  note: z.string().max(1000).optional(),
});

export const payoutImportQuerySchema = z.object({
  carrierName: z.string().trim().min(1).max(100).optional(),
  payoutDate: z.string().optional(),
});
