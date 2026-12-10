// Pilot feedback validation — Phase 6 §6.7.
import { z } from 'zod';
import { PILOT_FEEDBACK_CATEGORIES, PILOT_FEEDBACK_STATUSES } from '../models/PilotFeedback.js';

export const submitFeedbackSchema = z.object({
  category: z.enum(PILOT_FEEDBACK_CATEGORIES).optional().default('other'),
  rating: z.number().int().min(1).max(5).optional().nullable(),
  message: z.string().trim().min(1, 'Message is required').max(5000),
  page: z.string().trim().max(200).optional().nullable(),
});

export const updateFeedbackSchema = z.object({
  status: z.enum(PILOT_FEEDBACK_STATUSES),
});

export const feedbackQuerySchema = z.object({
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(100).optional().default(20),
  status: z.enum(PILOT_FEEDBACK_STATUSES).optional(),
  category: z.enum(PILOT_FEEDBACK_CATEGORIES).optional(),
});
