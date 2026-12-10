// Workspace + team service — DATABASE_SCHEMA.md §2/§3, API docs §4.
// Every query is scoped by workspaceId; membership is verified by the
// workspaceScope middleware before any service call. Service-level checks
// (last-owner guard, invite rules) run here, not only in middleware.
import mongoose from 'mongoose';
import { ApiError } from '../../../../packages/shared/src/errors.js';
import Workspace from '../models/Workspace.js';
import WorkspaceMember from '../models/WorkspaceMember.js';
import WorkspaceInvitation from '../models/WorkspaceInvitation.js';
import User from '../models/User.js';
import { generateUniqueSlug } from './authService.js';
import { sha256, randomToken } from '../utils/tokens.js';
import { writeAudit } from '../utils/audit.js';
import { publicWorkspace, publicMember, publicInvitation } from '../utils/serializers.js';
import { parsePagination, buildMeta } from '../../../../packages/shared/src/pagination.js';
import { checkTeamLimit } from './billingService.js';

const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

export async function createWorkspace(user, data, meta = {}) {
  const slug = await generateUniqueSlug(data.name);
  const workspace = await Workspace.create({
    name: data.name,
    slug,
    ownerId: user.id,
    status: 'trialing',
    defaultCurrency: data.currency || 'MAD',
    locale: data.locale || 'fr',
    timezone: data.timezone || 'Africa/Casablanca',
    contactEmail: data.contactEmail || null,
    contactPhone: data.contactPhone || null,
  });
  await WorkspaceMember.create({
    workspaceId: workspace._id,
    userId: user.id,
    role: 'owner',
    status: 'active',
    joinedAt: new Date(),
  });
  await writeAudit({
    workspaceId: workspace._id,
    actor: user,
    action: 'workspace.created',
    entityType: 'Workspace',
    entityId: String(workspace._id),
    after: { name: workspace.name },
    ...meta,
  });
  return {
    workspace: publicWorkspace(workspace),
    membership: { role: 'owner', workspaceId: String(workspace._id) },
  };
}

export async function listMyWorkspaces(userId) {
  const memberships = await WorkspaceMember.find({ userId, status: 'active' })
    .select('workspaceId role')
    .lean();
  const ids = memberships.map((m) => m.workspaceId);
  const workspaces = await Workspace.find({ _id: { $in: ids } }).lean();
  const byId = new Map(workspaces.map((w) => [String(w._id), w]));
  return memberships
    .map((m) => {
      const w = byId.get(String(m.workspaceId));
      if (!w) return null;
      return { ...publicWorkspace(w), role: m.role };
    })
    .filter(Boolean);
}

export async function getWorkspace(workspaceId) {
  const workspace = await Workspace.findById(workspaceId).lean();
  if (!workspace) throw ApiError.notFound('Workspace not found', 'NOT_FOUND');
  return publicWorkspace(workspace);
}

function diffFields(before, after) {
  const changed = {};
  for (const key of Object.keys(after)) {
    if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) changed[key] = after[key];
  }
  return changed;
}

export async function updateWorkspace(workspaceId, actor, patch, meta = {}) {
  const workspace = await Workspace.findById(workspaceId);
  if (!workspace) throw ApiError.notFound('Workspace not found', 'NOT_FOUND');
  const before = publicWorkspace(workspace);
  if (patch.name !== undefined) workspace.name = patch.name;
  if (patch.locale !== undefined) workspace.locale = patch.locale;
  if (patch.timezone !== undefined) workspace.timezone = patch.timezone;
  if (patch.contactEmail !== undefined) workspace.contactEmail = patch.contactEmail;
  if (patch.contactPhone !== undefined) workspace.contactPhone = patch.contactPhone;
  if (patch.settings) {
    for (const [key, value] of Object.entries(patch.settings)) {
      workspace.settings[key] = value;
    }
  }
  await workspace.save();
  const after = publicWorkspace(workspace);
  await writeAudit({
    workspaceId,
    actor,
    action: 'workspace.updated',
    entityType: 'Workspace',
    entityId: String(workspaceId),
    before: diffFields(before, after),
    after: diffFields(after, before),
    ...meta,
  });
  return publicWorkspace(workspace);
}

