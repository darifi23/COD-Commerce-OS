// AI routes — Phase 5 §5.4/§5.5. Base /api/v1/ai.
// All features are read-only suggestions behind the AI Gateway: they
// NEVER execute financial or operational actions. Every response is
// labelled with its provider + mode (deterministic / mock) and records
// an AIUsage row. Roles: features + usage read (ai:read); settings
// manage (ai:manage, Owner/Admin/Manager).
import { Router } from 'express';
import { sendSuccess } from '../../../../../packages/shared/src/response.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { requireAuth } from '../../middleware/auth.js';
import { workspaceScope } from '../../middleware/workspaceScope.js';
import { requirePermission, PERMISSIONS } from '../../middleware/permissions.js';
import { validate } from '../../middleware/validate.js';
import { auditMeta } from '../../utils/audit.js';
import { publicAIUsage } from '../../utils/serializers.js';
import { getAISettings, updateAISettings, listUsage } from '../../services/ai/gateway.js';
import * as aiService from '../../services/aiService.js';
import {
  aiSettingsSchema,
  suggestMessageSchema,
  orderRiskSchema,
  aiRangeSchema,
  aiUsageQuerySchema,
} from '../../validation/ai.js';

const router = Router();
router.use(requireAuth, workspaceScope);

const readAI = requirePermission(PERMISSIONS.AI_READ);
const manageAI = requirePermission(PERMISSIONS.AI_MANAGE);

router.get(
  '/settings',
  readAI,
  asyncHandler(async (req, res) => {
    const settings = await getAISettings(req.workspaceId);
    return sendSuccess(res, { settings });
  }),
);

router.patch(
  '/settings',
  manageAI,
  validate(aiSettingsSchema),
  asyncHandler(async (req, res) => {
    const settings = await updateAISettings(req.workspaceId, req.user, req.body, auditMeta(req));
    return sendSuccess(res, { settings });
  }),
);

router.get(
  '/usage',
  readAI,
  validate(aiUsageQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const { items, meta, month } = await listUsage(req.workspaceId, req.query);
    return sendSuccess(res, { usage: items.map(publicAIUsage), month }, 200, meta);
  }),
);

router.post(
  '/suggest-message',
  readAI,
  validate(suggestMessageSchema),
  asyncHandler(async (req, res) => {
    const data = await aiService.suggestMessage(req.workspaceId, req.user, req.body);
    return sendSuccess(res, data);
  }),
);

router.post(
  '/order-risk',
  readAI,
  validate(orderRiskSchema),
  asyncHandler(async (req, res) => {
    const data = await aiService.orderRisk(req.workspaceId, req.user, req.body);
    return sendSuccess(res, data);
  }),
);

router.post(
  '/summary',
  readAI,
  validate(aiRangeSchema),
  asyncHandler(async (req, res) => {
    const data = await aiService.operationalSummary(req.workspaceId, req.user, { range: req.body });
    return sendSuccess(res, data);
  }),
);

router.post(
  '/explain-performance',
  readAI,
  validate(aiRangeSchema),
  asyncHandler(async (req, res) => {
    const data = await aiService.explainPerformance(req.workspaceId, req.user, { range: req.body });
    return sendSuccess(res, data);
  }),
);

export default router;
