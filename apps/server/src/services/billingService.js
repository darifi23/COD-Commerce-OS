// Billing / subscriptions — Phase 6 §6.6 (DATABASE_SCHEMA.md §20,
// API docs §12.5, PRD §12.5).
//
// What this is: the Subscription model + plan definitions + server-side
// limit enforcement. What it is NOT: a payment integration. NO billing
// provider has been chosen and no credentials exist — `provider` is the
// placeholder interface value `'manual'`: plan changes are made by the
// workspace Owner in the app, no payment is collected, no card is
// charged, no invoice is issued. Every plan carries
// `priceMinor: null` + `paymentConfigured: false` until Waha sets prices
// and chooses a provider. Never present a plan as paid.
//
// Plans are PROVISIONAL (DATABASE_SCHEMA §20): the numbers below are
// starting defaults, not Waha-approved pricing. Free-plan numbers come
// from DATABASE_SCHEMA §20 (100 orders/month, 3 seats, 1 store, 0 AI
// calls, 0 WhatsApp messages); paid tiers are the same shape scaled up.
//
// Enforcement (the point of this module): limits are checked in the
// SERVICES that create the billable thing, never only in the UI —
//   orders:  ordersService.createOrder → checkOrderLimit
//   seats:   workspaceService.inviteMember → checkTeamLimit
//   AI:      ai/gateway.complete → checkAiCallLimit (429 AI_LIMIT_EXCEEDED)
// A direct API call that exceeds a limit gets 403 SUBSCRIPTION_LIMIT
// (429 for AI, matching the gateway's existing limit behaviour) with
// the documented error envelope naming the limit and the plan.
// checkWhatsappLimit / checkStoreLimit are implemented and unit-tested
// but NOT yet wired into the WhatsApp send / store-create paths (see
// docs/LAUNCH_READINESS.md — pre-launch gap: wiring them on the free
// plan's 0-message limit would block the mock flows the pilot still
// relies on; they must be wired before any paid plan is sold).
//
// Usage is always computed from the real collections (orders, members +
// pending invitations, stores, AIUsage, Messages) for the current UTC
// calendar month — no separate counter collection that can drift
// (DATABASE_SCHEMA §20).
import mongoose from 'mongoose';
import { ApiError } from '../../../../packages/shared/src/errors.js';
import Subscription from '../models/Subscription.js';
import Order from '../models/Order.js';
import WorkspaceMember from '../models/WorkspaceMember.js';
import WorkspaceInvitation from '../models/WorkspaceInvitation.js';
import Store from '../models/Store.js';
import AIUsage from '../models/AIUsage.js';
import Message from '../models/Message.js';
import { writeAudit } from '../utils/audit.js';

// Plan definitions — provisional, see the header. `priceMinor: null`
// means "no price set, payment not configured" — never invent a price.
export const PLANS = Object.freeze({
  free: Object.freeze({
    id: 'free',
    name: 'Free',
    priceMinor: null,
    currency: 'MAD',
    paymentConfigured: false,
    limits: Object.freeze({
      maxOrdersPerMonth: 100,
      maxTeamMembers: 3,
      maxStores: 1,
      maxAiCallsPerMonth: 0,
      maxWhatsappMessagesPerMonth: 0,
    }),
  }),
  starter: Object.freeze({
    id: 'starter',
    name: 'Starter',
    priceMinor: null,
    currency: 'MAD',
    paymentConfigured: false,
    limits: Object.freeze({
      maxOrdersPerMonth: 500,
      maxTeamMembers: 5,
      maxStores: 3,
      maxAiCallsPerMonth: 100,
      maxWhatsappMessagesPerMonth: 500,
    }),
  }),
  growth: Object.freeze({
    id: 'growth',
    name: 'Growth',
    priceMinor: null,
    currency: 'MAD',
    paymentConfigured: false,
    limits: Object.freeze({
      maxOrdersPerMonth: 2000,
      maxTeamMembers: 10,
      maxStores: 5,
      maxAiCallsPerMonth: 500,
      maxWhatsappMessagesPerMonth: 2000,
    }),
  }),
  scale: Object.freeze({
    id: 'scale',
    name: 'Scale',
    priceMinor: null,
    currency: 'MAD',
    paymentConfigured: false,
    limits: Object.freeze({
      maxOrdersPerMonth: 10000,
      maxTeamMembers: 25,
      maxStores: 10,
      maxAiCallsPerMonth: 2000,
      maxWhatsappMessagesPerMonth: 10000,
    }),
  }),
});

export const PLAN_IDS = Object.freeze(Object.keys(PLANS));

export function monthBounds(now = new Date()) {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0));
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1, 0, 0, 0, 0));
  return { start, end };
}

function planLimits(planId) {
  return { ...PLANS[planId].limits };
}

