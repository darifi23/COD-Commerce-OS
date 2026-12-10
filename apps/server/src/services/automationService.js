// Automation engine — Phase 5 §5.1/§5.2. Deterministic triggers,
// conditions (AND semantics) and actions only.
//
// Safety rules (normative for this module):
//  - Actions NEVER change order status or money. The action list in
//    models/AutomationRule.js is the whole surface; a rule carrying any
//    other action type fails its run (it can only get in via a direct DB
//    write, since the API validates the enum).
//  - Loop guard: max depth 3 per causal chain. triggerAutomation() takes a
//    depth; anything above 3 stops and logs, creating no runs.
//  - Idempotency: at most 1 run per rule per order per trigger event —
//    idempotencyKey = ruleId:orderId:eventId, unique-indexed.
//  - Firing never blocks the order write: triggerAutomation() catches its
//    own errors per rule and logs them; callers fire-and-forget it.
//  - Retries: a failing run is retried by the jobs queue (automation.run,
//    up to 3 attempts, exponential backoff); after the last attempt the
//    run is `dead` and stays visible in run history.
import mongoose from 'mongoose';
import { ApiError } from '../../../../packages/shared/src/errors.js';
import { parsePagination, buildMeta } from '../../../../packages/shared/src/pagination.js';
import AutomationRule, { AUTOMATION_TRIGGERS } from '../models/AutomationRule.js';
import AutomationRun from '../models/AutomationRun.js';
import AutomationTask from '../models/AutomationTask.js';
import Order from '../models/Order.js';
import OrderEvent from '../models/OrderEvent.js';
import Customer from '../models/Customer.js';
import { enqueue } from '../jobs/queue.js';
import { writeAudit } from '../utils/audit.js';
import { sendTemplateMessage } from './whatsappService.js';
import logger from '../utils/logger.js';

export const MAX_DEPTH = 3;
export const MAX_RUN_ATTEMPTS = 3;
// A rule whose trigger is order_created / order_status_changed also fires
// as order_high_value when the order is high-value (500 MAD = 50000
// centimes — the starter-template threshold).
export const HIGH_VALUE_THRESHOLD_MINOR = 50000;

const SYSTEM_ACTOR = { id: null, name: 'Automation', email: '' };

// ---- Variable interpolation ----
// {{orderNumber}} {{customerName}} {{totalMinor}} {{totalMAD}} {{city}}
// {{status}} {{phone}} — values come from the order/customer only.
export function interpolate(template, ctx) {
  return String(template ?? '').replace(/\{\{\s*(\w+)\s*\}\}/g, (_m, key) =>
    ctx[key] !== undefined && ctx[key] !== null ? String(ctx[key]) : '',
  );
}

export function buildTriggerContext(order, customer) {
  const metrics = customer?.metrics ?? {};
  const name = order.customerSnapshot
    ? `${order.customerSnapshot.firstName || ''} ${order.customerSnapshot.lastName || ''}`.trim()
    : '';
  return {
    totalMinor: order.totalMinor ?? 0,
    totalMAD: ((order.totalMinor ?? 0) / 100).toFixed(2),
    status: order.status,
    city: order.city ?? order.customerSnapshot?.city ?? '',
    source: order.source,
    paymentStatus: order.paymentStatus,
    shippingStatus: order.shippingStatus,
    customerReturnRate: metrics.returnRate ?? 0,
    customerTotalOrders: metrics.totalOrders ?? 0,
    customerDeliveredOrders: metrics.deliveredOrders ?? 0,
    customerCancelledOrders: metrics.cancelledOrders ?? 0,
    customerReturnedOrders: metrics.returnedOrders ?? 0,
    confirmationAttempts: order.confirmationAttempts ?? 0,
    orderNumber: order.orderNumber,
    customerName: name,
    phone: order.customerSnapshot?.phone ?? customer?.phone ?? '',
  };
}

export function evaluateCondition(condition, ctx) {
  const actual = ctx[condition.field];
  const expected = condition.value;
  switch (condition.operator) {
    case 'eq':
      return actual === expected;
    case 'ne':
      return actual !== expected;
    case 'gt':
      return typeof actual === 'number' && actual > expected;
    case 'gte':
      return typeof actual === 'number' && actual >= expected;
    case 'lt':
      return typeof actual === 'number' && actual < expected;
    case 'lte':
      return typeof actual === 'number' && actual <= expected;
    case 'contains':
      return typeof actual === 'string' && typeof expected === 'string' && actual.includes(expected);
    case 'in':
      return Array.isArray(expected) && expected.includes(actual);
    case 'not_in':
      return Array.isArray(expected) && !expected.includes(actual);
    default:
      return false;
  }
}

