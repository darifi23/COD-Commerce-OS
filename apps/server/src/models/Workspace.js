// Workspaces — DATABASE_SCHEMA.md §2. The tenant. All tenant data hangs off it.
import mongoose from 'mongoose';

const { Schema } = mongoose;

const financeSettingsSchema = new Schema(
  {
    // Per-parcel cost defaults (integer centimes) used by the profit engine
    // when an order has no per-order cost snapshot. DATABASE_SCHEMA §7
    // specifies no fee shape, so fees are a flat amount plus a percentage
    // in basis points (100 bps = 1%), applied per delivered order on its
    // delivered COD, rounded half-up. Defaults are documented, not hidden:
    // packaging 500 (5.00 MAD), outbound shipping 2500 (25.00 MAD),
    // return shipping 2500, fees 0.
    packagingMinor: { type: Number, default: 500, min: 0 },
    outboundShippingMinor: { type: Number, default: 2500, min: 0 },
    returnShippingMinor: { type: Number, default: 2500, min: 0 },
    feeFlatMinor: { type: Number, default: 0, min: 0 },
    feePercentageBps: { type: Number, default: 0, min: 0, max: 10000 },
  },
  { _id: false },
);

const settingsSchema = new Schema(
  {
    adsAllocation: {
      type: String,
      enum: ['per_order', 'per_delivered_order', 'revenue_based', 'manual'],
      default: 'per_delivered_order',
    },
    finance: { type: financeSettingsSchema, default: () => ({}) },
    showCostsToOperators: { type: Boolean, default: false },
    codConfirmationRequired: { type: Boolean, default: true },
    lowStockThreshold: { type: Number, default: 5, min: 0 },
    orderNumberPrefix: { type: String, default: 'CMD', maxlength: 10 },
    orderNumberNext: { type: Number, default: 1, min: 1 },
    whatsappEnabled: { type: Boolean, default: false },
  },
  { _id: false },
);

const workspaceSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
    ownerId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    status: {
      type: String,
      enum: ['active', 'suspended', 'trialing', 'past_due'],
      default: 'trialing',
    },
    defaultCurrency: { type: String, enum: ['MAD'], default: 'MAD' },
    locale: { type: String, enum: ['en', 'fr', 'ar'], default: 'fr' },
    timezone: { type: String, default: 'Africa/Casablanca' },
    logoUrl: { type: String, default: null },
    contactEmail: { type: String, default: null, lowercase: true, trim: true },
    contactPhone: { type: String, default: null, trim: true },
    settings: { type: settingsSchema, default: () => ({}) },
  },
  { timestamps: true },
);

workspaceSchema.index({ slug: 1 }, { unique: true, name: 'workspaces_slug_unique' });
workspaceSchema.index({ ownerId: 1, createdAt: -1 }, { name: 'workspaces_owner_created' });
workspaceSchema.index({ status: 1, createdAt: -1 }, { name: 'workspaces_status_created' });

export default mongoose.model('Workspace', workspaceSchema);
