// Pilot feedback routes — Phase 6 §6.7. Base /api/v1/pilot-feedback.
// Submit: any workspace member (membership verified by workspaceScope).
// Read / triage: Owner/Admin only. Rows are real submissions only.
import { Router } from 'express';
import mongoose from 'mongoose';
import { sendSuccess } from '../../../../../packages/shared/src/response.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { ApiError } from '../../../../../packages/shared/src/errors.js';
import { requireAuth } from '../../middleware/auth.js';
import { workspaceScope } from '../../middleware/workspaceScope.js';
import { requireRole } from '../../middleware/permissions.js';
import { validate } from '../../middleware/validate.js';
import { publicPilotFeedback } from '../../utils/serializers.js';
import PilotFeedback from '../../models/PilotFeedback.js';
import { parsePagination, buildMeta } from '../../../../../packages/shared/src/pagination.js';
import {
  submitFeedbackSchema,
  updateFeedbackSchema,
  feedbackQuerySchema,
} from '../../validation/pilotFeedback.js';

const router = Router();
router.use(requireAuth, workspaceScope);

function assertFeedbackId(req) {
  if (!mongoose.isValidObjectId(req.params.id)) {
    throw ApiError.notFound('Feedback not found', 'NOT_FOUND');
  }
}

router.post(
  '/',
  validate(submitFeedbackSchema),
  asyncHandler(async (req, res) => {
    const row = await PilotFeedback.create({
      workspaceId: req.workspaceId,
      submittedBy: req.user.id,
      submittedByName: req.user.name || null,
      category: req.body.category ?? 'other',
      rating: req.body.rating ?? null,
      message: req.body.message,
      page: req.body.page ?? null,
      status: 'new',
    });
    return sendSuccess(res, { feedback: publicPilotFeedback(row) }, 201);
  }),
);

router.get(
  '/',
  requireRole('owner', 'admin'),
  validate(feedbackQuerySchema, 'query'),
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query);
    const filter = { workspaceId: req.workspaceId };
    if (req.query.status) filter.status = req.query.status;
    if (req.query.category) filter.category = req.query.category;
    const [rows, total] = await Promise.all([
      PilotFeedback.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      PilotFeedback.countDocuments(filter),
    ]);
    return sendSuccess(
      res,
      { feedback: rows.map(publicPilotFeedback) },
      200,
      buildMeta({ page, limit, total }),
    );
  }),
);

router.get(
  '/:id',
  requireRole('owner', 'admin'),
  asyncHandler(async (req, res) => {
    assertFeedbackId(req);
    const row = await PilotFeedback.findOne({ _id: req.params.id, workspaceId: req.workspaceId }).lean();
    if (!row) throw ApiError.notFound('Feedback not found', 'NOT_FOUND');
    return sendSuccess(res, { feedback: publicPilotFeedback(row) });
  }),
);

router.patch(
  '/:id',
  requireRole('owner', 'admin'),
  validate(updateFeedbackSchema),
  asyncHandler(async (req, res) => {
    assertFeedbackId(req);
    const row = await PilotFeedback.findOneAndUpdate(
      { _id: req.params.id, workspaceId: req.workspaceId },
      { $set: { status: req.body.status, reviewedBy: req.user.id, reviewedAt: new Date() } },
      { new: true },
    );
    if (!row) throw ApiError.notFound('Feedback not found', 'NOT_FOUND');
    return sendSuccess(res, { feedback: publicPilotFeedback(row) });
  }),
);

export default router;