export async function inviteMember(workspaceId, actor, { email, role }, meta = {}) {
  if (email.toLowerCase() === actor.email.toLowerCase()) {
    throw ApiError.conflict('You cannot invite yourself', 'CONFLICT', [
      { field: 'email', message: 'You cannot invite yourself' },
    ]);
  }
  const existingUser = await User.findOne({ email }).select('_id').lean();
  if (existingUser) {
    const member = await WorkspaceMember.findOne({ workspaceId, userId: existingUser._id }).lean();
    if (member && member.status === 'active') {
      throw ApiError.conflict('This user is already a member of the workspace', 'CONFLICT', [
        { field: 'email', message: 'User is already a member' },
      ]);
    }
  }
  const pending = await WorkspaceInvitation.findOne({ workspaceId, email, status: 'pending' }).lean();
  if (pending) {
    throw ApiError.conflict('An invitation is already pending for this email', 'CONFLICT', [
      { field: 'email', message: 'Invitation already pending' },
    ]);
  }
  // Phase 6 §6.6 — plan seat limit, enforced in the service so a direct
  // API call cannot exceed it. Seats in use = active members + pending
  // invitations. It runs AFTER the duplicate/self checks above so a
  // duplicate invite still reports its specific 409 instead of a
  // misleading 403 — only a genuinely new seat is limit-checked.
  await checkTeamLimit(workspaceId);
  const rawToken = randomToken(32);
  const invitation = await WorkspaceInvitation.create({
    workspaceId,
    email,
    role,
    tokenHash: sha256(rawToken),
    expiresAt: new Date(Date.now() + INVITE_TTL_MS),
    invitedBy: actor.id,
    status: 'pending',
  });
  await writeAudit({
    workspaceId,
    actor,
    action: 'team.invite_sent',
    entityType: 'WorkspaceInvitation',
    entityId: String(invitation._id),
    after: { email, role },
    ...meta,
  });
  // No email provider is configured in Phase 1, so the raw token is
  // returned to the inviter (Owner/Admin), who shares the invite link.
  // In production this token must be emailed to the invitee instead.
  // It is never logged.
  return { invitation: publicInvitation(invitation, rawToken) };
}

export async function acceptInvite(rawToken, user, meta = {}) {
  const invitation = await WorkspaceInvitation.findOne({ tokenHash: sha256(rawToken) })
    .select('+tokenHash')
    .exec();
  if (!invitation) {
    throw ApiError.notFound('Invitation not found', 'NOT_FOUND');
  }
  if (invitation.status === 'accepted') {
    throw ApiError.conflict('This invitation has already been accepted', 'CONFLICT');
  }
  if (invitation.status !== 'pending') {
    throw ApiError.conflict('This invitation is no longer valid', 'CONFLICT');
  }
  if (new Date(invitation.expiresAt) <= new Date()) {
    invitation.status = 'expired';
    await invitation.save();
    throw new ApiError(410, 'This invitation has expired', 'CONFLICT');
  }
  if (invitation.email.toLowerCase() !== user.email.toLowerCase()) {
    throw ApiError.forbidden('This invitation was sent to a different email address', 'FORBIDDEN');
  }
  const workspace = await Workspace.findById(invitation.workspaceId).select('_id').lean();
  if (!workspace) throw ApiError.notFound('Workspace not found', 'NOT_FOUND');
  let membership = await WorkspaceMember.findOne({
    workspaceId: invitation.workspaceId,
    userId: user.id,
  }).exec();
  if (membership && membership.status === 'active') {
    throw ApiError.conflict('You are already a member of this workspace', 'CONFLICT');
  }
  if (membership) {
    membership.role = invitation.role;
    membership.status = 'active';
    membership.joinedAt = new Date();
    await membership.save();
  } else {
    membership = await WorkspaceMember.create({
      workspaceId: invitation.workspaceId,
      userId: user.id,
      role: invitation.role,
      status: 'active',
      invitedBy: invitation.invitedBy,
      invitedAt: invitation.createdAt,
      joinedAt: new Date(),
    });
  }
  invitation.status = 'accepted';
  invitation.acceptedAt = new Date();
  invitation.acceptedBy = user.id;
  await invitation.save();
  await writeAudit({
    workspaceId: invitation.workspaceId,
    actor: user,
    action: 'team.invite_accepted',
    entityType: 'WorkspaceMember',
    entityId: String(membership._id),
    after: { role: invitation.role },
    ...meta,
  });
  return {
    membership: {
      workspaceId: String(invitation.workspaceId),
      userId: String(user.id),
      role: membership.role,
      status: membership.status,
    },
  };
}

