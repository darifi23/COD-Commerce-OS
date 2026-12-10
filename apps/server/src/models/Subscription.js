// Subscriptions — DATABASE_SCHEMA.md §20, Phase 6 §6.6.
// The workspace's billing plan. One active row per workspace; history is
// kept (a plan change creates a new row and cancels the old one — it
// never edits the old row in place, so the plan history is auditable).
//
// Billing provider: NONE chosen yet. `provider` is the placeholder
// interface value `'manual'` — plan changes are made by the workspace
// Owner in the app (or by an admin on request) and NO payment is
// collected, no card is charged, no invoice is issued. `priceMinor` is
// null on every plan until Waha sets prices; the API labels every plan
// `payment_not_configured`. Do not present any plan as paid until a
// real provider is connected (see docs/LAUNCH_READINESS.md).
//
// Limits are stored ON the subscription row, not hardcoded in services,
// so a plan change is a data change — but the plan DEFINITIONS (the
// numbers for each plan id) live in services/billingService.js PLANS
// and are the single source of truth for what a plan means. Plan names
// and limits are PROVISIONAL (DATABASE_SCHEMA §20) — pricing and final
// limits are Waha's business decision, not yet made.
import mongoose from 'mongoose';

const { Schema } = mongoose;

export const SUBSCRIPTION_PLANS = Object.freeze(['free', 'starter', 'growth', 'scale']);
export const SUBSCRIPTION_STATUSES = Object.freeze([
  'trialing',
  'active',
  'past_due',
  'cancelled',
  'expired',
]);

const limitsSchema = new Schema(
  {
    maxOrdersPerMonth: { type: Number, required: true, min: 0, validate: Number.isInteger },
    maxTeamMembers: { type: Number, required: true, min: 1, validate: Number.isInteger },
    maxStores: { type: Number, required: true, min: 1, validate: Number.isInteger },
    maxAiCallsPerMonth: { type: Number, required: true, min: 0, validate: Number.isInteger },
    maxWhatsappMessagesPerMonth: { type: Number, required: true, min: 0, validate: Number.isInteger },
  },
  { _id: false },
);

const subscriptionSchema = new Schema(
  {
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
    plan: { type: String, enum: SUBSCRIPTION_PLANS, required: true, default: 'free' },
    status: { type: String, enum: SUBSCRIPTION_STATUSES, required: true, default: 'trialing' },
    trialEndsAt: { type: Date, default: null },
    currentPeriodStart: { type: Date, default: null },
    currentPeriodEnd: { type: Date, default: null },
    limits: { type: limitsSchema, required: true },
    // Placeholder billing provider interface — 'manual' only. A real
    // provider id (e.g. 'stripe') must never appear here until that
    // provider is actually connected and collecting payment.
    provider: { type: String, enum: ['manual'], default: 'manual', required: true },
    externalCustomerId: { type: String, default: null },
    externalSubscriptionId: { type: String, default: null },
  },
  { timestamps: true },
);

// Latest row per workspace = the current subscription (DATABASE_SCHEMA §20).
subscriptionSchema.index({ workspaceId: 1, createdAt: -1 }, { name: 'subscriptions_workspace_created' });
subscriptionSchema.index({ workspaceId: 1, status: 1 }, { name: 'subscriptions_workspace_status' });

export default mongoose.model('Subscription', subscriptionSchema);
