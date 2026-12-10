// Centralised error handler — registered last in app.js.
// Every error leaves as the documented envelope; no stack traces, internal
// paths, or database errors leak to clients in production (or in test — the
// stack is only ever written to the server log).
import { ApiError } from '../../../../packages/shared/src/errors.js';
import { sendError } from '../../../../packages/shared/src/response.js';
import { env } from '../config/env.js';
import logger from '../utils/logger.js';

export function errorHandler(err, req, res, _next) {
  if (res.headersSent) return;

  // Mongoose validation errors → 400 VALIDATION_ERROR
  if (err?.name === 'ValidationError') {
    const details = Object.values(err.errors || {}).map((e) => ({
      field: e.path || 'unknown',
      message: e.message,
    }));
    return sendError(res, 400, 'Validation failed', 'VALIDATION_ERROR', details);
  }
  // Bad ObjectId in a param / query → 400
  if (err?.name === 'CastError') {
    return sendError(res, 400, 'Invalid id', 'VALIDATION_ERROR', [
      { field: err.path || 'id', message: `Invalid id: ${err.value}` },
    ]);
  }
  // Duplicate unique index → 409 CONFLICT
  if (err?.code === 11000) {
    // Compound indexes are keyed { workspaceId, <distinguishing field> }:
    // name the LAST key (phone, orderNumber, …), not the first — the
    // first is always workspaceId and the message "a record with this
    // workspaceId already exists" misled every reader.
    const keys = Object.keys(err.keyPattern || {});
    const field = keys[keys.length - 1] || 'unique field';
    // Server-side only: the conflicting key identifies the index; never
    // sent to the client (the envelope keeps the generic message).
    logger.error('Duplicate key error', {
      path: req.path,
      keyPattern: err.keyPattern,
      keyValue: err.keyValue,
    });
    return sendError(res, 409, `A record with this ${field} already exists`, 'CONFLICT', [
      { field, message: 'Duplicate value' },
    ]);
  }
  // CORS rejection (a disallowed Origin) → 403, never 500.
  if (typeof err?.message === 'string' && err.message.startsWith('CORS:')) {
    return sendError(res, 403, 'Origin not allowed', 'FORBIDDEN');
  }
  // Zod errors that escaped validate() → 400
  if (err?.name === 'ZodError') {
    const details = (err.issues || []).map((i) => ({
      field: i.path.length ? i.path.join('.') : 'body',
      message: i.message,
    }));
    return sendError(res, 400, 'Validation failed', 'VALIDATION_ERROR', details);
  }

  const status = err instanceof ApiError && Number.isInteger(err.status) ? err.status : 500;
  const code = err instanceof ApiError ? err.code || 'INTERNAL_ERROR' : 'INTERNAL_ERROR';
  const message = status >= 500 ? 'Internal server error' : err.message || 'Error';

  if (status >= 500) {
    logger.error('Unhandled error', {
      message: err?.message,
      stack: env.NODE_ENV === 'production' ? undefined : err?.stack,
      path: req.path,
      method: req.method,
    });
  }

  const details = err instanceof ApiError ? err.details : undefined;
  return sendError(res, status, message, code, details);
}

export function notFoundHandler(req, res) {
  return sendError(res, 404, `Route not found: ${req.method} ${req.originalUrl}`, 'NOT_FOUND');
}

export default errorHandler;