export function evaluateConditions(conditions, ctx) {
  return (conditions ?? []).every((c) => evaluateCondition(c, ctx));
}

// ---- Rule CRUD ----

export async function listRules(workspaceId, query = {}) {
  const { page, limit, skip } = parsePagination(query);
  const filter = { workspaceId };
  if (query.trigger) filter.trigger = query.trigger;
  if (query.enabled !== undefined) filter.enabled = query.enabled === 'true';
  const [items, total] = await Promise.all([
    AutomationRule.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    AutomationRule.countDocuments(filter),
  ]);
  return { items, meta: buildMeta({ page, limit, total }) };
}

export async function getRule(workspaceId, ruleId) {
  const rule = await AutomationRule.findOne({ _id: ruleId, workspaceId }).lean();
  if (!rule) throw ApiError.notFound('Automation rule not found', 'NOT_FOUND');
  return rule;
}

export async function createRule(workspaceId, actor, data, meta = {}) {
  const rule = await AutomationRule.create({
    workspaceId,
    name: data.name,
    trigger: data.trigger,
    conditions: data.conditions || [],
    actions: data.actions,
    enabled: data.enabled ?? false,
    createdBy: actor?.id ? new mongoose.Types.ObjectId(actor.id) : null,
  });
  await writeAudit({
    workspaceId,
    actor,
    action: 'automation.rule_created',
    entityType: 'AutomationRule',
    entityId: String(rule._id),
    after: { name: rule.name, trigger: rule.trigger, enabled: rule.enabled },
    ...meta,
  });
  return rule;
}

export async function updateRule(workspaceId, actor, ruleId, patch, meta = {}) {
  const rule = await AutomationRule.findOne({ _id: ruleId, workspaceId });
  if (!rule) throw ApiError.notFound('Automation rule not found', 'NOT_FOUND');
  const before = { name: rule.name, trigger: rule.trigger, enabled: rule.enabled };
  if (patch.name !== undefined) rule.name = patch.name;
  if (patch.trigger !== undefined) rule.trigger = patch.trigger;
  if (patch.conditions !== undefined) rule.conditions = patch.conditions;
  if (patch.actions !== undefined) rule.actions = patch.actions;
  if (patch.enabled !== undefined) rule.enabled = patch.enabled;
  await rule.save();
  await writeAudit({
    workspaceId,
    actor,
    action: 'automation.rule_updated',
    entityType: 'AutomationRule',
    entityId: String(rule._id),
    before,
    after: { name: rule.name, trigger: rule.trigger, enabled: rule.enabled },
    ...meta,
  });
  return rule;
}

export async function deleteRule(workspaceId, actor, ruleId, meta = {}) {
  const rule = await AutomationRule.findOne({ _id: ruleId, workspaceId });
  if (!rule) throw ApiError.notFound('Automation rule not found', 'NOT_FOUND');
  await AutomationRule.deleteOne({ _id: rule._id });
  await writeAudit({
    workspaceId,
    actor,
    action: 'automation.rule_deleted',
    entityType: 'AutomationRule',
    entityId: String(rule._id),
    before: { name: rule.name, trigger: rule.trigger },
    ...meta,
  });
  return { deleted: true };
}

export async function setRuleEnabled(workspaceId, actor, ruleId, enabled, meta = {}) {
  const rule = await updateRule(workspaceId, actor, ruleId, { enabled }, meta);
  await writeAudit({
    workspaceId,
    actor,
    action: enabled ? 'automation.rule_enabled' : 'automation.rule_disabled',
    entityType: 'AutomationRule',
    entityId: String(rule._id),
    after: { enabled },
    ...meta,
  });
  return rule;
}

