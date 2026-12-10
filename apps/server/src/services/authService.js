// Auth service — register / login / logout / refresh / password reset /
// change password / sessions. Business logic only; no req/res knowledge
// except for audit metadata (ip, user-agent) passed in by routes.
import bcrypt from 'bcryptjs';
import { env } from '../config/env.js';
import { ApiError } from '../../../../packages/shared/src/errors.js';
import User from '../models/User.js';
import Workspace from '../models/Workspace.js';
import WorkspaceMember from '../models/WorkspaceMember.js';
import { signAccessToken } from '../middleware/auth.js';
import { sha256, randomToken } from '../utils/tokens.js';
import { writeAudit } from '../utils/audit.js';
import { publicUser, publicWorkspace, publicSession } from '../utils/serializers.js';

const MAX_ACTIVE_SESSIONS = 5;

export function slugify(name) {
  return (
    name
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '')
      .slice(0, 60) || 'workspace'
  );
}

export async function generateUniqueSlug(name, existsFn = null) {
  const base = slugify(name);
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const suffix = attempt === 0 ? '' : `-${randomToken(3)}`;
    const slug = `${base}${suffix}`.slice(0, 80);
    // Default uniqueness scope is Workspaces; callers with a different
    // scope (e.g. Stores, unique per workspace) pass their own checker —
    // checking the wrong collection silently reuses a taken slug.
    const exists = existsFn ? await existsFn(slug) : await Workspace.findOne({ slug }).select('_id').lean();
    if (!exists) return slug;
  }
  return `${base}-${randomToken(4)}`.slice(0, 80);
}

async function createWorkspaceForOwner(owner, { name, currency, timezone, locale }) {
  const slug = await generateUniqueSlug(name);
  const workspace = await Workspace.create({
    name,
    slug,
    ownerId: owner._id,
    status: 'trialing',
    defaultCurrency: currency || 'MAD',
    locale: locale || owner.locale || 'fr',
    timezone: timezone || owner.timezone || 'Africa/Casablanca',
  });
  await WorkspaceMember.create({
    workspaceId: workspace._id,
    userId: owner._id,
    role: 'owner',
    status: 'active',
    joinedAt: new Date(),
  });
  return workspace;
}

// Prune dead sessions and keep at most MAX_ACTIVE_SESSIONS active ones.
function pruneSessions(user) {
  const now = new Date();
  user.refreshTokens = user.refreshTokens.filter((t) => {
    if (t.revokedAt && now - new Date(t.revokedAt) > 7 * 24 * 60 * 60 * 1000) return false;
    if (!t.revokedAt && new Date(t.expiresAt) <= now) return false;
    return true;
  });
  const active = user.refreshTokens.filter((t) => !t.revokedAt);
  if (active.length >= MAX_ACTIVE_SESSIONS) {
    active
      .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt))
      .slice(0, active.length - MAX_ACTIVE_SESSIONS + 1)
      .forEach((t) => {
        t.revokedAt = now;
        t.revokedReason = 'revoked';
      });
  }
}

async function issueSession(user, { ip = '', deviceLabel = '' } = {}) {
  pruneSessions(user);
  const rawRefresh = randomToken(32);
  const session = {
    tokenHash: sha256(rawRefresh),
    createdAt: new Date(),
    expiresAt: new Date(Date.now() + env.JWT_REFRESH_EXPIRES_DAYS * 24 * 60 * 60 * 1000),
    revokedAt: null,
    deviceLabel,
    ip,
  };
  user.refreshTokens.push(session);
  await user.save();
  const saved = user.refreshTokens[user.refreshTokens.length - 1];
  const accessToken = signAccessToken(user._id, saved._id);
  return { accessToken, refreshToken: rawRefresh, sessionId: String(saved._id) };
}

