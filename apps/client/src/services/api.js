import { getCookie } from '../lib/utils'

// API client for COD Commerce OS.
//
// Contract (docs/API_DOCUMENTATION.md):
// - Base URL: VITE_API_URL (full URL incl. /api/v1) or '/api/v1' in dev,
//   where Vite proxies /api to the local server.
// - Auth: JWT in an HTTP-only cookie (cco_token) + rotating refresh cookie
//   (cco_refresh). No token is ever stored in localStorage.
// - Envelope: success { success: true, data, meta } /
//   error { success: false, data: null, error: { code, message, details } }.
// - Tenant scope: every workspace-scoped request sends x-workspace-id.
//   The client never invents a workspace id; WorkspaceContext sets it.
// - CSRF: the server checks the Origin/Referer of cookie-authenticated
//   mutations against CLIENT_URL (docs/API_DOCUMENTATION.md §1.3, SECURITY.md).
//   There is no double-submit token in Phase 1: the server never sets a
//   `cco_csrf` cookie. The X-CSRF-Token header below is only sent if such a
//   cookie ever exists (e.g. a future phase), and the server ignores it —
//   sending it can never break the Origin check.

const BASE_URL = import.meta.env.VITE_API_URL || '/api/v1'

let currentWorkspaceId = null
try {
  currentWorkspaceId = localStorage.getItem('cco.workspaceId')
} catch {
  // Storage unavailable — workspace id is set by WorkspaceContext instead.
}

/** Called by WorkspaceContext whenever the active workspace changes. */
export function setWorkspaceId(id) {
  currentWorkspaceId = id || null
  try {
    if (id) localStorage.setItem('cco.workspaceId', id)
    else localStorage.removeItem('cco.workspaceId')
  } catch {
    // Non-fatal.
  }
}

export function getWorkspaceId() {
  return currentWorkspaceId
}

export class ApiError extends Error {
  constructor(message, status, data) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.data = data
    // Stable machine-readable code from the error envelope, e.g. VALIDATION_ERROR.
    this.code = data?.error?.code || null
    this.details = data?.error?.details || []
  }
}

function parseBody(text) {
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

function envelopeMessage(data, status) {
  if (data && typeof data === 'object') {
    if (data.error?.message) return data.error.message
    if (typeof data.message === 'string') return data.message
  }
  return `Request failed (${status})`
}

let refreshPromise = null

async function doRefresh() {
  if (!refreshPromise) {
    refreshPromise = (async () => {
      const res = await fetch(`${BASE_URL}/auth/refresh`, { method: 'POST', credentials: 'include' })
      if (!res.ok) throw new ApiError('Session refresh failed', res.status, await res.text().then(parseBody))
      return true
    })().finally(() => {
      refreshPromise = null
    })
  }
  return refreshPromise
}

async function request(path, { method = 'GET', body, headers = {}, signal, workspaceId, _retried = false } = {}) {
  const isMutation = method !== 'GET' && method !== 'HEAD'
  const csrf = isMutation ? getCookie('cco_csrf') : null
  const wsId = workspaceId !== undefined ? workspaceId : currentWorkspaceId

  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    credentials: 'include', // HTTP-only cookie auth — never localStorage tokens
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(wsId ? { 'x-workspace-id': wsId } : {}),
      ...(csrf ? { 'X-CSRF-Token': csrf } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal,
  })

  const data = parseBody(await res.text())

  if (res.status === 401 && !_retried && !path.startsWith('/auth/')) {
    // Short-lived access token (15 min) — try the rotating refresh cookie once.
    try {
      await doRefresh()
      return request(path, { method, body, headers, signal, workspaceId, _retried: true })
    } catch {
      // Refresh failed: fall through and report the original 401.
    }
  }

  if (!res.ok) {
    throw new ApiError(envelopeMessage(data, res.status), res.status, data)
  }
  return data
}

export const api = {
  get: (path, opts) => request(path, { ...opts, method: 'GET' }),
  post: (path, body, opts) => request(path, { ...opts, method: 'POST', body }),
  put: (path, body, opts) => request(path, { ...opts, method: 'PUT', body }),
  patch: (path, body, opts) => request(path, { ...opts, method: 'PATCH', body }),
  delete: (path, opts) => request(path, { ...opts, method: 'DELETE' }),

  /** Multipart upload. No JSON content-type; workspace header still sent. */
  upload: async (path, formData, { signal, workspaceId } = {}) => {
    const wsId = workspaceId !== undefined ? workspaceId : currentWorkspaceId
    const res = await fetch(`${BASE_URL}${path}`, {
      method: 'POST',
      credentials: 'include',
      headers: wsId ? { 'x-workspace-id': wsId } : {},
      body: formData,
      signal,
    })
    const data = parseBody(await res.text())
    if (!res.ok) throw new ApiError(envelopeMessage(data, res.status), res.status, data)
    return data
  },

  /**
   * File download (CSV export, import template, customer export).
   * Returns { blob, filename } — the caller triggers the browser download.
   * The server answers with the file bytes, not a JSON envelope, so this
   * does not go through the JSON `request` path.
   */
  download: async (path, { signal, workspaceId } = {}) => {
    const wsId = workspaceId !== undefined ? workspaceId : currentWorkspaceId
    const res = await fetch(`${BASE_URL}${path}`, {
      method: 'GET',
      credentials: 'include',
      headers: wsId ? { 'x-workspace-id': wsId } : {},
      signal,
    })
    if (!res.ok) {
      const data = parseBody(await res.text())
      throw new ApiError(envelopeMessage(data, res.status), res.status, data)
    }
    const blob = await res.blob()
    const disposition = res.headers.get('content-disposition') || ''
    const filenameMatch = /filename\*?=(?:UTF-8''|")?([^";\n]+)/i.exec(disposition)
    const filename = filenameMatch ? decodeURIComponent(filenameMatch[1].replace(/"/g, '')) : null
    return { blob, filename }
  },
}

/** Unwrap a success envelope: returns `data` (or null). Throws ApiError otherwise. */
export function unwrap(envelope) {
  if (envelope && typeof envelope === 'object' && 'success' in envelope) {
    if (envelope.success === false) {
      throw new ApiError(envelope.error?.message || 'Request failed', 400, envelope)
    }
    return envelope.data ?? null
  }
  return envelope
}

export default api
