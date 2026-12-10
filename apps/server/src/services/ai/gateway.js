// AI Gateway — Phase 5 §5.4. Provider-agnostic interface:
//   complete(feature, input) -> { output, usage, provider, mode }
// Providers in this phase:
//  - `deterministic` (DEFAULT): rule-based, no external call, cost 0.
//    Output is computed from the input data by local code — it is a
//    suggestion, never a fact, and never executes an action.
//  - `mock_llm`: canned template responses, clearly labelled with a
//    [MOCK] marker, costed from a fixed mock rate table. It NEVER claims
//    real LLM output and makes no network call.
// No real LLM SDK dependency is added in this phase.
//
// Limits are enforced BEFORE calling the provider: monthly cost cap and
// monthly call cap from the workspace AI settings. Exceeding either
// returns 429 AI_LIMIT_EXCEEDED (and records a `limited` usage row so the
// block is visible). Data minimisation: callers pass only the fields the
// feature needs — never passwords, tokens, or full customer records.
import mongoose from 'mongoose';
import { ApiError } from '../../../../../packages/shared/src/errors.js';
import AIUsage from '../../models/AIUsage.js';
import Workspace from '../../models/Workspace.js';
import { writeAudit } from '../../utils/audit.js';
import logger from '../../utils/logger.js';
import { checkAiCallLimit } from '../billingService.js';

export const DETERMINISTIC_MODEL = 'deterministic-v1';
export const MOCK_MODEL = 'mock-llm-v1';

// Fixed mock rate table (integer centimes per 1,000 tokens, rounded up
// per side). A mock call is never free, so cost caps are exercisable in
// tests without a real provider.
export const MOCK_RATES_MINOR_PER_1000 = Object.freeze({ input: 20, output: 60 });

export const AI_FEATURES = Object.freeze(['suggest_message', 'order_risk', 'summary', 'explain_performance']);

export function estimateTokens(text) {
  // Rough deterministic estimate: ~4 chars per token, min 1.
  return Math.max(1, Math.ceil(String(text ?? '').length / 4));
}

export function mockCostMinor(tokensIn, tokensOut) {
  return (
    Math.ceil(tokensIn / 1000) * MOCK_RATES_MINOR_PER_1000.input +
    Math.ceil(tokensOut / 1000) * MOCK_RATES_MINOR_PER_1000.output
  );
}

export function publicAISettings(ws) {
  const a = ws?.settings?.ai ?? {};
  return {
    provider: a.provider ?? 'deterministic',
    enabled: a.enabled ?? true,
    monthlyLimitMinor: a.monthlyLimitMinor ?? null,
    monthlyCallLimit: a.monthlyCallLimit ?? null,
  };
}

export async function getAISettings(workspaceId) {
  const ws = await Workspace.findById(workspaceId).select('settings').lean();
  if (!ws) throw ApiError.notFound('Workspace not found', 'NOT_FOUND');
  return publicAISettings(ws);
}

export async function updateAISettings(workspaceId, actor, patch, meta = {}) {
  const ws = await Workspace.findById(workspaceId);
  if (!ws) throw ApiError.notFound('Workspace not found', 'NOT_FOUND');
  const before = publicAISettings(ws);
  const a = ws.settings.ai ?? {};
  if (patch.provider !== undefined) a.provider = patch.provider;
  if (patch.enabled !== undefined) a.enabled = patch.enabled;
  if (patch.monthlyLimitMinor !== undefined) a.monthlyLimitMinor = patch.monthlyLimitMinor;
  if (patch.monthlyCallLimit !== undefined) a.monthlyCallLimit = patch.monthlyCallLimit;
  ws.settings.ai = a;
  await ws.save();
  const after = publicAISettings(ws);
  await writeAudit({
    workspaceId,
    actor,
    action: 'ai.settings_changed',
    entityType: 'Workspace',
    entityId: String(workspaceId),
    before,
    after,
    ...meta,
  });
  return after;
}

function monthBounds(now = new Date()) {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0));
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1, 0, 0, 0, 0));
  return { start, end };
}

export async function getMonthlyUsage(workspaceId, now = new Date()) {
  const { start, end } = monthBounds(now);
  const [agg] = await AIUsage.aggregate([
    {
      $match: { workspaceId: new mongoose.Types.ObjectId(workspaceId), createdAt: { $gte: start, $lt: end } },
    },
    { $group: { _id: null, calls: { $sum: 1 }, costMinor: { $sum: '$costMinor' } } },
  ]);
  return {
    month: start.toISOString().slice(0, 7),
    calls: agg?.calls ?? 0,
    costMinor: agg?.costMinor ?? 0,
    completedCalls: 0,
    period: { start, end },
  };
}

async function recordUsage({
  workspaceId,
  provider,
  model,
  feature,
  tokensIn,
  tokensOut,
  costMinor,
  status,
  error,
  actor,
}) {
  try {
    return await AIUsage.create({
      workspaceId,
      provider,
      model,
      feature,
      tokensIn,
      tokensOut,
      costMinor,
      status,
      error: error || null,
      requestedBy: actor?.id ? new mongoose.Types.ObjectId(actor.id) : null,
    });
  } catch (err) {
    // Usage tracking must never break the feature call itself.
    logger.error('AI usage recording failed', { feature, message: err.message });
    return null;
  }
}

/**
 * The provider-agnostic entry point. `handlers` maps feature → function
 * (input, { provider, mode }) returning the output string/object for that
 * provider. Deterministic handlers compute from the input; mock handlers
 * return canned templates. The gateway owns limits, labelling and usage
 * recording — features own only their (read-only) computation.
 */
