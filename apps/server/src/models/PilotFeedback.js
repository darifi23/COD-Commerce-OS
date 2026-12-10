// PilotFeedback — Phase 6 §6.7. Feedback from pilot merchants, stored
// per workspace so the pilot loop is real data, not a spreadsheet.
// Submitted by any workspace member; read/triaged by Owner/Admin only.
// Nothing here is invented: rows exist only when a pilot merchant (or a
// team member on their behalf) actually submits the in-app form.
import mongoose from 'mongoose';

const { Schema } = mongoose;

export const PILOT_FEEDBACK_CATEGORIES = Object.freeze(['bug', 'feature', 'usability', 'pricing', 'other']);
export const PILOT_FEEDBACK_STATUSES = Object.freeze(['new', 'reviewed', 'resolved']);

const pilotFeedbackSchema = new Schema(
  {
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
    submittedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    submittedByName: { type: String, default: null, maxlength: 120 },
    category: { type: String, enum: PILOT_FEEDBACK_CATEGORIES, required: true, default: 'other' },
    rating: {
      type: Number,
      min: 1,
      max: 5,
      // Null means "no rating given" — the integer validator must skip it
      // (Number.isInteger(null) is false, so a bare validate rejects null).
      validate: { validator: (v) => v === null || Number.isInteger(v), message: 'rating must be an integer' },
      default: null,
    },
    message: { type: String, required: true, trim: true, maxlength: 5000 },
    page: { type: String, default: null, maxlength: 200 },
    status: { type: String, enum: PILOT_FEEDBACK_STATUSES, required: true, default: 'new' },
    reviewedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    reviewedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

pilotFeedbackSchema.index({ workspaceId: 1, createdAt: -1 }, { name: 'pilot_feedback_workspace_created' });
pilotFeedbackSchema.index(
  { workspaceId: 1, status: 1, createdAt: -1 },
  { name: 'pilot_feedback_workspace_status' },
);

export default mongoose.model('PilotFeedback', pilotFeedbackSchema);
