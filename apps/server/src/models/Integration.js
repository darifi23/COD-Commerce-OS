// Integrations — DATABASE_SCHEMA.md §21 (Phase 4 implementation).
// One connected third-party account per workspace. Credentials are stored
// AES-256-GCM encrypted (see utils/encryption.js); the ciphertext field is
// `select: false` and is NEVER returned by any API serializer.
//
// Status enum (Phase 4 brief — differs from the Phase 0 draft, which used
// connected/disconnected/error/pending): an integration is only `connected`
// after a health check passes against the provider (or the labelled mock).
//   not_connected       — no usable credentials / disconnected
//   pending_verification — credentials saved, health check not yet passed
//   connected           — health check passed
//   error               — last health check / sync failed (see lastError)
import mongoose from 'mongoose';

const { Schema } = mongoose;

export const INTEGRATION_PROVIDERS = Object.freeze([
  'whatsapp',
  'carrier',
  'youcan',
  'shopify',
  'meta_capi',
  'email',
  'other',
]);

export const INTEGRATION_STATUSES = Object.freeze([
  'not_connected',
  'pending_verification',
  'connected',
  'error',
]);

const integrationSchema = new Schema(
  {
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
    provider: { type: String, enum: INTEGRATION_PROVIDERS, required: true },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    // Which adapter implementation serves this integration: 'mock' (default
    // for whatsapp/carrier until real credentials exist and verify) or the
    // provider's real adapter ('meta_cloud' for WhatsApp Cloud API).
    adapter: { type: String, default: 'mock', trim: true, maxlength: 50 },
    status: { type: String, enum: INTEGRATION_STATUSES, required: true, default: 'pending_verification' },
    // Non-secret config only: template IDs, phoneNumberId, store URL,
    // carrier code, webhook URL, scopes. Anything secret goes in
    // credentialsCiphertext, never here.
    config: { type: Schema.Types.Mixed, default: {} },
    // AES-256-GCM ciphertext of the credential JSON (see
    // utils/encryption.js). Never selected by default, never serialised.
    credentialsCiphertext: { type: String, default: null, select: false },
    credentialsKeyId: { type: String, default: 'env-1' },
    credentialsRef: { type: String, default: null },
    externalAccountId: { type: String, default: null },
    scopes: { type: [String], default: [] },
    lastSyncAt: { type: Date, default: null },
    lastHealthCheckAt: { type: Date, default: null },
    lastError: { type: String, default: null, maxlength: 2000 },
    connectedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true },
);

integrationSchema.index(
  { workspaceId: 1, provider: 1 },
  { unique: true, name: 'integrations_workspace_provider_unique' },
);
integrationSchema.index({ workspaceId: 1, status: 1 }, { name: 'integrations_workspace_status' });

export default mongoose.model('Integration', integrationSchema);
