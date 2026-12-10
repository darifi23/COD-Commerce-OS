// Users — DATABASE_SCHEMA.md §1. Platform identity, NOT tenant-owned
// (a user exists before any workspace; no workspaceId here).
import mongoose from 'mongoose';

const { Schema } = mongoose;

// One refresh-token session. Only the SHA-256 hash is stored, never the raw
// token. Bounded: the service keeps the last 5 active sessions per user and
// prunes older entries on login/refresh.
const refreshTokenSchema = new Schema(
  {
    tokenHash: { type: String, required: true, select: false },
    createdAt: { type: Date, default: Date.now },
    expiresAt: { type: Date, required: true },
    revokedAt: { type: Date, default: null },
    // WHY the token was revoked. Reuse detection (refresh-token rotation)
    // must only fire for tokens revoked by ROTATION — a token revoked by an
    // explicit logout / password change / admin revoke is not evidence of
    // theft, and presenting it must NOT nuke the user's other sessions.
    revokedReason: {
      type: String,
      enum: ['rotated', 'logout', 'password_change', 'revoked', 'reuse', 'expired'],
      default: null,
    },
    deviceLabel: { type: String, default: '', maxlength: 200 },
    ip: { type: String, default: '', maxlength: 100 },
  },
  { _id: true },
);

const userSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 100 },
    email: { type: String, required: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true, select: false },
    phone: { type: String, default: null, trim: true },
    locale: { type: String, enum: ['en', 'fr', 'ar'], default: 'fr' },
    timezone: { type: String, default: 'Africa/Casablanca' },
    // Platform role only (support/super-admin). Tenant permissions come from
    // WorkspaceMembers.role — never use this field to authorise tenant data.
    role: { type: String, enum: ['user', 'admin'], default: 'user' },
    status: {
      type: String,
      enum: ['active', 'suspended', 'pending_verification'],
      default: 'pending_verification',
    },
    emailVerifiedAt: { type: Date, default: null },
    lastLoginAt: { type: Date, default: null },
    passwordChangedAt: { type: Date, default: null },
    refreshTokens: { type: [refreshTokenSchema], default: [] },
    // Password reset: ONLY the SHA-256 hash of the token is stored, never the
    // raw token; 1-hour expiry; single-use (cleared on reset).
    passwordResetTokenHash: { type: String, default: null, select: false },
    passwordResetExpiresAt: { type: Date, default: null, select: false },
  },
  { timestamps: true },
);

// No `unique: true` on the email field: the named unique index below
// (users_email_unique) is the only email index. Declaring both made
// Mongoose build the same keys twice (email_1 + users_email_unique),
// which rejects the whole index build with "Index already exists
// with a different name" and silently drops the model's other indexes.
userSchema.index({ email: 1 }, { unique: true, name: 'users_email_unique' });
userSchema.index({ status: 1, createdAt: -1 }, { name: 'users_status_created' });

export default mongoose.model('User', userSchema);
