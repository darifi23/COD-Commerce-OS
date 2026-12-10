import { api, unwrap } from './api'
import { buildQuery } from './products'

// AI Gateway — implemented backend contract (Phase 5 §5.4/§5.5):
// routes/v1/ai.js + services/aiService.js + services/ai/gateway.js.
// Base: `/api/v1/ai`. All calls go through the gateway; no business code
// calls an LLM provider directly. Every response carries `mode`
// (`deterministic` | `mock`) and `provider` (`deterministic` |
// `mock_llm`) — the UI always shows both, so AI output is never
// presented as fact. Roles: features + usage read (AI_READ);
// settings manage (AI_MANAGE).
//
// Implemented endpoints (there is NO GET /ai/insights, NO POST
// /ai/ask, NO GET /ai/recommendations, NO POST /ai/message-suggestion
// — the old doc §12.4 names were never implemented):
// - POST /ai/suggest-message { orderId, tone? } -> { message, tone,
//   orderId, orderNumber, provider, mode, model, usage, feature }
//   (tone ∈ friendly|formal|brief; the UI intent is mapped to a tone)
// - POST /ai/order-risk { orderId } -> { orderId, orderNumber,
//   riskScore, level, reasons, provider, mode, model, usage, feature }
// - POST /ai/summary { startDate?, endDate? } -> { period, summary,
//   data, provider, mode, model, usage, feature }
// - POST /ai/explain-performance { startDate?, endDate? } ->
//   { period, explanation, data, provider, mode, model, usage, feature }
// - GET /ai/settings -> { provider, enabled, monthlyLimitMinor,
//   monthlyCallLimit } (limits in integer centimes / calls)
// - GET /ai/usage -> { usage: [{ id, provider, model, feature,
//   tokensIn, tokensOut, costMinor, status, createdAt }],
//   month: { month, calls, costMinor } }
// - Natural-language analytics is NOT an AI endpoint: it is
//   POST /analytics/natural-language (see analyticsAdvanced.js).
//
// Money: costMinor is integer centimes (app-wide convention) — display
// with formatMoney, which divides by 100. A limit breach is 429
// AI_LIMIT_EXCEEDED (and a `limited` usage row is recorded); AI output
// never executes a financial or operational action.
export const aiService = {
  /** Workspace AI settings (provider, enabled, monthly limits). */
  getSettings: async () => unwrap(await api.get('/ai/settings')),

  /** Update AI settings (Owner/Admin/Manager). */
  updateSettings: async (patch = {}) => unwrap(await api.patch('/ai/settings', patch)),

  /** Usage rows for the current month + month totals (cost in centimes). */
  getUsage: async ({ page = 1, limit = 20, feature, provider, status } = {}) =>
    unwrap(await api.get(`/ai/usage${buildQuery({ page, limit, feature, provider, status })}`)),

  /**
   * Draft message for an agent to edit/send. `intent` is a UI intent
   * (confirm_order, delivery_follow_up, return_follow_up, win_back)
   * mapped to the backend tone; `tone` may be passed directly instead.
   * The suggestion is a draft only — sending still requires the
   * WhatsApp send endpoint + consent check; AI never sends a message.
   */
  suggestMessage: async ({ orderId, intent, tone } = {}) =>
    unwrap(
      await api.post('/ai/suggest-message', {
        orderId,
        tone: tone || INTENT_TONES[intent] || 'friendly',
      }),
    ),

  /** Rule-based risk score (0-100) + reasons for one order. */
  orderRisk: async ({ orderId } = {}) =>
    unwrap(await api.post('/ai/order-risk', { orderId })),

  /** Operational summary for a period, from real aggregates only. */
  operationalSummary: async ({ startDate, endDate } = {}) =>
    unwrap(await api.post('/ai/summary', { ...(startDate ? { startDate } : {}), ...(endDate ? { endDate } : {}) })),

  /** Performance explanation for a period, from real aggregates only. */
  explainPerformance: async ({ startDate, endDate } = {}) =>
    unwrap(
      await api.post('/ai/explain-performance', {
        ...(startDate ? { startDate } : {}),
        ...(endDate ? { endDate } : {}),
      }),
    ),
}

/** Message-suggestion intents offered by the UI. */
export const AI_MESSAGE_INTENTS = ['confirm_order', 'delivery_follow_up', 'return_follow_up', 'win_back']

/** UI intent -> backend tone (validation/ai.js: friendly|formal|brief). */
export const INTENT_TONES = Object.freeze({
  confirm_order: 'friendly',
  delivery_follow_up: 'brief',
  return_follow_up: 'formal',
  win_back: 'friendly',
})

/** Tones accepted by POST /ai/suggest-message. */
export const AI_MESSAGE_TONES = ['friendly', 'formal', 'brief']
