// Zod validation for Phase 4 routes (integrations, WhatsApp, carriers,
// shipments, jobs). Unknown fields are stripped by validate() — including
// any client-sent workspaceId, which is never authoritative.
import { z } from 'zod';
import { INTEGRATION_PROVIDERS } from '../models/Integration.js';

const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid id');

export const createIntegrationSchema = z.object({
  provider: z.enum(INTEGRATION_PROVIDERS),
  name: z.string().trim().min(1).max(120),
  adapter: z.string().trim().min(1).max(50).optional(),
  config: z.record(z.any()).optional(),
  credentials: z.record(z.any()).optional(),
  externalAccountId: z.string().trim().max(200).optional(),
  scopes: z.array(z.string()).optional(),
});

export const updateIntegrationSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  adapter: z.string().trim().min(1).max(50).optional(),
  config: z.record(z.any()).optional(),
  credentials: z.record(z.any()).optional(),
  externalAccountId: z.string().trim().max(200).nullable().optional(),
});

export const createCarrierSchema = z.object({
  name: z.string().trim().min(1).max(100),
  code: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9_-]+$/, 'Carrier code must be lowercase letters, digits, - or _'),
  status: z.enum(['active', 'inactive']).optional(),
  config: z.record(z.any()).optional(),
  settlementDelayDays: z.number().int().min(0).optional(),
  codFeeMinor: z.number().int().min(0).optional(),
  returnFeeMinor: z.number().int().min(0).optional(),
  integrationId: objectId.optional(),
});

export const updateCarrierSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  status: z.enum(['active', 'inactive']).optional(),
  config: z.record(z.any()).optional(),
  settlementDelayDays: z.number().int().min(0).optional(),
  codFeeMinor: z.number().int().min(0).optional(),
  returnFeeMinor: z.number().int().min(0).optional(),
});

export const createShipmentSchema = z.object({
  orderId: objectId,
  carrierId: objectId.optional(),
  // Sendit: the district is required per parcel (resolved from the
  // synced districts; falls back to a unique city match). Neighbourhood
  // is required for Casablanca/Mohammedia parcels.
  districtId: z.string().trim().min(1).max(100).optional(),
  districtName: z.string().trim().min(1).max(200).optional(),
  neighbourhood: z.string().trim().min(1).max(200).optional(),
});

export const senditTestParcelSchema = z
  .object({
    districtId: z.string().trim().min(1).max(100).optional(),
    districtName: z.string().trim().min(1).max(200).optional(),
    city: z.string().trim().min(1).max(200).optional(),
    neighbourhood: z.string().trim().min(1).max(200).optional(),
    phone: z.string().trim().min(1).max(30),
    address: z.string().trim().min(1).max(500).optional(),
  })
  .refine((d) => d.districtId || d.districtName || d.city, {
    message: 'districtId, districtName or city is required',
    path: ['districtId'],
  });

export const senditDistrictsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  city: z.string().trim().max(200).optional(),
  search: z.string().trim().max(100).optional(),
});

export const senditRatesQuerySchema = z
  .object({
    districtId: z.string().trim().min(1).max(100).optional(),
    districtName: z.string().trim().min(1).max(200).optional(),
    city: z.string().trim().min(1).max(200).optional(),
  })
  .refine((d) => d.districtId || d.districtName || d.city, {
    message: 'districtId, districtName or city is required',
    path: ['districtId'],
  });

export const cancelShipmentSchema = z.object({
  reason: z.string().trim().max(500).optional(),
});

export const connectIntegrationSchema = z.object({
  // Adapter-defined config (§12.2): secret fields (accessToken, apiKey,
  // appSecret, webhookSecret) are encrypted at rest; the rest is
  // non-secret provider config (phoneNumberId, storeUrl, ...).
  config: z.record(z.any()).optional(),
});

export const syncIntegrationSchema = z.object({
  kind: z.string().trim().max(100).optional(),
});

export const createWhatsAppTemplateSchema = z.object({
  name: z.string().trim().min(1).max(120),
  language: z.string().trim().min(2).max(20).optional(),
  category: z.enum(['utility', 'marketing', 'authentication']).optional(),
  body: z.string().trim().min(1).max(5000),
  variables: z.array(z.string().max(100)).max(20).optional(),
});

export const sendWhatsAppSchema = z
  .object({
    customerId: objectId.optional(),
    phone: z.string().trim().min(1).max(30).optional(),
    template: z.string().trim().min(1).max(120),
    language: z.string().trim().min(2).max(20).optional(),
    params: z.array(z.string().max(500)).max(20).optional(),
    orderId: objectId.optional(),
  })
  .refine((d) => d.customerId || d.phone, {
    message: 'customerId or phone is required',
    path: ['customerId'],
  });

export const listQuerySchema = z.object({
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  status: z.string().trim().max(50).optional(),
  name: z.string().trim().max(100).optional(),
  customerId: objectId.optional(),
  orderId: objectId.optional(),
  carrierId: objectId.optional(),
  // Shipments list (§9.1): free-text search over tracking / order /
  // shipment numbers, and a created-at date range (inclusive end day).
  search: z.string().trim().max(100).optional(),
  startDate: z.string().trim().max(30).optional(),
  endDate: z.string().trim().max(30).optional(),
});