export function publicPlan(planId) {
  const p = PLANS[planId];
  return {
    id: p.id,
    name: p.name,
    priceMinor: p.priceMinor,
    currency: p.currency,
    paymentConfigured: p.paymentConfigured,
    limits: { ...p.limits },
  };
}

export function listPlans() {
  return PLAN_IDS.map((id) => publicPlan(id));
}

/** Latest subscription row for the workspace, creating the free plan on first use. */
export async function getOrCreateSubscription(workspaceId) {
  const id = new mongoose.Types.ObjectId(workspaceId);
  let sub = await Subscription.findOne({ workspaceId: id }).sort({ createdAt: -1 }).exec();
  const { start, end } = monthBounds();
  if (!sub) {
    sub = await Subscription.create({
      workspaceId: id,
      plan: 'free',
      status: 'trialing',
      currentPeriodStart: start,
      currentPeriodEnd: end,
      limits: planLimits('free'),
      provider: 'manual',
    });
    return sub;
  }
  // Roll the stored billing period forward when a new month started so
  // currentPeriodEnd never shows a stale month.
  if (!sub.currentPeriodEnd || sub.currentPeriodEnd <= new Date()) {
    sub.currentPeriodStart = start;
    sub.currentPeriodEnd = end;
    await sub.save();
  }
  return sub;
}

export async function getCurrentUsage(workspaceId) {
  const id = new mongoose.Types.ObjectId(workspaceId);
  const { start, end } = monthBounds();
  const inMonth = { $gte: start, $lt: end };
  const [orders, members, pendingInvites, stores, aiCalls, whatsappMessages] = await Promise.all([
    Order.countDocuments({ workspaceId: id, createdAt: inMonth }),
    WorkspaceMember.countDocuments({ workspaceId: id, status: 'active' }),
    WorkspaceInvitation.countDocuments({ workspaceId: id, status: 'pending' }),
    Store.countDocuments({ workspaceId: id, deletedAt: null }),
    AIUsage.countDocuments({ workspaceId: id, createdAt: inMonth }),
    Message.countDocuments({ workspaceId: id, direction: 'outbound', createdAt: inMonth }),
  ]);
  return {
    month: start.toISOString().slice(0, 7),
    period: { start, end },
    orders,
    seats: members + pendingInvites,
    members,
    pendingInvites,
    stores,
    aiCalls,
    whatsappMessages,
  };
}

export async function getSubscription(workspaceId) {
  const sub = await getOrCreateSubscription(workspaceId);
  const usage = await getCurrentUsage(workspaceId);
  return { subscription: sub, usage };
}

/**
 * Usage for an explicit date range (GET /billing/usage ?startDate&endDate).
 * Orders / AI calls / WhatsApp messages are counted inside the range;
 * seats and stores are point-in-time counts (they have no "in a range"
 * meaning) and are always the current values.
 */
export async function getUsageForRange(workspaceId, { startDate, endDate } = {}) {
  const id = new mongoose.Types.ObjectId(workspaceId);
  let start;
  let end;
  if (startDate || endDate) {
    start = startDate ? new Date(`${startDate}T00:00:00.000Z`) : new Date(0);
    end = endDate
      ? new Date(new Date(`${endDate}T00:00:00.000Z`).getTime() + 24 * 60 * 60 * 1000)
      : new Date();
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
      throw ApiError.badRequest('Invalid date range', 'VALIDATION_ERROR', [
        { field: 'startDate', message: 'startDate must be before endDate (YYYY-MM-DD)' },
      ]);
    }
  } else {
    ({ start, end } = monthBounds());
  }
  const inRange = { $gte: start, $lt: end };
  const [orders, members, pendingInvites, stores, aiCalls, whatsappMessages] = await Promise.all([
    Order.countDocuments({ workspaceId: id, createdAt: inRange }),
    WorkspaceMember.countDocuments({ workspaceId: id, status: 'active' }),
    WorkspaceInvitation.countDocuments({ workspaceId: id, status: 'pending' }),
    Store.countDocuments({ workspaceId: id, deletedAt: null }),
    AIUsage.countDocuments({ workspaceId: id, createdAt: inRange }),
    Message.countDocuments({ workspaceId: id, direction: 'outbound', createdAt: inRange }),
  ]);
  return {
    period: { start, end },
    orders,
    seats: members + pendingInvites,
    members,
    pendingInvites,
    stores,
    aiCalls,
    whatsappMessages,
  };
}

/**
 * Owner-only plan change (manual provider). Creates a NEW subscription
 * row and cancels the previous active one — history is kept, and a
 * downgrade never deletes workspace data (existing orders, members and
 * stores stay readable; only NEW creates past the new limits are
 * blocked). Audited as billing.plan_changed.
 */
