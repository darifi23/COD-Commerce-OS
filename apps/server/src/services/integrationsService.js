// Integrations service — DATABASE_SCHEMA.md §21.
// Credentials are encrypted at rest (AES-256-GCM, utils/encryption.js)
// and only decrypted in memory, per call, by this service and the
// adapters it builds. No route or serializer ever sees plaintext.
// An integration is `connected` ONLY after healthCheck() passes.
import { ApiError } from '../../../../packages/shared/src/errors.js';
import Integration from '../models/Integration.js';
import { encryptCredentials, decryptCredentials } from '../utils/encryption.js';
import { MockWhatsAppAdapter } from '../adapters/whatsapp/mock.js';
import { MetaCloudWhatsAppAdapter } from '../adapters/whatsapp/metaCloud.js';
import { createAdapter, hasAdapter } from '../adapters/registry.js';
import { writeAudit } from '../utils/audit.js';
import logger from '../utils/logger.js';
import { enqueue } from '../jobs/queue.js';
import { publicJob } from './jobsService.js';
import AuditLog from '../models/AuditLog.js';
import { parsePagination, buildMeta } from '../../../../packages/shared/src/pagination.js';
import {
  ensureWebhookToken,
  senditWebhookPath,
  senditDistrictsSyncKey,
  districtsSyncIsStale,
  loadSenditIntegration,
} from './senditService.js';

