// Audit-log writer — called by services, never by routes directly.
// Never throws: a failed audit write must not roll back the operation
// it records (it is logged server-side instead).
import AuditLog from '../models/AuditLog.js';
import logger from './logger.js';

export async function writeAudit({
  workspaceId = null,
  actor = null,
  action,
  entityType,
  entityId,
  before = undefined,
  after = undefined,
  ip = '',
  userAgent = '',
}) {
  try {
    await AuditLog.create({
      workspaceId: workspaceId || null,
      actorId: actor ? actor.id : null,
      actorName: actor ? actor.name || '' : '',
      actorEmail: actor ? actor.email || '' : '',
      action,
      entityType,
      entityId: String(entityId),
      before: before ?? {},
      after: after ?? {},
      ip: ip || '',
      userAgent: userAgent || '',
    });
  } catch (err) {
    logger.error('Failed to write audit log', { action, entityType, message: err.message });
  }
}

export function auditMeta(req) {
  return {
    ip: req.ip || req.headers['x-forwarded-for'] || '',
    userAgent: req.headers['user-agent'] || '',
  };
}

export default { writeAudit, auditMeta };