export async function listMembers(workspaceId, query = {}) {
  const { page, limit, skip } = parsePagination(query);
  const filter = { workspaceId };
  const [memberships, total] = await Promise.all([
    WorkspaceMember.find(filter).sort({ createdAt: 1 }).skip(skip).limit(limit).lean(),
    WorkspaceMember.countDocuments(filter),
  ]);
  const userIds = memberships.map((m) => m.userId);
  const users = await User.find({ _id: { $in: userIds } })
    .select('_id name email')
    .lean();
  const byId = new Map(users.map((u) => [String(u._id), u]));
  return {
    members: memberships.map((m) => publicMember(m, byId.get(String(m.userId)))),
    meta: buildMeta({ page, limit, total }),
  };
}

async function countActiveOwners(workspaceId) {
  return WorkspaceMember.countDocuments({ workspaceId, role: 'owner', status: 'active' });
}

export async function changeRole(workspaceId, actor, targetUserId, newRole, meta = {}) {
  if (!mongoose.isValidObjectId(targetUserId)) {
    throw ApiError.notFound('Member not found', 'NOT_FOUND');
  }
  const membership = await WorkspaceMember.findOne({ workspaceId, userId: targetUserId }).exec();
  if (!membership) throw ApiError.notFound('Member not found', 'NOT_FOUND');
  if (membership.role === newRole) {
    const user = await User.findById(targetUserId).select('_id name email').lean();
    return publicMember(membership, user);
  }
  // There must always be >= 1 active owner per workspace.
  if (membership.role === 'owner' && newRole !== 'owner') {
    const owners = await countActiveOwners(workspaceId);
    if (owners <= 1) {
      throw ApiError.conflict('Cannot demote the last owner of the workspace', 'CONFLICT', [
        { field: 'role', message: 'At least one active owner is required' },
      ]);
    }
  }
  const beforeRole = membership.role;
  membership.role = newRole;
  if (membership.status === 'invited') membership.status = 'active';
  await membership.save();
  const user = await User.findById(targetUserId).select('_id name email').lean();
  await writeAudit({
    workspaceId,
    actor,
    action: 'team.role_changed',
    entityType: 'WorkspaceMember',
    entityId: String(membership._id),
    before: { role: beforeRole },
    after: { role: newRole },
    ...meta,
  });
  return publicMember(membership, user);
}

export async function removeMember(workspaceId, actor, targetUserId, meta = {}) {
  if (!mongoose.isValidObjectId(targetUserId)) {
    throw ApiError.notFound('Member not found', 'NOT_FOUND');
  }
  const membership = await WorkspaceMember.findOne({ workspaceId, userId: targetUserId }).exec();
  if (!membership) throw ApiError.notFound('Member not found', 'NOT_FOUND');
  if (membership.role === 'owner' && membership.status === 'active') {
    const owners = await countActiveOwners(workspaceId);
    if (owners <= 1) {
      throw ApiError.conflict('Cannot remove the last owner of the workspace', 'CONFLICT', [
        { field: 'userId', message: 'At least one active owner is required' },
      ]);
    }
  }
  await membership.deleteOne();
  await writeAudit({
    workspaceId,
    actor,
    action: 'team.member_removed',
    entityType: 'WorkspaceMember',
    entityId: String(membership._id),
    before: { role: membership.role, userId: String(targetUserId) },
    ...meta,
  });
  return { removed: true };
}

export default {
  createWorkspace,
  listMyWorkspaces,
  getWorkspace,
  updateWorkspace,
  inviteMember,
  acceptInvite,
  listMembers,
  changeRole,
  removeMember,
};