// ---- Starter templates (§5.2) ----
// Disabled by default; idempotent on templateKey — re-seeding creates
// nothing new. The engine fires them like any other rule once enabled.
export const STARTER_TEMPLATES = Object.freeze([
  {
    templateKey: 'starter:new_order_confirmation',
    name: 'New-order confirmation (WhatsApp)',
    trigger: 'order_created',
    conditions: [],
    actions: [
      {
        type: 'send_whatsapp_template',
        templateName: 'order_confirmation',
        templateLanguage: 'en',
        params: ['{{orderNumber}}', '{{totalMAD}}'],
      },
    ],
    enabled: false,
  },
  {
    templateKey: 'starter:high_value_follow_up',
    name: 'High-value order follow-up task',
    trigger: 'order_high_value',
    conditions: [{ field: 'totalMinor', operator: 'gte', value: HIGH_VALUE_THRESHOLD_MINOR }],
    actions: [
      {
        type: 'create_task',
        title: 'Follow up high-value order {{orderNumber}} ({{totalMAD}} MAD)',
        note: 'Order {{orderNumber}} for {{customerName}} in {{city}} totals {{totalMAD}} MAD. Call to confirm before shipping.',
        dueHours: 24,
      },
    ],
    enabled: false,
  },
  {
    templateKey: 'starter:no_answer_retry',
    name: 'No-answer retry reminder',
    trigger: 'order_no_answer',
    conditions: [],
    actions: [
      {
        type: 'create_task',
        title: 'Retry call for no-answer order {{orderNumber}}',
        note: 'Customer {{customerName}} ({{phone}}) did not answer for order {{orderNumber}}. Retry the confirmation call.',
        dueHours: 24,
      },
    ],
    enabled: false,
  },
]);

export async function seedStarterTemplates(workspaceId, actor, meta = {}) {
  const created = [];
  const skipped = [];
  for (const tpl of STARTER_TEMPLATES) {
    const existing = await AutomationRule.findOne({ workspaceId, templateKey: tpl.templateKey }).lean();
    if (existing) {
      skipped.push({ templateKey: tpl.templateKey, ruleId: String(existing._id) });
      continue;
    }
    const rule = await AutomationRule.create({
      workspaceId,
      ...tpl,
      createdBy: actor?.id ? new mongoose.Types.ObjectId(actor.id) : null,
    });
    created.push(rule);
    await writeAudit({
      workspaceId,
      actor,
      action: 'automation.rule_created',
      entityType: 'AutomationRule',
      entityId: String(rule._id),
      after: { name: rule.name, trigger: rule.trigger, templateKey: tpl.templateKey },
      ...meta,
    });
  }
  return { created, skipped };
}

// ---- Runs / tasks (read) ----

export async function listRuns(workspaceId, query = {}) {
  const { page, limit, skip } = parsePagination(query);
  const filter = { workspaceId };
  if (query.ruleId) filter.ruleId = query.ruleId;
  if (query.orderId) filter.orderId = query.orderId;
  if (query.status) filter.status = query.status;
  const [items, total] = await Promise.all([
    AutomationRun.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    AutomationRun.countDocuments(filter),
  ]);
  return { items, meta: buildMeta({ page, limit, total }) };
}

export async function getRun(workspaceId, runId) {
  const run = await AutomationRun.findOne({ _id: runId, workspaceId }).lean();
  if (!run) throw ApiError.notFound('Automation run not found', 'NOT_FOUND');
  return run;
}

export async function listTasks(workspaceId, query = {}) {
  const { page, limit, skip } = parsePagination(query);
  const filter = { workspaceId };
  if (query.status) filter.status = query.status;
  if (query.orderId) filter.orderId = query.orderId;
  if (query.ruleId) filter.ruleId = query.ruleId;
  const [items, total] = await Promise.all([
    AutomationTask.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    AutomationTask.countDocuments(filter),
  ]);
  return { items, meta: buildMeta({ page, limit, total }) };
}

export async function getTask(workspaceId, taskId) {
  const task = await AutomationTask.findOne({ _id: taskId, workspaceId }).lean();
  if (!task) throw ApiError.notFound('Task not found', 'NOT_FOUND');
  return task;
}

export async function createTask(workspaceId, actor, data) {
  const task = await AutomationTask.create({
    workspaceId,
    orderId: data.orderId || null,
    ruleId: data.ruleId || null,
    title: data.title,
    note: data.note || '',
    dueAt: data.dueAt
      ? new Date(data.dueAt)
      : data.dueHours
        ? new Date(Date.now() + data.dueHours * 3600 * 1000)
        : null,
    createdBy: actor?.id ? new mongoose.Types.ObjectId(actor.id) : null,
  });
  return task;
}

