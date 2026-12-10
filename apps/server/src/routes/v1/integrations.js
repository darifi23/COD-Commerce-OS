// Integrations routes — API docs §12.2 (Phase 4 shape).
// Base /api/v1/integrations. Credentials are accepted on create/update
// and encrypted server-side; they are NEVER returned (see
// services/integrationsService.publicIntegration).
// WhatsApp sub-routes live here too (templates, send, messages).
import { Router } from 'express';
import { sendSuccess } from '../../../../../packages/shared/src/response.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { requireAuth } from '../../middleware/auth.js';
import { workspaceScope } from '../../middleware/workspaceScope.js';
import { requirePermission, PERMISSIONS } from '../../middleware/permissions.js';
import { validate } from '../../middleware/validate.js';
import {
  createIntegrationSchema,
  updateIntegrationSchema,
  connectIntegrationSchema,
  syncIntegrationSchema,
  createWhatsAppTemplateSchema,
  sendWhatsAppSchema,
  listQuerySchema,
} from '../../validation/integrations.js';
import {
  createIntegration,
  listIntegrations,
  getIntegration,
  updateIntegration,
  healthCheckIntegration,
  disconnectIntegration,
  connectIntegrationByProvider,
  disconnectIntegrationByProvider,
  healthIntegrationByProvider,
  syncIntegrationByProvider,
  listIntegrationLogs,
} from '../../services/integrationsService.js';
import {
  listTemplates,
  createTemplate,
  sendTemplateMessage,
  listMessages,
} from '../../services/whatsappService.js';

const router = Router();
router.use(requireAuth, workspaceScope);

// --- WhatsApp (before /:id so 'whatsapp' is never treated as an id) ---
router.get(
  '/whatsapp/templates',
  requirePermission(PERMISSIONS.INTEGRATION_READ),
  asyncHandler(async (req, res) => sendSuccess(res, { templates: await listTemplates(req.workspaceId) })),
);

router.post(
  '/whatsapp/templates',
  requirePermission(PERMISSIONS.INTEGRATION_MANAGE),
  validate(createWhatsAppTemplateSchema),
  asyncHandler(async (req, res) =>
    sendSuccess(res, { template: await createTemplate(req.workspaceId, req.user, req.body) }, 201),
  ),
);

router.post(
  '/whatsapp/send',
  requirePermission(PERMISSIONS.WHATSAPP_SEND),
  validate(sendWhatsAppSchema),
  asyncHandler(async (req, res) => {
    const { message, jobId } = await sendTemplateMessage(req.workspaceId, req.user, req.body);
    return sendSuccess(res, { message, jobId }, 202);
  }),
);

router.get(
  '/whatsapp/messages',
  requirePermission(PERMISSIONS.INTEGRATION_READ),
  validate(listQuerySchema, 'query'),
  asyncHandler(async (req, res) => sendSuccess(res, await listMessages(req.workspaceId, req.query))),
);

// --- Provider-keyed routes (§12.2, the documented contract) ---
// Registered BEFORE the id-keyed /:id routes: POST /:provider/disconnect
// has the same shape as POST /:id/disconnect, so a 24-hex provider key
// (an integration id) falls through to the id route via next().
router.post(
  '/:provider/connect',
  requirePermission(PERMISSIONS.INTEGRATION_MANAGE),
  validate(connectIntegrationSchema),
  asyncHandler(async (req, res) =>
    sendSuccess(
      res,
      await connectIntegrationByProvider(
        req.workspaceId,
        req.user,
        req.params.provider,
        req.body.config ?? {},
      ),
    ),
  ),
);

router.post(
  '/:provider/disconnect',
  requirePermission(PERMISSIONS.INTEGRATION_MANAGE),
  asyncHandler(async (req, res, next) => {
    if (/^[0-9a-fA-F]{24}$/.test(req.params.provider)) return next();
    const integration = await disconnectIntegrationByProvider(req.workspaceId, req.user, req.params.provider);
    return sendSuccess(res, { integration });
  }),
);

router.get(
  '/:provider/health',
  requirePermission(PERMISSIONS.INTEGRATION_READ),
  asyncHandler(async (req, res) =>
    sendSuccess(res, await healthIntegrationByProvider(req.workspaceId, req.params.provider)),
  ),
);

router.post(
  '/:provider/sync',
  requirePermission(PERMISSIONS.INTEGRATION_MANAGE),
  validate(syncIntegrationSchema),
  asyncHandler(async (req, res) =>
    sendSuccess(
      res,
      await syncIntegrationByProvider(req.workspaceId, req.user, req.params.provider, req.body.kind ?? null),
      202,
    ),
  ),
);

router.get(
  '/:provider/logs',
  requirePermission(PERMISSIONS.INTEGRATION_READ),
  validate(listQuerySchema, 'query'),
  asyncHandler(async (req, res) =>
    sendSuccess(res, await listIntegrationLogs(req.workspaceId, req.params.provider, req.query)),
  ),
);

// --- Integrations CRUD + health check ---
router.get(
  '/',
  requirePermission(PERMISSIONS.INTEGRATION_READ),
  asyncHandler(async (req, res) =>
    sendSuccess(res, { integrations: await listIntegrations(req.workspaceId) }),
  ),
);

router.post(
  '/',
  requirePermission(PERMISSIONS.INTEGRATION_MANAGE),
  validate(createIntegrationSchema),
  asyncHandler(async (req, res) =>
    sendSuccess(res, { integration: await createIntegration(req.workspaceId, req.user, req.body) }, 201),
  ),
);

router.get(
  '/:id',
  requirePermission(PERMISSIONS.INTEGRATION_READ),
  asyncHandler(async (req, res) =>
    sendSuccess(res, { integration: await getIntegration(req.workspaceId, req.params.id) }),
  ),
);

router.patch(
  '/:id',
  requirePermission(PERMISSIONS.INTEGRATION_MANAGE),
  validate(updateIntegrationSchema),
  asyncHandler(async (req, res) =>
    sendSuccess(res, {
      integration: await updateIntegration(req.workspaceId, req.user, req.params.id, req.body),
    }),
  ),
);

router.post(
  '/:id/health-check',
  requirePermission(PERMISSIONS.INTEGRATION_MANAGE),
  asyncHandler(async (req, res) =>
    sendSuccess(res, await healthCheckIntegration(req.workspaceId, req.user, req.params.id)),
  ),
);

router.post(
  '/:id/disconnect',
  requirePermission(PERMISSIONS.INTEGRATION_MANAGE),
  asyncHandler(async (req, res) =>
    sendSuccess(res, {
      integration: await disconnectIntegration(req.workspaceId, req.user, req.params.id),
    }),
  ),
);

export default router;
