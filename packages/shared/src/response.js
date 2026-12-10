// Consistent API envelope — docs/API_DOCUMENTATION.md §1.4 / SYSTEM_ARCHITECTURE.md §8.1.
// Success: { success: true, data, meta, error: null }
// Error:   { success: false, data: null, meta: null, error: { code, message, details } }
// `meta` is null when unused; for lists it is { page, limit, total, totalPages, hasNext, hasPrev }.

export function sendSuccess(res, data, status = 200, meta = undefined) {
  const body = { success: true, data: data ?? null, meta: meta ?? null, error: null };
  return res.status(status).json(body);
}

export function sendError(res, status, message, code = 'INTERNAL_ERROR', details = undefined) {
  const body = {
    success: false,
    data: null,
    meta: null,
    error: { code, message, ...(details !== undefined ? { details } : {}) },
  };
  return res.status(status).json(body);
}

export default { sendSuccess, sendError };
