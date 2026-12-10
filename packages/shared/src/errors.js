// Shared error codes + ApiError (framework-free; used by server and client).
// Codes are the stable contract from docs/API_DOCUMENTATION.md §3.
// Clients must key off `code`, never off `message` text.

export const ERROR_CODES = Object.freeze({
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  WORKSPACE_REQUIRED: 'WORKSPACE_REQUIRED',
  UNAUTHENTICATED: 'UNAUTHENTICATED',
  FORBIDDEN: 'FORBIDDEN',
  CSRF_ERROR: 'CSRF_ERROR',
  NOT_FOUND: 'NOT_FOUND',
  CONFLICT: 'CONFLICT',
  INVALID_TRANSITION: 'INVALID_TRANSITION',
  INSUFFICIENT_STOCK: 'INSUFFICIENT_STOCK',
  UNPROCESSABLE: 'UNPROCESSABLE',
  RATE_LIMITED: 'RATE_LIMITED',
  SUBSCRIPTION_LIMIT: 'SUBSCRIPTION_LIMIT',
  AI_LIMIT_EXCEEDED: 'AI_LIMIT_EXCEEDED',
  AI_DISABLED: 'AI_DISABLED',
  CONSENT_REQUIRED: 'CONSENT_REQUIRED',
  SESSION_REVOKED: 'SESSION_REVOKED',
  NOT_IMPLEMENTED: 'NOT_IMPLEMENTED',
  PROVIDER_ERROR: 'PROVIDER_ERROR',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
});

export class ApiError extends Error {
  constructor(status, message, code = ERROR_CODES.INTERNAL_ERROR, details = undefined) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }

  static badRequest(message, code = ERROR_CODES.VALIDATION_ERROR, details) {
    return new ApiError(400, message, code, details);
  }

  static unauthorized(message = 'Authentication required', code = ERROR_CODES.UNAUTHENTICATED) {
    return new ApiError(401, message, code);
  }

  static forbidden(message = 'Forbidden', code = ERROR_CODES.FORBIDDEN) {
    return new ApiError(403, message, code);
  }

  static notFound(message = 'Not found', code = ERROR_CODES.NOT_FOUND) {
    return new ApiError(404, message, code);
  }

  static conflict(message, code = ERROR_CODES.CONFLICT, details) {
    return new ApiError(409, message, code, details);
  }

  static unprocessable(message, code = ERROR_CODES.UNPROCESSABLE, details) {
    return new ApiError(422, message, code, details);
  }

  static notImplemented(message, code = ERROR_CODES.NOT_IMPLEMENTED) {
    return new ApiError(501, message, code);
  }

  static rateLimited(message = 'Too many requests', code = ERROR_CODES.RATE_LIMITED) {
    return new ApiError(429, message, code);
  }

  // Phase 6 §6.6 — plan limit reached (orders, seats, AI, WhatsApp,
  // stores). 403 with the documented SUBSCRIPTION_LIMIT code; the
  // message names the limit and the plan so the client can show the
  // upgrade path. Details carry limit/plan/usage for the UI.
  static subscriptionLimit(message, details) {
    return new ApiError(403, message, ERROR_CODES.SUBSCRIPTION_LIMIT, details);
  }
}

export default ApiError;
