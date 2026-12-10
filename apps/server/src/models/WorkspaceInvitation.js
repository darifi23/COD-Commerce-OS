// WorkspaceInvitations — supporting record for the member-invite flow
// (docs/API_DOCUMENTATION.md §4: invitation is single-workspace, expires in
// 7 days, single-use). It is NOT a Phase 1 entity in DATABASE_SCHEMA.md —
// the schema's WorkspaceMember (§3) only covers members, so the invite token
// itself needs a home. Only the SHA-256 hash of the token is stored, never
// the raw token. The raw token is returned once, to the inviter, at creation
// (and, in test env only, via the accept-test helper path — never logged).
import mongoose from 'mongoose';

const { Schema } = mongoose;

const workspaceInvitationSchema = new Schema(
  {
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
    email: { type: String, required: true, lowercase: true, trim: true },
    role: {
      type: String,
      enum: ['admin', 'manager', 'operator', 'viewer'],
      required: true,
    },
    tokenHash: { type: String, required: true, select: false },
    expiresAt: { type: Date, required: true },
    invitedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    status: {
      type: String,
      enum: ['pending', 'accepted', 'expired', 'revoked'],
      default: 'pending',
    },
    acceptedAt: { type: Date, default: null },
    acceptedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true },
);

// At most one pending invitation per email per workspace.
workspaceInvitationSchema.index(
  { workspaceId: 1, email: 1 },
  {
    unique: true,
    partialFilterExpression: { status: 'pending' },
    name: 'invitations_workspace_email_pending_unique',
  },
);
workspaceInvitationSchema.index({ workspaceId: 1, createdAt: -1 }, { name: 'invitations_workspace_created' });
workspaceInvitationSchema.index({ tokenHash: 1 }, { name: 'invitations_tokenHash' });

export default mongoose.model('WorkspaceInvitation', workspaceInvitationSchema);