export async function updateTask(workspaceId, actor, taskId, patch, meta = {}) {
  const task = await AutomationTask.findOne({ _id: taskId, workspaceId });
  if (!task) throw ApiError.notFound('Task not found', 'NOT_FOUND');
  if (patch.status !== undefined) {
    if (!['open', 'done'].includes(patch.status)) {
      throw ApiError.unprocessable(`Invalid task status: ${patch.status}`, 'UNPROCESSABLE', [
        { field: 'status', message: 'Status must be open or done' },
      ]);
    }
    task.status = patch.status;
    task.completedAt = patch.status === 'done' ? new Date() : null;
  }
  if (patch.title !== undefined) task.title = patch.title;
  if (patch.note !== undefined) task.note = patch.note;
  if (patch.dueAt !== undefined) task.dueAt = patch.dueAt ? new Date(patch.dueAt) : null;
  await task.save();
  await writeAudit({
    workspaceId,
    actor,
    action: 'automation.task_updated',
    entityType: 'AutomationTask',
    entityId: String(task._id),
    after: { status: task.status, title: task.title },
    ...meta,
  });
  return task;
}

// ---- Engine: trigger + execute ----

/**
 * Fire automation for one order event. Never throws to the caller: every
 * per-rule failure is logged and the order write proceeds.
 * opts: { eventId, depth, actor }
 */
export async function triggerAutomation(workspaceId, trigger, order, opts = {}) {
  const depth = opts.depth ?? 0;
  if (depth > MAX_DEPTH) {
    logger.warn('Automation loop guard: max depth exceeded', {
      workspaceId,
      trigger,
      orderId: String(order._id),
      depth,
    });
    return { skipped: 'max_depth_exceeded', depth };
  }
  if (!AUTOMATION_TRIGGERS.includes(trigger)) {
    logger.warn('Automation: unknown trigger ignored', { workspaceId, trigger });
    return { skipped: 'unknown_trigger' };
  }
  const eventId = opts.eventId || `evt:${trigger}:${order._id}`;
  const candidates = [trigger];
  if (
    (trigger === 'order_created' || trigger === 'order_status_changed') &&
    (order.totalMinor ?? 0) >= HIGH_VALUE_THRESHOLD_MINOR
  ) {
    candidates.push('order_high_value');
  }
  let rules;
  try {
    rules = await AutomationRule.find({ workspaceId, enabled: true, trigger: { $in: candidates } }).lean();
  } catch (err) {
    logger.error('Automation: failed to load rules', { workspaceId, trigger, message: err.message });
    return { skipped: 'load_failed', error: err.message };
  }
  if (!rules.length) return { matched: 0, runs: [] };
  const customer = order.customerId
    ? await Customer.findOne({ _id: order.customerId, workspaceId }).lean()
    : null;
  const ctx = buildTriggerContext(order, customer);
  const runs = [];
  for (const rule of rules) {
    try {
      if (!evaluateConditions(rule.conditions, ctx)) continue;
      const idempotencyKey = `${rule._id}:${order._id}:${eventId}`;
      const existing = await AutomationRun.findOne({ workspaceId, idempotencyKey }).lean();
      if (existing) {
        runs.push({ ruleId: String(rule._id), runId: String(existing._id), deduped: true });
        continue;
      }
      const run = await AutomationRun.create({
        workspaceId,
        ruleId: rule._id,
        triggerEvent: rule.trigger,
        orderId: order._id,
        eventId,
        status: 'queued',
        attempts: 0,
        maxAttempts: MAX_RUN_ATTEMPTS,
        depth,
        idempotencyKey,
      });
      runs.push({ ruleId: String(rule._id), runId: String(run._id) });
      await enqueue(
        'automation.run',
        { workspaceId, runId: String(run._id), depth },
        { workspaceId, attempts: MAX_RUN_ATTEMPTS, idempotencyKey: `auto:${idempotencyKey}` },
      );
    } catch (err) {
      // A duplicate-key race on the idempotency index means another
      // trigger already created this run — that is the guard working.
      if (err?.code === 11000) continue;
      logger.error('Automation: failed to queue run', {
        workspaceId,
        ruleId: String(rule._id),
        message: err.message,
      });
    }
  }
  return { matched: runs.length, runs };
}

