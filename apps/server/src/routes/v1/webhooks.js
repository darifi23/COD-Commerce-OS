// Webhook routes — API docs §12.3. Base /api/v1/webhooks.
// PUBLIC (no auth cookie / Bearer): authentication is the provider's
// signature, verified before any processing (see services/webhookService).
// Mounted BEFORE the general /api/v1 rate limiter in app.js with its own
// higher-burst limiter; the raw body is preserved by the express.json
// `verify` callback (req.rawBody) — JSON parsing happens after the
// signature check, never before.
import { Router } from 'express';
import { sendSuccess, sendError } from '../../../../../packages/shared/src/response.js';
import { ApiError } from '../../../../../packages/shared/src/errors.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import {
  verifyWhatsAppChallenge,
  processWhatsAppWebhook,
  processCarrierWebhook,
} from '../../services/webhookService.js';

const router = Router();

// Meta verification handshake: GET with hub.mode=subscribe,
// hub.verify_token, hub.challenge — the challenge is echoed back as
// the BARE body (not JSON), or anything other than 200 on mismatch.
router.get(
  '/whatsapp',
  asyncHandler(async (req, res) => {
    const challenge = verifyWhatsAppChallenge(req.query);
    if (challenge === null) {
      return sendError(res, 403, 'Webhook verification failed', 'FORBIDDEN');
    }
    return res.status(200).send(challenge);
  }),
);

router.post(
  '/whatsapp',
  asyncHandler(async (req, res) => {
    const result = await processWhatsAppWebhook(req.rawBody, req.headers['x-hub-signature-256']);
    return sendSuccess(res, result);
  }),
);

router.post(
  '/carriers/:provider',
  asyncHandler(async (req, res) => {
    // Sendit authenticates by the token in the webhook URL (?token=…);
    // the raw body is preserved for HMAC verification where a secret is
    // configured. A form-encoded payload falls back to req.body.
    const result = await processCarrierWebhook(
      req.params.provider,
      req.rawBody,
      req.headers['x-carrier-signature'] || req.headers['x-hub-signature-256'],
      { token: req.query.token ?? null, body: req.body },
    );
    return sendSuccess(res, result);
  }),
);

// Reserved: the Meta Conversions API is prepared only (Phase 4 §4.7) —
// an honest 501, never a fake accept.
router.post(
  '/meta-capi',
  asyncHandler(async () => {
    throw ApiError.notImplemented('Meta Conversions API is not implemented yet');
  }),
);

export default router;