export async function complete(workspaceId, actor, feature, input, handlers) {
  if (!AI_FEATURES.includes(feature)) {
    throw ApiError.badRequest(`Unknown AI feature: ${feature}`, 'VALIDATION_ERROR', [
      { field: 'feature', message: `Must be one of ${AI_FEATURES.join(', ')}` },
    ]);
  }
  const settings = await getAISettings(workspaceId);
  const provider = settings.provider;
  const model = provider === 'mock_llm' ? MOCK_MODEL : DETERMINISTIC_MODEL;
  const mode = provider === 'mock_llm' ? 'mock' : 'deterministic';
  if (!settings.enabled) {
    await recordUsage({
      workspaceId,
      provider,
      model,
      feature,
      tokensIn: 0,
      tokensOut: 0,
      costMinor: 0,
      status: 'limited',
      error: 'AI features are disabled for this workspace',
      actor,
    });
    throw ApiError.unprocessable('AI features are disabled for this workspace', 'AI_DISABLED', [
      { field: 'enabled', message: 'Enable AI in the workspace AI settings first' },
    ]);
  }
  const usage = await getMonthlyUsage(workspaceId);
  // Phase 6 §6.6 — the PLAN's monthly AI call limit is the outer bound:
  // on the free plan it is 0, so AI is off until the workspace upgrades.
  // A plan breach is 429 AI_LIMIT_EXCEEDED with a `limited` usage row,
  // exactly like a workspace-settings cap breach below.
  try {
    await checkAiCallLimit(workspaceId, usage.calls);
  } catch (err) {
    await recordUsage({
      workspaceId,
      provider,
      model,
      feature,
      tokensIn: 0,
      tokensOut: 0,
      costMinor: 0,
      status: 'limited',
      error: err.message,
      actor,
    });
    throw err;
  }
  // Limits are checked BEFORE the provider is called.
  if (settings.monthlyCallLimit !== null && settings.monthlyCallLimit !== undefined) {
    if (usage.calls >= settings.monthlyCallLimit) {
      await recordUsage({
        workspaceId,
        provider,
        model,
        feature,
        tokensIn: 0,
        tokensOut: 0,
        costMinor: 0,
        status: 'limited',
        error: `Monthly AI call limit reached (${usage.calls}/${settings.monthlyCallLimit})`,
        actor,
      });
      throw new ApiError(
        429,
        `AI monthly call limit reached (${usage.calls}/${settings.monthlyCallLimit} calls) — raise the limit in AI settings or wait until next month`,
        'AI_LIMIT_EXCEEDED',
      );
    }
  }
  if (settings.monthlyLimitMinor !== null && settings.monthlyLimitMinor !== undefined) {
    if (usage.costMinor >= settings.monthlyLimitMinor) {
      await recordUsage({
        workspaceId,
        provider,
        model,
        feature,
        tokensIn: 0,
        tokensOut: 0,
        costMinor: 0,
        status: 'limited',
        error: `Monthly AI cost limit reached (${usage.costMinor}/${settings.monthlyLimitMinor} centimes)`,
        actor,
      });
      throw new ApiError(
        429,
        `AI monthly cost limit reached (${usage.costMinor}/${settings.monthlyLimitMinor} centimes) — raise the limit in AI settings or wait until next month`,
        'AI_LIMIT_EXCEEDED',
      );
    }
  }
  const handler = handlers?.[provider] || handlers?.deterministic;
  if (typeof handler !== 'function') {
    throw ApiError.notImplemented(`No ${provider} handler for feature ${feature}`, 'NOT_IMPLEMENTED');
  }
  let output;
  try {
    output = await handler(input, { provider, mode });
  } catch (err) {
    await recordUsage({
      workspaceId,
      provider,
      model,
      feature,
      tokensIn: estimateTokens(JSON.stringify(input ?? '')),
      tokensOut: 0,
      costMinor: 0,
      status: 'failed',
      error: String(err?.message || err).slice(0, 1000),
      actor,
    });
    throw err;
  }
  const outputText = typeof output === 'string' ? output : JSON.stringify(output ?? '');
  const tokensIn = estimateTokens(JSON.stringify(input ?? ''));
  const tokensOut = estimateTokens(outputText);
  const costMinor = provider === 'mock_llm' ? mockCostMinor(tokensIn, tokensOut) : 0;
  const row = await recordUsage({
    workspaceId,
    provider,
    model,
    feature,
    tokensIn,
    tokensOut,
    costMinor,
    status: 'completed',
    actor,
  });
  return {
    output,
    usage: { tokensIn, tokensOut, costMinor, usageId: row ? String(row._id) : null },
    provider,
    model,
    mode,
    feature,
  };
}

export async function listUsage(workspaceId, query = {}) {
  const page = Math.max(1, Number.parseInt(query.page ?? '1', 10) || 1);
  const limit = Math.min(100, Math.max(1, Number.parseInt(query.limit ?? '20', 10) || 20));
  const skip = (page - 1) * limit;
  const filter = { workspaceId };
  if (query.feature) filter.feature = query.feature;
  if (query.provider) filter.provider = query.provider;
  if (query.status) filter.status = query.status;
  const [items, total] = await Promise.all([
    AIUsage.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    AIUsage.countDocuments(filter),
  ]);
  const month = await getMonthlyUsage(workspaceId);
  return {
    items,
    meta: { page, limit, total, pages: Math.ceil(total / limit) },
    month: { month: month.month, calls: month.calls, costMinor: month.costMinor },
  };
}

export default {
  DETERMINISTIC_MODEL,
  MOCK_MODEL,
  MOCK_RATES_MINOR_PER_1000,
  AI_FEATURES,
  estimateTokens,
  mockCostMinor,
  publicAISettings,
  getAISettings,
  updateAISettings,
  getMonthlyUsage,
  complete,
  listUsage,
};