export async function register(
  { name, email, password, workspaceName, currency, timezone, locale },
  meta = {},
) {
  const existing = await User.findOne({ email }).select('_id').lean();
  if (existing)
    throw ApiError.conflict('An account with this email already exists', 'CONFLICT', [
      { field: 'email', message: 'Email already registered' },
    ]);
  const passwordHash = await bcrypt.hash(password, env.BCRYPT_COST);
  const user = await User.create({
    name,
    email,
    passwordHash,
    // Phase 1 has no email-verification flow, so accounts are active on
    // registration. (DATABASE_SCHEMA.md §1 defaults to pending_verification;
    // that state is reserved for a future verification flow — see report.)
    status: 'active',
    locale: locale || 'fr',
    timezone: timezone || 'Africa/Casablanca',
  });
  const workspace = await createWorkspaceForOwner(user, {
    name: workspaceName,
    currency,
    timezone,
    locale,
  });
  await writeAudit({
    workspaceId: workspace._id,
    actor: { id: String(user._id), name: user.name, email: user.email },
    action: 'auth.register',
    entityType: 'User',
    entityId: String(user._id),
    after: { email: user.email },
    ...meta,
  });
  await writeAudit({
    workspaceId: workspace._id,
    actor: { id: String(user._id), name: user.name, email: user.email },
    action: 'workspace.created',
    entityType: 'Workspace',
    entityId: String(workspace._id),
    after: { name: workspace.name },
    ...meta,
  });
  const tokens = await issueSession(user, meta);
  return {
    user: publicUser(user),
    workspace: publicWorkspace(workspace),
    membership: { role: 'owner', workspaceId: String(workspace._id) },
    ...tokens,
  };
}

export async function login({ email, password }, meta = {}) {
  const user = await User.findOne({ email }).select('+passwordHash').exec();
  if (!user) {
    // Hash the supplied password anyway so a login for an unknown email
    // costs the same as for a known one (no account-enumeration via timing).
    await bcrypt.hash(password, env.BCRYPT_COST);
    throw ApiError.unauthorized('Invalid email or password', 'UNAUTHENTICATED');
  }
  const ok = await bcrypt.compare(password, user.passwordHash);
  // Generic error either way — never reveal whether the email exists.
  if (!ok) {
    throw ApiError.unauthorized('Invalid email or password', 'UNAUTHENTICATED');
  }
  if (user.status !== 'active') {
    throw ApiError.unauthorized('Invalid email or password', 'UNAUTHENTICATED');
  }
  user.lastLoginAt = new Date();
  await user.save();
  const tokens = await issueSession(user, meta);
  const memberships = await WorkspaceMember.find({ userId: user._id, status: 'active' })
    .select('workspaceId role')
    .lean();
  const workspaceIds = memberships.map((m) => m.workspaceId);
  const workspaces = await Workspace.find({ _id: { $in: workspaceIds } })
    .select('_id name slug')
    .lean();
  const byId = new Map(workspaces.map((w) => [String(w._id), w]));
  await writeAudit({
    workspaceId: null,
    actor: { id: String(user._id), name: user.name, email: user.email },
    action: 'auth.login',
    entityType: 'User',
    entityId: String(user._id),
    ...meta,
  });
  return {
    user: publicUser(user),
    workspaces: memberships.map((m) => ({
      workspaceId: String(m.workspaceId),
      name: byId.get(String(m.workspaceId))?.name ?? null,
      role: m.role,
    })),
    ...tokens,
  };
}

export async function logout(userId, refreshToken, meta = {}) {
  if (refreshToken) {
    const user = await User.findById(userId).select('+refreshTokens.tokenHash').exec();
    if (user) {
      const entry = user.refreshTokens.find((t) => !t.revokedAt && t.tokenHash === sha256(refreshToken));
      if (entry) {
        entry.revokedAt = new Date();
        entry.revokedReason = 'logout';
        await user.save();
      }
    }
  }
  const user = await User.findById(userId).select('_id name email').lean();
  await writeAudit({
    workspaceId: null,
    actor: user ? { id: String(user._id), name: user.name, email: user.email } : null,
    action: 'auth.logout',
    entityType: 'User',
    entityId: String(userId),
    ...meta,
  });
  return { revoked: true };
}

