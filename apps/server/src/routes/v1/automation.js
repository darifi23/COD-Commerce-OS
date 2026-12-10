// Automation routes — Phase 5 §5.1/§5.2. Base /api/v1/automation.
// Roles: rules manage (Owner/Admin/Manager, automation:manage); rules
// read + runs read (automation:read — Manager/Operator/Viewer too);
// tasks manage (tasks:manage), tasks read (tasks:read).
import { Router } from 'express';
import { sendSuccess } from '../../../../../packages/shared/src/response.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { requireAuth } from '../../middleware/auth.js';
import { workspaceScope } from '../../middleware/workspaceScope.js';
import { requirePermission, PERMISSIONS } from '../../middleware/permissions.js';
import { validate } from '../../middleware/validate.js';
import { auditMeta } from '../../utils/audit.js';
import { publicAutomationRule, publicAutomationRun, publicAutomationTask } from '../../utils/serializers.js';
import * as automationService from '../../services/automationService.js';
import {
  createRuleSchema,
  updateRuleSchema,
  rulesQuerySchema,
  runsQuerySchema,
  tasksQuerySchema,
  createTaskSchema,
  updateTaskSchema,
} from '../../validation/automation.js';

const router = Router();
router.use(requireAuth, workspaceScope);

const manageAutomation = requirePermission(PERMISSIONS.AUTOMATION_MANAGE);
const readAutomation = requirePermission(PERMISSIONS.AUTOMATION_READ);
const manageTasks = requirePermission(PERMISSIONS.TASKS_MANAGE);
const readTasks = requirePermission(PERMISSIONS.TASKS_READ);

// ---- Rules ----

router.get(
  '/rules',
  readAutomation,
  validate(rulesQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const { items, meta } = await automationService.listRules(req.workspaceId, req.query);
    return sendSuccess(res, { rules: items.map(publicAutomationRule) }, 200, meta);
  }),
);

router.post(
  '/rules/templates/seed',
  manageAutomation,
  asyncHandler(async (req, res) => {
    const { created, skipped } = await automationService.seedStarterTemplates(
      req.workspaceId,
      req.user,
      auditMeta(req),
    );
    return sendSuccess(
      res,
      {
        created: created.map(publicAutomationRule),
        skipped,
        seeded: created.length,
      },
      201,
    );
  }),
);

router.post(
  '/rules',
  manageAutomation,
  validate(createRuleSchema),
  asyncHandler(async (req, res) => {
    const rule = await automationService.createRule(req.workspaceId, req.user, req.body, auditMeta(req));
    return sendSuccess(res, { rule: publicAutomationRule(rule) }, 201);
  }),
);

router.get(
  '/rules/:id',
  readAutomation,
  asyncHandler(async (req, res) => {
    const rule = await automationService.getRule(req.workspaceId, req.params.id);
    return sendSuccess(res, { rule: publicAutomationRule(rule) });
  }),
);

router.patch(
  '/rules/:id',
  manageAutomation,
  validate(updateRuleSchema),
  asyncHandler(async (req, res) => {
    const rule = await automationService.updateRule(
      req.workspaceId,
      req.user,
      req.params.id,
      req.body,
      auditMeta(req),
    );
    return sendSuccess(res, { rule: publicAutomationRule(rule) });
  }),
);

router.delete(
  '/rules/:id',
  manageAutomation,
  asyncHandler(async (req, res) => {
    await automationService.deleteRule(req.workspaceId, req.user, req.params.id, auditMeta(req));
    return sendSuccess(res, { deleted: true });
  }),
);

router.post(
  '/rules/:id/enable',
  manageAutomation,
  asyncHandler(async (req, res) => {
    const rule = await automationService.setRuleEnabled(
      req.workspaceId,
      req.user,
      req.params.id,
      true,
      auditMeta(req),
    );
    return sendSuccess(res, { rule: publicAutomationRule(rule) });
  }),
);

router.post(
  '/rules/:id/disable',
  manageAutomation,
  asyncHandler(async (req, res) => {
    const rule = await automationService.setRuleEnabled(
      req.workspaceId,
      req.user,
      req.params.id,
      false,
      auditMeta(req),
    );
    return sendSuccess(res, { rule: publicAutomationRule(rule) });
  }),
);

// ---- Runs (execution history; failed/dead runs stay visible) ----

router.get(
  '/runs',
  readAutomation,
  validate(runsQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const { items, meta } = await automationService.listRuns(req.workspaceId, req.query);
    return sendSuccess(res, { runs: items.map(publicAutomationRun) }, 200, meta);
  }),
);

router.get(
  '/runs/:id',
  readAutomation,
  asyncHandler(async (req, res) => {
    const run = await automationService.getRun(req.workspaceId, req.params.id);
    return sendSuccess(res, { run: publicAutomationRun(run) });
  }),
);

// ---- Tasks ----

router.get(
  '/tasks',
  readTasks,
  validate(tasksQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const { items, meta } = await automationService.listTasks(req.workspaceId, req.query);
    return sendSuccess(res, { tasks: items.map(publicAutomationTask) }, 200, meta);
  }),
);

router.post(
  '/tasks',
  manageTasks,
  validate(createTaskSchema),
  asyncHandler(async (req, res) => {
    const task = await automationService.createTask(req.workspaceId, req.user, req.body);
    return sendSuccess(res, { task: publicAutomationTask(task) }, 201);
  }),
);

router.get(
  '/tasks/:id',
  readTasks,
  asyncHandler(async (req, res) => {
    const task = await automationService.getTask(req.workspaceId, req.params.id);
    return sendSuccess(res, { task: publicAutomationTask(task) });
  }),
);

router.patch(
  '/tasks/:id',
  manageTasks,
  validate(updateTaskSchema),
  asyncHandler(async (req, res) => {
    const task = await automationService.updateTask(
      req.workspaceId,
      req.user,
      req.params.id,
      req.body,
      auditMeta(req),
    );
    return sendSuccess(res, { task: publicAutomationTask(task) });
  }),
);

export default router;