async function executeAction(workspaceId, run, order, ctx, action) {
  const actor = SYSTEM_ACTOR;
  switch (action.type) {
    case 'send_whatsapp_template': {
      // Consent-gated and logged by whatsappService; a missing
      // integration / template / consent skips the action (recorded in
      // the run result) instead of failing the whole run — the merchant
      // can see the skip in run history and fix the setup.
      try {
        const params = (action.params ?? []).map((p) => interpolate(p, ctx));
        const { message, jobId } = await sendTemplateMessage(workspaceId, actor, {
          customerId: String(order.customerId),
          template: action.templateName,
          language: action.templateLanguage || 'en',
          params,
          orderId: String(order._id),
        });
        return {
          type: action.type,
          status: 'sent',
          messageId: message.id,
          jobId,
          template: action.templateName,
        };
      } catch (err) {
        return {
          type: action.type,
          status: 'skipped',
          reason: err.message,
          code: err.code || 'SEND_SKIPPED',
        };
      }
    }
    case 'create_task': {
      if (!action.title) throw new Error('Automation action create_task requires a title');
      const task = await AutomationTask.create({
        workspaceId,
        orderId: order._id,
        ruleId: run.ruleId,
        runId: run._id,
        title: interpolate(action.title, ctx),
        note: interpolate(action.note || '', ctx),
        dueAt: new Date(Date.now() + (action.dueHours ?? 24) * 3600 * 1000),
        createdBy: null,
      });
      return { type: action.type, status: 'created', taskId: String(task._id) };
    }
    case 'send_internal_note':
    case 'add_order_note': {
      const note = interpolate(action.note || action.title || '', ctx);
      if (!note) throw new Error(`Automation action ${action.type} requires note text`);
      const event = await OrderEvent.create({
        workspaceId,
        orderId: order._id,
        type: 'note_added',
        actorId: null,
        actorName: 'Automation',
        source: 'automation',
        note,
        metadata: { ruleId: String(run.ruleId), runId: String(run._id) },
      });
      return { type: action.type, status: 'created', eventId: String(event._id) };
    }
    case 'set_order_tag': {
      const tag = interpolate(action.tag || '', ctx).trim();
      if (!tag) throw new Error('Automation action set_order_tag requires a tag');
      await Order.updateOne({ _id: order._id, workspaceId }, { $addToSet: { tags: tag } });
      return { type: action.type, status: 'applied', tag };
    }
    default:
      // Unknown action types can only arrive via a direct DB write (the
      // API validates the enum). Fail the run loudly — never silently
      // pretend an unknown action ran.
      throw new Error(`Unknown automation action type: ${action.type}`);
  }
}

/** Job handler body for `automation.run` — see jobs/handlers/automationRun.js. */
export async function executeRun(runId, { attempt, maxAttempts }) {
  const run = await AutomationRun.findById(runId).exec();
  if (!run) throw new Error(`Automation run not found: ${runId}`);
  if (run.status === 'succeeded') return { skipped: true, reason: 'already succeeded' };
  run.status = 'running';
  run.attempts = attempt;
  await run.save();
  try {
    const rule = await AutomationRule.findOne({ _id: run.ruleId, workspaceId: run.workspaceId }).lean();
    if (!rule) throw new Error(`Automation rule not found: ${run.ruleId}`);
    const order = await Order.findOne({ _id: run.orderId, workspaceId: run.workspaceId }).lean();
    if (!order) throw new Error(`Order not found: ${run.orderId}`);
    const customer = order.customerId
      ? await Customer.findOne({ _id: order.customerId, workspaceId: run.workspaceId }).lean()
      : null;
    const ctx = buildTriggerContext(order, customer);
    const results = [];
    for (const action of rule.actions ?? []) {
      results.push(await executeAction(run.workspaceId, run, order, ctx, action));
    }
    run.status = 'succeeded';
    run.error = null;
    run.result = { actions: results };
    await run.save();
    return { runId: String(run._id), actions: results };
  } catch (err) {
    const isFinal = attempt >= (maxAttempts ?? MAX_RUN_ATTEMPTS);
    run.status = isFinal ? 'dead' : 'failed';
    run.error = String(err?.message || 'Automation run failed').slice(0, 2000);
    await run.save();
    throw err;
  }
}

export default {
  MAX_DEPTH,
  MAX_RUN_ATTEMPTS,
  HIGH_VALUE_THRESHOLD_MINOR,
  STARTER_TEMPLATES,
  interpolate,
  buildTriggerContext,
  evaluateCondition,
  evaluateConditions,
  listRules,
  getRule,
  createRule,
  updateRule,
  deleteRule,
  setRuleEnabled,
  seedStarterTemplates,
  listRuns,
  getRun,
  listTasks,
  getTask,
  createTask,
  updateTask,
  triggerAutomation,
  executeRun,
};
