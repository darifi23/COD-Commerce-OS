// WorkspaceMembers — DATABASE_SCHEMA.md §3. Join table: who belongs to which
// workspace, with which role. This is the collection `workspaceScope` checks.
// Roles are per-workspace: a user can be Owner in one workspace, Viewer in another.
import mongoose from 'mongoose';

const { Schema } = mongoose;

const workspaceMemberSchema = new Schema(
  {
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    role: {
      type: String,
      enum: ['owner', 'admin', 'manager', 'operator', 'viewer'],
      required: true,
      default: 'operator',
    },
    status: {
      type: String,
      enum: ['active', 'invited', 'suspended'],
      default: 'invited',
    },
    invitedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    invitedAt: { type: Date, default: null },
    joinedAt: { type: Date, default: null },
    permissionsOverride: { type: [String], default: [] },
  },
  { timestamps: true },
);

workspaceMemberSchema.index(
  { workspaceId: 1, userId: 1 },
  { unique: true, name: 'members_workspace_user_unique' },
);
workspaceMemberSchema.index({ userId: 1, createdAt: 1 }, { name: 'members_user_created' });
workspaceMemberSchema.index({ workspaceId: 1, role: 1 }, { name: 'members_workspace_role' });

export default mongoose.model('WorkspaceMember', workspaceMemberSchema);