export function publicIntegration(row) {
  const r = typeof row.toObject === 'function' ? row.toObject() : row;
  return {
    id: String(r._id),
    workspaceId: String(r.workspaceId),
    provider: r.provider,
    name: r.name,
    adapter: r.adapter,
    status: r.status,
    config: r.config ?? {},
    externalAccountId: r.externalAccountId ?? null,
    scopes: r.scopes ?? [],
    lastSyncAt: r.lastSyncAt ?? null,
    lastHealthCheckAt: r.lastHealthCheckAt ?? null,
    lastError: r.lastError ?? null,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}

function validateCredentialsFor(provider, credentials = {}, carrierCode = null) {
  if (provider === 'whatsapp') {
    if (!credentials.phoneNumberId || !credentials.accessToken) {
      throw ApiError.badRequest(
        'WhatsApp credentials require phoneNumberId and accessToken',
        'VALIDATION_ERROR',
        [
          { field: 'credentials.phoneNumberId', message: 'Required' },
          { field: 'credentials.accessToken', message: 'Required' },
        ],
      );
    }
  }
  if (provider === 'carrier' && credentials && typeof credentials !== 'object') {
    throw ApiError.badRequest('Carrier credentials must be an object', 'VALIDATION_ERROR');
  }
  if (provider === 'carrier' && carrierCode === 'sendit') {
    if (!credentials.publicKey || !credentials.secretKey) {
      throw ApiError.badRequest(
        'Sendit credentials require publicKey and secretKey (from the Sendit dashboard → API)',
        'VALIDATION_ERROR',
        [
          { field: 'credentials.publicKey', message: 'Required' },
          { field: 'credentials.secretKey', message: 'Required' },
        ],
      );
    }
  }
}

export async function createIntegration(workspaceId, actor, data) {
  validateCredentialsFor(data.provider, data.credentials, data.config?.carrierCode ?? null);
  const config = { ...(data.config ?? {}) };
  // phoneNumberId is not a secret — it is also needed to route inbound
  // WhatsApp webhooks to the right workspace, so keep it in config.
  if (data.provider === 'whatsapp' && data.credentials?.phoneNumberId) {
    config.phoneNumberId = data.credentials.phoneNumberId;
  }
  if (data.provider === 'carrier' && data.config?.carrierCode) {
    config.carrierCode = data.config.carrierCode;
  }
  const integration = await Integration.create({
    workspaceId,
    provider: data.provider,
    name: data.name,
    adapter: data.adapter || 'mock',
    status: 'pending_verification',
    config,
    credentialsCiphertext: data.credentials ? encryptCredentials(data.credentials) : null,
    externalAccountId: data.externalAccountId || null,
    scopes: data.scopes || [],
    connectedBy: actor?.id || null,
  });
  await writeAudit({
    workspaceId,
    actor,
    action: 'integration.created',
    entityType: 'Integration',
    entityId: String(integration._id),
    after: { provider: data.provider, adapter: integration.adapter },
  });
  return publicIntegration(integration);
}

export async function listIntegrations(workspaceId) {
  const rows = await Integration.find({ workspaceId }).sort({ createdAt: 1 }).lean();
  return rows.map(publicIntegration);
}

export async function getIntegration(workspaceId, id) {
  const row = await Integration.findOne({ _id: id, workspaceId }).lean();
  if (!row) throw ApiError.notFound('Integration not found', 'NOT_FOUND');
  return publicIntegration(row);
}

async function loadWithCredentials(workspaceId, id) {
  const row = await Integration.findOne({ _id: id, workspaceId }).select('+credentialsCiphertext').exec();
  if (!row) throw ApiError.notFound('Integration not found', 'NOT_FOUND');
  return row;
}

export function decryptIntegrationCredentials(row) {
  if (!row.credentialsCiphertext) return {};
  return decryptCredentials(row.credentialsCiphertext);
}

export async function updateIntegration(workspaceId, actor, id, patch) {
  const row = await loadWithCredentials(workspaceId, id);
  let credentialsChanged = false;
  if (patch.name !== undefined) row.name = patch.name;
  if (patch.adapter !== undefined) row.adapter = patch.adapter;
  if (patch.config !== undefined) row.config = { ...(row.config ?? {}), ...patch.config };
  if (patch.externalAccountId !== undefined) row.externalAccountId = patch.externalAccountId;
  if (patch.credentials !== undefined) {
    validateCredentialsFor(row.provider, patch.credentials, row.config?.carrierCode ?? null);
    row.credentialsCiphertext = encryptCredentials(patch.credentials);
    credentialsChanged = true;
    if (row.provider === 'whatsapp' && patch.credentials?.phoneNumberId) {
      row.config = { ...(row.config ?? {}), phoneNumberId: patch.credentials.phoneNumberId };
    }
  }
  if (credentialsChanged) row.status = 'pending_verification';
  await row.save();
  await writeAudit({
    workspaceId,
    actor,
    action: 'integration.updated',
    entityType: 'Integration',
    entityId: String(row._id),
    after: { provider: row.provider, credentialsChanged },
  });
  return publicIntegration(row);
}

export function buildWhatsAppAdapter(integration, credentials) {
  const opts = {
    credentials,
    config: integration.config ?? {},
    workspaceId: String(integration.workspaceId),
  };
  if (integration.adapter === 'meta_cloud') return new MetaCloudWhatsAppAdapter(opts);
  return new MockWhatsAppAdapter(opts);
}

export function buildCarrierAdapter(carrierCode, credentials = {}, config = {}, workspaceId = null, opts = {}) {
  // Carrier adapters are registered in adapters/registry.js
  // ('carrier:mock', 'carrier:sendit'). An unknown code throws — a
  // caller must never silently fall back to another carrier's adapter.
  const key = `carrier:${String(carrierCode || 'mock').toLowerCase()}`;
  if (!hasAdapter(key)) {
    throw ApiError.notImplemented(`No carrier adapter is implemented for code: ${carrierCode}`);
  }
  return createAdapter(key, { credentials, config, workspaceId, fetchImpl: opts.fetchImpl ?? null });
}

export async function healthCheckIntegration(workspaceId, actor, id) {
  const row = await loadWithCredentials(workspaceId, id);
  const credentials = decryptIntegrationCredentials(row);
  let adapter;
  if (row.provider === 'whatsapp') adapter = buildWhatsAppAdapter(row, credentials);
  else if (row.provider === 'carrier') {
    adapter = buildCarrierAdapter(row.config?.carrierCode || 'mock', credentials, row.config, workspaceId);
  } else if (row.provider === 'meta_capi') {
    const { MetaCapiAdapter } = await import('../adapters/meta/capi.js');
    adapter = new MetaCapiAdapter({ credentials, config: row.config, workspaceId });
  } else {
    throw ApiError.notImplemented(`Health check is not implemented for provider: ${row.provider}`);
  }
  let health;
  try {
    health = await adapter.healthCheck();
  } catch (err) {
    health = { ok: false, error: String(err?.message || 'Health check failed') };
  }
  row.lastHealthCheckAt = new Date();
  if (health.ok) {
    row.status = 'connected';
    row.lastError = null;
    await row.save();
    await writeAudit({
      workspaceId,
      actor,
      action: 'integration.connected',
      entityType: 'Integration',
      entityId: String(row._id),
      after: { provider: row.provider, adapter: row.adapter, detail: health.detail ?? null },
    });
    // Sendit: keep the district/rate list current. A passing health
    // check with a missing or week-old list enqueues the districts
    // sync (best effort — a failed enqueue never fails the connect).
    if (row.provider === 'carrier' && (row.config?.carrierCode || 'mock') === 'sendit') {
      try {
        if (await districtsSyncIsStale(workspaceId)) {
          await enqueue(
            'sendit.districts_sync',
            { workspaceId },
            { workspaceId, attempts: 3, idempotencyKey: senditDistrictsSyncKey(workspaceId) },
          );
        }
      } catch (err) {
        // Best effort only; the manual sync trigger remains available.
        logger.warn('Sendit districts sync could not be enqueued after health check', {
          message: err.message,
        });
      }
    }
  } else {
    row.status = 'error';
    // Never store a provider error verbatim if it could contain a secret;
    // adapter health errors are safe short strings by construction.
    row.lastError = String(health.error || 'Health check failed').slice(0, 1000);
    await row.save();
    await writeAudit({
      workspaceId,
      actor,
      action: 'integration.health_check_failed',
      entityType: 'Integration',
      entityId: String(row._id),
      after: { provider: row.provider, adapter: row.adapter, error: row.lastError },
    });
  }
  return {
    integration: publicIntegration(row),
    health: { status: row.status, detail: health.detail ?? null, error: row.lastError },
  };
}

export async function disconnectIntegration(workspaceId, actor, id) {
  const row = await loadWithCredentials(workspaceId, id);
  row.credentialsCiphertext = null;
  row.status = 'not_connected';
  row.lastError = null;
  await row.save();
  await writeAudit({
    workspaceId,
    actor,
    action: 'integration.disconnected',
    entityType: 'Integration',
    entityId: String(row._id),
    after: { provider: row.provider },
  });
  return publicIntegration(row);
}

/** Load the workspace's WhatsApp integration (any status) with decrypted credentials. */
export async function loadWhatsAppIntegration(workspaceId) {
  const row = await Integration.findOne({ workspaceId, provider: 'whatsapp' })
    .select('+credentialsCiphertext')
    .exec();
  if (!row) return null;
  return { row, credentials: decryptIntegrationCredentials(row) };
}

/** Adapter for sending: requires a CONNECTED WhatsApp integration. */
export async function getWhatsAppAdapterForWorkspace(workspaceId) {
  const found = await loadWhatsAppIntegration(workspaceId);
  if (!found) throw new Error('No WhatsApp integration configured for this workspace');
  if (found.row.status !== 'connected') {
    throw new Error(`WhatsApp integration is not connected (status: ${found.row.status})`);
  }
  return buildWhatsAppAdapter(found.row, found.credentials);
}

/** Find a WhatsApp integration by its phoneNumberId (webhook routing). */
export async function findWhatsAppIntegrationByPhoneNumberId(phoneNumberId) {
  if (!phoneNumberId) return null;
  const row = await Integration.findOne({
    provider: 'whatsapp',
    'config.phoneNumberId': String(phoneNumberId),
  })
    .select('+credentialsCiphertext')
    .exec();
  if (!row) return null;
  return { row, credentials: decryptIntegrationCredentials(row) };
}

/** All configured WhatsApp app secrets (webhook signature candidates). */
export async function listWhatsAppAppSecrets() {
  const rows = await Integration.find({ provider: 'whatsapp' }).select('+credentialsCiphertext').exec();
  const secrets = [];
  for (const row of rows) {
    try {
      const creds = decryptIntegrationCredentials(row);
      if (creds?.appSecret) secrets.push(creds.appSecret);
    } catch {
      // A row whose ciphertext cannot be decrypted is skipped — the
      // webhook is still verifiable via the env secret, if configured.
    }
  }
  return secrets;
}

/** Carrier webhook secrets from carrier integrations (if any). */
export async function listCarrierWebhookSecrets() {
  const rows = await Integration.find({ provider: 'carrier' }).select('+credentialsCiphertext').exec();
  const secrets = [];
  for (const row of rows) {
    try {
      const creds = decryptIntegrationCredentials(row);
      if (creds?.webhookSecret) secrets.push(creds.webhookSecret);
    } catch {
      // See listWhatsAppAppSecrets.
    }
  }
  return secrets;
}

/**
 * Sendit webhook tokens (one per workspace Sendit integration). The
 * Sendit webhook URL carries its token (?token=…); a request whose
 * token does not match one of these exactly is rejected (see
 * webhookService.verifySenditWebhookToken).
 */
export async function listSenditWebhookTokens() {
  const rows = await Integration.find({ provider: 'carrier', 'config.carrierCode': 'sendit' })
    .select('+credentialsCiphertext')
    .exec();
  const tokens = [];
  for (const row of rows) {
    try {
      const creds = decryptIntegrationCredentials(row);
      if (creds?.webhookToken) tokens.push({ workspaceId: String(row.workspaceId), token: creds.webhookToken });
    } catch {
      // See listWhatsAppAppSecrets.
    }
  }
  return tokens;
}

/**
 * Manual districts-sync trigger (Owner/Admin): enqueues
 * `sendit.districts_sync`. Requires a connected Sendit integration.
 */
export async function enqueueSenditDistrictsSync(workspaceId, actor) {
  const found = await loadSenditIntegration(workspaceId);
  if (!found) {
    throw ApiError.unprocessable('No Sendit integration configured', 'UNPROCESSABLE', [
      { field: 'provider', message: 'Connect Sendit first' },
    ]);
  }
  if (found.row.status !== 'connected') {
    throw ApiError.unprocessable(
      `Sendit integration is not connected (status: ${found.row.status}) — run a health check first`,
      'UNPROCESSABLE',
      [{ field: 'provider', message: 'Sendit integration is not connected' }],
    );
  }
  const job = await enqueue(
    'sendit.districts_sync',
    { workspaceId },
    { workspaceId, attempts: 3, idempotencyKey: senditDistrictsSyncKey(workspaceId) },
  );
  await writeAudit({
    workspaceId,
    actor,
    action: 'sendit.districts_sync_started',
    entityType: 'Integration',
    entityId: String(found.row._id),
    after: { jobId: String(job._id) },
  });
  return { job: publicJob(job) };
}

// ---------------------------------------------------------------------------
// Provider-keyed routes (API docs §12.2) — the documented contract the
// frontend is built against. The id-keyed CRUD above stays as the admin
// surface; these resolve a provider key to the workspace's single
// integration for that provider (unique index on workspaceId+provider).
// Provider keys: whatsapp, carrier:<code> (e.g. carrier:mock), youcan,
// shopify, meta_capi, email.
// ---------------------------------------------------------------------------

export function parseProviderKey(key) {
  const m = String(key || '')
    .toLowerCase()
    .match(/^(whatsapp|youcan|shopify|meta_capi|email|carrier)(?::([a-z0-9_-]+))?$/);
  if (!m || (m[2] && m[1] !== 'carrier')) {
    throw ApiError.notFound(`Unknown integration provider: ${key}`, 'NOT_FOUND');
  }
  return { provider: m[1], code: m[2] || null };
}

// Field names the connect form sends that are secrets (encrypted at rest);
// everything else in `config` is non-secret provider config.
const SECRET_CONFIG_FIELDS = new Set([
  'accessToken',
  'apiKey',
  'appSecret',
  'webhookSecret',
  'publicKey',
  'secretKey',
  'webhookToken',
]);

async function findIntegrationByProvider(workspaceId, provider) {
  return Integration.findOne({ workspaceId, provider }).exec();
}

/**
 * Provider-keyed connect (§12.2): upserts the workspace's integration
 * for the provider, then runs the health check. On health-check failure
 * the route answers 502 PROVIDER_ERROR and the integration is NOT
 * marked connected (it stays `error` with lastError stored).
 * Only whatsapp and carrier are connectable in Phase 4; YouCan/Shopify
 * are 501 interfaces and Meta CAPI is a stub.
 */
export async function connectIntegrationByProvider(workspaceId, actor, providerKey, config = {}) {
  const { provider, code } = parseProviderKey(providerKey);
  if (provider !== 'whatsapp' && provider !== 'carrier') {
    throw ApiError.notImplemented(
      `${provider} integration is not implemented yet (Phase 4: interface/stub only)`,
    );
  }
  const credentials = {};
  const cfg = {};
  for (const [k, v] of Object.entries(config || {})) {
    if (SECRET_CONFIG_FIELDS.has(k)) credentials[k] = v;
    else cfg[k] = v;
  }
  // phoneNumberId is a non-secret identifier that the WhatsApp validator
  // still expects among the credentials (createIntegration copies it
  // into config from there), so it lives in both places.
  if (provider === 'whatsapp' && cfg.phoneNumberId) {
    credentials.phoneNumberId = cfg.phoneNumberId;
  }
  if (provider === 'carrier') cfg.carrierCode = code || cfg.carrierCode || 'mock';
  // The carrier adapter follows the carrier code (mock/sendit). A
  // re-connect to a different carrier code switches the adapter; a
  // re-connect to the same code keeps the existing adapter row.
  const carrierAdapter = provider === 'carrier' ? cfg.carrierCode : 'mock';
  const name =
    provider === 'whatsapp'
      ? 'WhatsApp Business'
      : cfg.carrierCode === 'mock'
        ? 'Mock Carrier'
        : cfg.carrierCode === 'sendit'
          ? 'Sendit'
          : `Carrier — ${cfg.carrierCode}`;
  const existing = await findIntegrationByProvider(workspaceId, provider);
  let integration;
  if (existing) {
    // Preserve the Sendit webhook token across re-connects (a fresh
    // token would invalidate the URL saved in the Sendit dashboard).
    if (provider === 'carrier' && cfg.carrierCode === 'sendit') {
      const prev = await loadWithCredentials(workspaceId, String(existing._id));
      const prevCreds = decryptIntegrationCredentials(prev);
      if (prevCreds?.webhookToken && !credentials.webhookToken) {
        credentials.webhookToken = prevCreds.webhookToken;
      }
    }
    const patch = { name, config: cfg, credentials };
    if (provider === 'carrier' && (existing.config?.carrierCode || 'mock') !== cfg.carrierCode) {
      patch.adapter = carrierAdapter;
    }
    integration = await updateIntegration(workspaceId, actor, String(existing._id), patch);
  } else {
    integration = await createIntegration(workspaceId, actor, {
      provider,
      name,
      adapter: carrierAdapter,
      config: cfg,
      credentials,
    });
  }
  // Sendit: the webhook URL carries a per-workspace token — generate it
  // once (stored encrypted with the other credentials) so the merchant
  // can save the URL in their Sendit dashboard.
  let webhookUrl = null;
  if (provider === 'carrier' && cfg.carrierCode === 'sendit') {
    const row = await loadWithCredentials(workspaceId, integration.id);
    const creds = decryptIntegrationCredentials(row);
    const token = await ensureWebhookToken(row, creds);
    webhookUrl = senditWebhookPath(token);
  }
  const { integration: checked, health } = await healthCheckIntegration(workspaceId, actor, integration.id);
  if (health.status !== 'connected') {
    throw new ApiError(
      502,
      `Provider health check failed: ${checked.lastError || 'unknown error'}`,
      'PROVIDER_ERROR',
    );
  }
  return { integration: checked, health, ...(webhookUrl ? { webhookUrl } : {}) };
}

export async function disconnectIntegrationByProvider(workspaceId, actor, providerKey) {
  const { provider } = parseProviderKey(providerKey);
  const existing = await findIntegrationByProvider(workspaceId, provider);
  if (!existing) throw ApiError.notFound(`No ${provider} integration configured`, 'NOT_FOUND');
  return disconnectIntegration(workspaceId, actor, String(existing._id));
}

/** Honest health (§12.2): the stored last-check result, never a cached
 * 'connected' invented here; a missing integration reports
 * 'not_connected'. Re-running a check is POST /:id/health-check. */
export async function healthIntegrationByProvider(workspaceId, providerKey) {
  const { provider } = parseProviderKey(providerKey);
  const existing = await findIntegrationByProvider(workspaceId, provider);
  if (!existing) {
    return {
      status: 'not_connected',
      lastSyncAt: null,
      lastError: null,
      detail: 'Integration not configured',
    };
  }
  return {
    status: existing.status,
    lastSyncAt: existing.lastSyncAt ?? null,
    lastError: existing.lastError ?? null,
    detail: null,
  };
}

/**
 * Provider-keyed sync (§12.2): enqueues an `integration.sync` job and
 * returns `{ job }` (202). Requires a connected integration; providers
 * without a sync implementation answer 501 before any job is created.
 */
export async function syncIntegrationByProvider(workspaceId, actor, providerKey, kind = null) {
  const { provider } = parseProviderKey(providerKey);
  if (provider !== 'whatsapp' && provider !== 'carrier') {
    throw ApiError.notImplemented(`${provider} sync is not implemented yet (Phase 4)`);
  }
  const existing = await findIntegrationByProvider(workspaceId, provider);
  if (!existing) {
    throw ApiError.unprocessable(`No ${provider} integration configured`, 'UNPROCESSABLE', [
      { field: 'provider', message: `Connect ${provider} first` },
    ]);
  }
  if (existing.status !== 'connected') {
    throw ApiError.unprocessable(
      `${provider} integration is not connected (status: ${existing.status}) — run a health check first`,
      'UNPROCESSABLE',
      [{ field: 'provider', message: 'Integration not connected' }],
    );
  }
  // Sendit districts sync: kind=districts refreshes the district/rate
  // list (weekly in the official plugin); the default carrier sync
  // pulls tracking state for open shipments.
  if (provider === 'carrier' && kind === 'districts' && (existing.config?.carrierCode || 'mock') === 'sendit') {
    return enqueueSenditDistrictsSync(workspaceId, actor);
  }
  const job = await enqueue(
    'integration.sync',
    { workspaceId, provider, kind: kind || null },
    { workspaceId, attempts: 3, idempotencyKey: `sync:${provider}` },
  );
  await writeAudit({
    workspaceId,
    actor,
    action: 'integration.sync_started',
    entityType: 'Integration',
    entityId: String(existing._id),
    after: { provider, jobId: String(job._id) },
  });
  return { job: publicJob(job) };
}

function integrationLogMessage(row) {
  const a = row.after || {};
  switch (row.action) {
    case 'integration.connected':
      return `Connected via ${a.adapter || 'unknown'} adapter${a.detail ? ` — ${a.detail}` : ''}`;
    case 'integration.health_check_failed':
      return `Health check failed: ${a.error || 'unknown error'}`;
    case 'integration.created':
      return row.entityType === 'Carrier'
        ? `Carrier "${a.name || '?'}" configured (${a.code || '?'})`
        : `Integration created (${a.provider || '?'}, adapter ${a.adapter || '?'})`;
    case 'integration.updated':
      return `Integration updated${a.credentialsChanged ? ' (credentials replaced)' : ''}`;
    case 'integration.disconnected':
      return 'Disconnected — credentials deleted';
    case 'integration.sync_started':
      return 'Sync started';
    case 'sendit.districts_sync_started':
      return 'Sendit districts sync started';
    case 'sendit.test_parcel_created':
      return `Sendit test parcel created (code ${a.code || '?'}) — 1 MAD, not for pickup`;
    case 'whatsapp.template_created':
      return `Template "${a.name || '?'}" submitted (${a.language || ''}, ${a.category || ''})`;
    case 'whatsapp.message_sent':
      return `Template "${a.template || '?'}" queued`;
    case 'shipment.created':
      return `Shipment created — tracking ${a.trackingNumber || '?'}`;
    case 'shipment.cancelled':
      return `Shipment cancelled${a.reason ? `: ${a.reason}` : ''}`;
    case 'shipment.synced':
      return `Tracking synced — status ${a.status || '?'}`;
    default:
      return row.action;
  }
}

/**
 * Per-provider log (§12.2 GET /:provider/logs): audit-log rows for the
 * provider — integration lifecycle events, WhatsApp sends/templates,
 * carrier shipment events. No secrets, no message bodies.
 */
export async function listIntegrationLogs(workspaceId, providerKey, query = {}) {
  const { provider } = parseProviderKey(providerKey);
  const { page, limit, skip } = parsePagination(query);
  const or = [{ entityType: 'Integration', 'after.provider': provider }];
  if (provider === 'whatsapp') or.push({ action: { $regex: '^whatsapp\\.' } });
  if (provider === 'carrier') or.push({ entityType: { $in: ['Shipment', 'Carrier'] } });
  const filter = { workspaceId, $or: or };
  const [items, total] = await Promise.all([
    AuditLog.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    AuditLog.countDocuments(filter),
  ]);
  return {
    logs: items.map((row) => ({
      id: String(row._id),
      event: row.action,
      status: /failed|error/.test(row.action) ? 'error' : 'info',
      message: integrationLogMessage(row),
      actorName: row.actorName || null,
      createdAt: row.createdAt,
    })),
    meta: buildMeta({ page, limit, total }),
  };
}

export default {
  publicIntegration,
  createIntegration,
  listIntegrations,
  getIntegration,
  updateIntegration,
  healthCheckIntegration,
  disconnectIntegration,
  getWhatsAppAdapterForWorkspace,
  findWhatsAppIntegrationByPhoneNumberId,
  listWhatsAppAppSecrets,
  listCarrierWebhookSecrets,
  listSenditWebhookTokens,
  enqueueSenditDistrictsSync,
  parseProviderKey,
  connectIntegrationByProvider,
  disconnectIntegrationByProvider,
  healthIntegrationByProvider,
  syncIntegrationByProvider,
  listIntegrationLogs,
};