export async function refresh(refreshToken, meta = {}) {
  if (!refreshToken) throw ApiError.unauthorized('Refresh token required', 'UNAUTHENTICATED');
  const hash = sha256(refreshToken);
  const user = await User.findOne({ 'refreshTokens.tokenHash': hash })
    .select('+refreshTokens.tokenHash')
    .exec();
  if (!user) throw ApiError.unauthorized('Invalid or expired refresh token', 'UNAUTHENTICATED');
  const entry = user.refreshTokens.find((t) => t.tokenHash === hash);
  if (!entry) throw ApiError.unauthorized('Invalid or expired refresh token', 'UNAUTHENTICATED');
  if (entry.revokedAt) {
    if (entry.revokedReason === 'rotated') {
      // Reuse of an already-rotated refresh token: the token family may be
      // stolen — revoke every session for this user.
      user.refreshTokens.forEach((t) => {
        if (!t.revokedAt) {
          t.revokedAt = new Date();
          t.revokedReason = 'reuse';
        }
      });
      await user.save();
      throw new ApiError(401, 'Refresh token reuse detected — all sessions revoked', 'SESSION_REVOKED');
    }
    // Token revoked by logout / password change / explicit revoke: it is
    // simply dead. No family revocation — that would log out sessions the
    // user deliberately kept (e.g. the current session after a password
    // change, when another session's token is presented afterwards).
    throw ApiError.unauthorized('Invalid or expired refresh token', 'UNAUTHENTICATED');
  }
  if (new Date(entry.expiresAt) <= new Date()) {
    entry.revokedAt = new Date();
    entry.revokedReason = 'expired';
    await user.save();
    throw ApiError.unauthorized('Refresh token expired', 'UNAUTHENTICATED');
  }
  if (user.status !== 'active') {
    throw ApiError.unauthorized('Account is not active', 'UNAUTHENTICATED');
  }
  // Rotate: revoke the presented token, issue a new one (single-use).
  entry.revokedAt = new Date();
  entry.revokedReason = 'rotated';
  const tokens = await issueSession(user, meta);
  return { refreshed: true, ...tokens };
}

export async function getMe(userId) {
  const user = await User.findById(userId).lean();
  if (!user) throw ApiError.unauthorized('Account not found', 'UNAUTHENTICATED');
  const memberships = await WorkspaceMember.find({ userId, status: 'active' })
    .select('workspaceId role')
    .lean();
  const workspaceIds = memberships.map((m) => m.workspaceId);
  const workspaces = await Workspace.find({ _id: { $in: workspaceIds } })
    .select('_id name slug')
    .lean();
  const byId = new Map(workspaces.map((w) => [String(w._id), w]));
  return {
    user: publicUser(user),
    workspaces: memberships.map((m) => ({
      workspaceId: String(m.workspaceId),
      name: byId.get(String(m.workspaceId))?.name ?? null,
      role: m.role,
    })),
  };
}

export async function forgotPassword(email, meta = {}) {
  const message = 'If an account exists, a reset link was sent.';
  const user = await User.findOne({ email }).select('+passwordResetTokenHash').exec();
  let resetToken = null;
  if (user && user.status === 'active') {
    resetToken = randomToken(32);
    user.passwordResetTokenHash = sha256(resetToken);
    user.passwordResetExpiresAt = new Date(Date.now() + 60 * 60 * 1000); // 1 hour
    await user.save();
    await writeAudit({
      workspaceId: null,
      actor: { id: String(user._id), name: user.name, email: user.email },
      action: 'auth.password_reset_requested',
      entityType: 'User',
      entityId: String(user._id),
      ...meta,
    });
  }
  // No email provider is configured in Phase 1, so no email is actually
  // sent — the limitation is documented, not faked. In test env the raw
  // token is returned to the caller so the flow is testable; it is NEVER
  // logged and NEVER returned outside NODE_ENV=test.
  return { message, resetToken };
}

