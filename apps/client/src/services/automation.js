import { api, unwrap } from './api'
import { buildQuery } from './products'

// Automation — implemented backend contract (Phase 5 §5.1/§5.2):
// routes/v1/automation.js + services/automationService.js +
// models/AutomationRule.js + validation/automation.js.
// Base: `/api/v1/automation`. Roles: rules/runs Manager+
// (AUTOMATION_MANAGE / AUTOMATION_READ), tasks Operator+.
//
// Implemented contract (this file is the single source of truth on the
// client for it — the old API-doc §12.1 enum was wrong and is no longer
// followed):
// - Triggers: order_created, order_status_changed, order_delivered,
//   order_no_answer, order_returned, order_high_value. A rule whose
//   trigger is order_created / order_status_changed also fires as
//   order_high_value when totalMinor >= 50000 (500 MAD).
// - Actions (deterministic only — nothing here changes order status or
//   money): send_whatsapp_template, create_task, send_internal_note,
//   add_order_note, set_order_tag. `assign_member` and `change_status`
//   are NOT implemented and are not offered.
// - Actions are FLAT objects: { type, templateName, templateLanguage,
//   params: [strings], title, note, dueHours, tag } — NOT a nested
//   `params` object.
// - Conditions: AND semantics. Fields: totalMinor, status, city,
//   source, paymentStatus, shippingStatus, customerReturnRate,
//   customerTotalOrders, customerDeliveredOrders,
//   customerCancelledOrders, customerReturnedOrders,
//   confirmationAttempts. Operators: eq, ne, gt, gte, lt, lte,
//   contains, in, not_in.
// - Runs: { id, ruleId, triggerEvent, orderId, eventId, status
//   (queued|running|succeeded|failed|dead), attempts, maxAttempts,
//   depth, error, result: { actions: [{ type, status, ... }] },
//   idempotencyKey }. Idempotency key is ruleId+orderId+eventId.
// - Loop guard: depth > 3 stops the chain (no run is created).
// - Retries: automation.run job, 3 attempts, then status `dead`.
// - Starter templates: POST /automation/rules/templates/seed,
//   idempotent on templateKey, 3 templates, all disabled by default.
//   Returns { created: [rules], skipped: [{ templateKey, ruleId }],
//   seeded }.
export const automationService = {
  // -- Rules ---------------------------------------------------------------
  listRules: async ({ page = 1, limit = 20, enabled, trigger } = {}) =>
    api.get(`/automation/rules${buildQuery({ page, limit, enabled, trigger })}`),

  createRule: async ({ name, trigger, conditions = [], actions = [], enabled = true } = {}) =>
    unwrap(
      await api.post('/automation/rules', {
        name,
        trigger,
        conditions,
        actions,
        enabled,
      }),
    ),

  getRule: async (id) => unwrap(await api.get(`/automation/rules/${encodeURIComponent(id)}`)),

  updateRule: async (id, patch = {}) =>
    unwrap(await api.patch(`/automation/rules/${encodeURIComponent(id)}`, patch)),

  setRuleEnabled: async (id, enabled) => unwrap(await api.patch(`/automation/rules/${encodeURIComponent(id)}`, { enabled })),

  deleteRule: async (id) => unwrap(await api.delete(`/automation/rules/${encodeURIComponent(id)}`)),

  /** Seed the 3 starter templates (idempotent; disabled by default). */
  seedStarterTemplates: async () =>
    unwrap(await api.post('/automation/rules/templates/seed', {})),

  // -- Runs (execution history; failed/dead runs stay visible) --------
  // `run`: { id, ruleId, triggerEvent, orderId, eventId, status,
  //          attempts, maxAttempts, depth, error, result, createdAt }.
  listRuns: async ({ page = 1, limit = 20, ruleId, status, orderId } = {}) =>
    api.get(`/automation/runs${buildQuery({ page, limit, ruleId, status, orderId })}`),

  getRun: async (id) => unwrap(await api.get(`/automation/runs/${encodeURIComponent(id)}`)),

  // -- Tasks (follow-ups created by rules, or manually) --------------------
  listTasks: async ({ page = 1, limit = 20, status, assigneeId, orderId, ruleId } = {}) =>
    api.get(`/automation/tasks${buildQuery({ page, limit, status, assigneeId, orderId, ruleId })}`),

  createTask: async ({ orderId, ruleId, title, note, dueAt, dueHours } = {}) =>
    unwrap(
      await api.post('/automation/tasks', {
        ...(orderId ? { orderId } : {}),
        ...(ruleId ? { ruleId } : {}),
        title,
        ...(note ? { note } : {}),
        ...(dueAt ? { dueAt } : {}),
        ...(dueHours !== undefined ? { dueHours } : {}),
      }),
    ),

  updateTask: async (id, { status, title, note, dueAt } = {}) =>
    unwrap(
      await api.patch(`/automation/tasks/${encodeURIComponent(id)}`, {
        ...(status ? { status } : {}),
        ...(title ? { title } : {}),
        ...(note !== undefined ? { note } : {}),
        ...(dueAt !== undefined ? { dueAt } : {}),
      }),
    ),

  markTaskDone: async (id) => unwrap(await api.patch(`/automation/tasks/${encodeURIComponent(id)}`, { status: 'done' })),
}

/** Implemented triggers (models/AutomationRule.js). */
export const AUTOMATION_TRIGGERS = [
  'order_created',
  'order_status_changed',
  'order_delivered',
  'order_no_answer',
  'order_returned',
  'order_high_value',
]

/** Implemented deterministic action types (models/AutomationRule.js). */
export const AUTOMATION_ACTIONS = [
  'send_whatsapp_template',
  'create_task',
  'send_internal_note',
  'add_order_note',
  'set_order_tag',
]

/** Implemented condition fields (validation/automation.js). */
export const AUTOMATION_CONDITION_FIELDS = [
  'totalMinor',
  'status',
  'city',
  'source',
  'paymentStatus',
  'shippingStatus',
  'customerReturnRate',
  'customerTotalOrders',
  'customerDeliveredOrders',
  'customerCancelledOrders',
  'customerReturnedOrders',
  'confirmationAttempts',
]

/** Numeric condition fields (values are sent as numbers, not strings). */
export const AUTOMATION_NUMERIC_CONDITION_FIELDS = [
  'totalMinor',
  'customerReturnRate',
  'customerTotalOrders',
  'customerDeliveredOrders',
  'customerCancelledOrders',
  'customerReturnedOrders',
  'confirmationAttempts',
]

/** Implemented condition operators (validation/automation.js). */
export const AUTOMATION_CONDITION_OPERATORS = [
  'eq',
  'ne',
  'gt',
  'gte',
  'lt',
  'lte',
  'contains',
  'in',
  'not_in',
]

/** Implemented run statuses (models/AutomationRun.js). */
export const AUTOMATION_RUN_STATUSES = ['queued', 'running', 'succeeded', 'failed', 'dead']

/**
 * Starter automations (roadmap task 5.2) via the idempotent seed
 * endpoint — the backend creates the 3 starter rules (disabled by
 * default) and reports which were created vs already existed.
 * Returns { created: [rules], skipped: [{ templateKey, ruleId }],
 * seeded, failed: [] } — `failed` is always empty (the endpoint
 * either succeeds or returns an error); it is kept so callers can
 * keep reading `result.failed.length` as before.
 */
export async function seedStarterTemplates() {
  const data = await automationService.seedStarterTemplates()
  return {
    created: data?.created ?? [],
    skipped: data?.skipped ?? [],
    seeded: data?.seeded ?? 0,
    failed: [],
  }
}