export async function changePlan(workspaceId, actor, planId, meta = {}) {
  if (!PLANS[planId]) {
    throw ApiError.badRequest(`Unknown plan: ${planId}`, 'VALIDATION_ERROR', [
      { field: 'planId', message: `Must be one of ${PLAN_IDS.join(', ')}` },
    ]);
  }
  const current = await getOrCreateSubscription(workspaceId);
  if (current.plan === planId && current.status !== 'cancelled') {
    return current;
  }
  const { start, end } = monthBounds();
  const next = await Subscription.create({
    workspaceId: new mongoose.Types.ObjectId(workspaceId),
    plan: planId,
    status: planId === 'free' ? 'trialing' : 'active',
    currentPeriodStart: start,
    currentPeriodEnd: end,
    limits: planLimits(planId),
    provider: 'manual',
  });
  await Subscription.updateOne({ _id: current._id }, { $set: { status: 'cancelled' } });
  await writeAudit({
    workspaceId,
    actor,
    action: 'billing.plan_changed',
    entityType: 'Subscription',
    entityId: String(next._id),
    before: { plan: current.plan, status: current.status },
    after: { plan: planId, status: next.status, provider: 'manual' },
    ...meta,
  });
  return next;
}

function limitError(limitName, limit, used, plan) {
  return ApiError.subscriptionLimit(
    `${limitName} limit reached (${used}/${limit}) on the ${plan} plan — upgrade the plan to continue`,
    [{ field: limitName, message: `${limitName} limit reached`, limit, used, plan }],
  );
}

/** Orders: called at the top of ordersService.createOrder. */
export async function checkOrderLimit(workspaceId) {
  const sub = await getOrCreateSubscription(workspaceId);
  const usage = await getCurrentUsage(workspaceId);
  if (usage.orders >= sub.limits.maxOrdersPerMonth) {
    throw limitError('ordersPerMonth', sub.limits.maxOrdersPerMonth, usage.orders, sub.plan);
  }
  return { limit: sub.limits.maxOrdersPerMonth, used: usage.orders, plan: sub.plan };
}

/** Seats: called at the top of workspaceService.inviteMember. Seats in use = active members + pending invitations. */
export async function checkTeamLimit(workspaceId) {
  const sub = await getOrCreateSubscription(workspaceId);
  const usage = await getCurrentUsage(workspaceId);
  if (usage.seats >= sub.limits.maxTeamMembers) {
    throw limitError('teamMembers', sub.limits.maxTeamMembers, usage.seats, sub.plan);
  }
  return { limit: sub.limits.maxTeamMembers, used: usage.seats, plan: sub.plan };
}

/** AI calls: called by ai/gateway.complete before the provider is called. */
export async function checkAiCallLimit(workspaceId, callsUsedThisMonth) {
  const sub = await getOrCreateSubscription(workspaceId);
  if (callsUsedThisMonth >= sub.limits.maxAiCallsPerMonth) {
    throw new ApiError(
      429,
      `AI monthly call limit reached (${callsUsedThisMonth}/${sub.limits.maxAiCallsPerMonth} calls) on the ${sub.plan} plan — upgrade the plan or wait until next month`,
      'AI_LIMIT_EXCEEDED',
    );
  }
  return { limit: sub.limits.maxAiCallsPerMonth, used: callsUsedThisMonth, plan: sub.plan };
}

/** WhatsApp: implemented + unit-tested, NOT yet wired into the send path (see header). */
export async function checkWhatsappLimit(workspaceId) {
  const sub = await getOrCreateSubscription(workspaceId);
  const usage = await getCurrentUsage(workspaceId);
  if (usage.whatsappMessages >= sub.limits.maxWhatsappMessagesPerMonth) {
    throw limitError(
      'whatsappMessagesPerMonth',
      sub.limits.maxWhatsappMessagesPerMonth,
      usage.whatsappMessages,
      sub.plan,
    );
  }
  return { limit: sub.limits.maxWhatsappMessagesPerMonth, used: usage.whatsappMessages, plan: sub.plan };
}

/** Stores: implemented + unit-tested, NOT yet wired into store creation (see header). */
export async function checkStoreLimit(workspaceId) {
  const sub = await getOrCreateSubscription(workspaceId);
  const usage = await getCurrentUsage(workspaceId);
  if (usage.stores >= sub.limits.maxStores) {
    throw limitError('stores', sub.limits.maxStores, usage.stores, sub.plan);
  }
  return { limit: sub.limits.maxStores, used: usage.stores, plan: sub.plan };
}

export default {
  PLANS,
  PLAN_IDS,
  monthBounds,
  publicPlan,
  listPlans,
  getOrCreateSubscription,
  getCurrentUsage,
  getUsageForRange,
  getSubscription,
  changePlan,
  checkOrderLimit,
  checkTeamLimit,
  checkAiCallLimit,
  checkWhatsappLimit,
  checkStoreLimit,
};