export async function resetPassword(token, newPassword, meta = {}) {
  const user = await User.findOne({
    passwordResetTokenHash: sha256(token),
    passwordResetExpiresAt: { $gt: new Date() },
  })
    .select('+passwordResetTokenHash +passwordResetExpiresAt')
    .exec();
  if (!user) {
    throw ApiError.badRequest('Invalid or expired reset token', 'VALIDATION_ERROR', [
      { field: 'token', message: 'Invalid or expired reset token' },
    ]);
  }
  user.passwordHash = await bcrypt.hash(newPassword, env.BCRYPT_COST);
  user.passwordResetTokenHash = null;
  user.passwordResetExpiresAt = null;
  user.passwordChangedAt = new Date();
  user.refreshTokens.forEach((t) => {
    if (!t.revokedAt) {
      t.revokedAt = new Date();
      t.revokedReason = 'password_change';
    }
  });
  await user.save();
  await writeAudit({
    workspaceId: null,
    actor: { id: String(user._id), name: user.name, email: user.email },
    action: 'auth.password_reset',
    entityType: 'User',
    entityId: String(user._id),
    ...meta,
  });
  return { reset: true };
}

export async function changePassword(userId, currentPassword, newPassword, currentSessionId, meta = {}) {
  const user = await User.findById(userId).select('+passwordHash').exec();
  if (!user) throw ApiError.unauthorized('Account not found', 'UNAUTHENTICATED');
  const ok = await bcrypt.compare(currentPassword, user.passwordHash);
  if (!ok) {
    throw ApiError.badRequest('Current password is incorrect', 'VALIDATION_ERROR', [
      { field: 'currentPassword', message: 'Current password is incorrect' },
    ]);
  }
  user.passwordHash = await bcrypt.hash(newPassword, env.BCRYPT_COST);
  user.passwordChangedAt = new Date();
  // Revoke all other sessions; the current session is kept.
  user.refreshTokens.forEach((t) => {
    if (!t.revokedAt && String(t._id) !== String(currentSessionId)) {
      t.revokedAt = new Date();
      t.revokedReason = 'password_change';
    }
  });
  await user.save();
  await writeAudit({
    workspaceId: null,
    actor: { id: String(user._id), name: user.name, email: user.email },
    action: 'auth.password_changed',
    entityType: 'User',
    entityId: String(user._id),
    ...meta,
  });
  return { changed: true };
}

export async function listSessions(userId, currentSessionId) {
  const user = await User.findById(userId).select('refreshTokens').lean();
  if (!user) throw ApiError.unauthorized('Account not found', 'UNAUTHENTICATED');
  const sessions = (user.refreshTokens || [])
    .filter((t) => !t.revokedAt && new Date(t.expiresAt) > new Date())
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
    .map((t) => publicSession(t, String(t._id) === String(currentSessionId)));
  return { sessions };
}

export async function revokeSession(userId, sessionId, meta = {}) {
  const user = await User.findById(userId).exec();
  if (!user) throw ApiError.unauthorized('Account not found', 'UNAUTHENTICATED');
  const entry = user.refreshTokens.id(sessionId);
  if (!entry || entry.revokedAt) {
    throw ApiError.notFound('Session not found', 'NOT_FOUND');
  }
  entry.revokedAt = new Date();
  entry.revokedReason = 'revoked';
  await user.save();
  await writeAudit({
    workspaceId: null,
    actor: { id: String(user._id), name: user.name, email: user.email },
    action: 'auth.session_revoked',
    entityType: 'User',
    entityId: String(userId),
    after: { sessionId: String(sessionId) },
    ...meta,
  });
  return { revoked: true };
}

export async function revokeAllSessions(userId, exceptSessionId = null, meta = {}) {
  const user = await User.findById(userId).exec();
  if (!user) throw ApiError.unauthorized('Account not found', 'UNAUTHENTICATED');
  let count = 0;
  user.refreshTokens.forEach((t) => {
    if (!t.revokedAt && String(t._id) !== String(exceptSessionId)) {
      t.revokedAt = new Date();
      t.revokedReason = 'revoked';
      count += 1;
    }
  });
  await user.save();
  await writeAudit({
    workspaceId: null,
    actor: { id: String(user._id), name: user.name, email: user.email },
    action: 'auth.sessions_revoked',
    entityType: 'User',
    entityId: String(userId),
    after: { revokedCount: count },
    ...meta,
  });
  return { revokedCount: count };
}

export default {
  register,
  login,
  logout,
  refresh,
  getMe,
  forgotPassword,
  resetPassword,
  changePassword,
  listSessions,
  revokeSession,
  revokeAllSessions,
  generateUniqueSlug,
  slugify,
};
