// Automation validation — Phase 5 §5.1/§5.2. Conditions are validated by
// Zod (field/operator/value list, AND semantics). Actions are validated
// against the deterministic allow-list; anything that would change order
// status or money is not a valid action type.
import { z } from 'zod';

export const AUTOMATION_TRIGGERS = [
  'order_created',
  'order_status_changed',
  'order_delivered',
  'order_no_answer',
  'order_returned',
  'order_high_value',
];

export const CONDITION_FIELDS = [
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
];

export const CONDITION_OPERATORS = ['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'contains', 'in', 'not_in'];

export const AUTOMATION_ACTION_TYPES = [
  'send_whatsapp_template',
  'create_task',
  'send_internal_note',
  'add_order_note',
  'set_order_tag',
];

const conditionSchema = z.object({
  field: z.enum(CONDITION_FIELDS),
  operator: z.enum(CONDITION_OPERATORS),
  value: z.union([z.string(), z.number(), z.boolean(), z.array(z.union([z.string(), z.number()]))]),
});

const actionSchema = z.object({
  type: z.enum(AUTOMATION_ACTION_TYPES),
  templateName: z.string().trim().min(1).max(120).optional(),
  templateLanguage: z.string().trim().min(1).max(20).optional(),
  params: z.array(z.string().max(500)).max(10).optional(),
  title: z.string().trim().min(1).max(300).optional(),
  note: z.string().max(2000).optional(),
  dueHours: z.number().min(0).max(720).optional(),
  tag: z.string().trim().min(1).max(60).optional(),
});

export const createRuleSchema = z.object({
  name: z.string().trim().min(1, 'name is required').max(200),
  trigger: z.enum(AUTOMATION_TRIGGERS),
  conditions: z.array(conditionSchema).max(20).optional(),
  actions: z.array(actionSchema).min(1, 'At least one action is required').max(10),
  enabled: z.boolean().optional(),
});

export const updateRuleSchema = z
  .object({
    name: z.string().trim().min(1).max(200).optional(),
    trigger: z.enum(AUTOMATION_TRIGGERS).optional(),
    conditions: z.array(conditionSchema).max(20).optional(),
    actions: z.array(actionSchema).min(1).max(10).optional(),
    enabled: z.boolean().optional(),
  })
  .refine((d) => Object.keys(d).length > 0, { message: 'At least one field is required', path: [] });

export const rulesQuerySchema = z.object({
  page: z.string().optional(),
  limit: z.string().optional(),
  trigger: z.enum(AUTOMATION_TRIGGERS).optional(),
  enabled: z.enum(['true', 'false']).optional(),
});

export const runsQuerySchema = z.object({
  page: z.string().optional(),
  limit: z.string().optional(),
  ruleId: z.string().optional(),
  orderId: z.string().optional(),
  status: z.enum(['queued', 'running', 'succeeded', 'failed', 'dead']).optional(),
});

export const tasksQuerySchema = z.object({
  page: z.string().optional(),
  limit: z.string().optional(),
  status: z.enum(['open', 'done']).optional(),
  orderId: z.string().optional(),
  ruleId: z.string().optional(),
});

export const createTaskSchema = z.object({
  orderId: z.string().optional(),
  ruleId: z.string().optional(),
  title: z.string().trim().min(1, 'title is required').max(300),
  note: z.string().max(2000).optional(),
  dueAt: z.string().optional(),
  dueHours: z.number().min(0).max(720).optional(),
});

export const updateTaskSchema = z
  .object({
    status: z.enum(['open', 'done']).optional(),
    title: z.string().trim().min(1).max(300).optional(),
    note: z.string().max(2000).optional(),
    dueAt: z.string().nullable().optional(),
  })
  .refine((d) => Object.keys(d).length > 0, { message: 'At least one field is required', path: [] });
