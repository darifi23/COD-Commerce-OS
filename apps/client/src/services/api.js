import { getCookie } from '../lib/utils'

// API client for COD Commerce OS.
//
// Contract (docs/API_DOCUMENTATION.md):
// - Base URL: VITE_API_URL (full URL incl. /api/v1) or '/api/v1'.
//   STAGING CONTRACT: the deployed frontend talks to the API SAME-ORIGIN
//   via /api/v1. In production (Vercel) /api/* is rewritten to the Railway
//   backend by apps/client/vercel.json, so the auth cookies (cco_token /
//   cco_refresh) are FIRST-PARTY — this is what makes login survive on
//   browsers that block third-party cookies (e.g. Brave). That only works
//   if VITE_API_URL is the relative value `/api/v1` in the Vercel project
//   settings (cod-commerce-os-staging) — an absolute Railway URL there
//   bypasses the rewrite and the cookies go back to being cross-site.
//   In local dev Vite proxies /api to the local server (vite.config.js).
//   An absolute VITE_API_URL is only for non-Vercel deploys that serve
//   the API same-origin some other way (or accept cross-site cookies).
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
//
// - Global 401 handling: when a non-auth request still answers 401 after
//   the refresh attempt (or the refresh itself is gone), the session is
//   dead — the client dispatches UNAUTHORIZED_EVENT ('cco:unauthorized')
//   on window. AuthContext listens and clears user + workspaces, and the
//   route guard then sends the user to /login. This is what stops the app
//   showing a logged-in shell whose data calls all 401. The event is
//   NEVER dispatched for /auth/* paths: a wrong password on login must
//   not log the user out or redirect-loop, and a 401 from the /auth/me
//   bootstrap simply means "not logged in".

const BASE_URL = import.meta.env.VITE_API_URL || '/api/v1'

/** Dispatched on window when the session is dead (see header comment). */
export const UNAUTHORIZED_EVENT = 'cco:unauthorized'

function notifyUnauthorized(path) {
  // Auth calls never count as "session died": login with a wrong
  // password, and the /auth/me bootstrap, both legitimately 401.
  if (path.startsWith('/auth/')) return
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(UNAUTHORIZED_EVENT))
  }
}

// Current UI locale for the Accept-Language header, so a future
// server-side localisation (errors, emails) can honour the user's
// language. Read from the same localStorage cache LanguageContext writes.
function currentLocale() {
  try {
    const stored = localStorage.getItem('cco.locale')
    return ['en', 'fr', 'ar'].includes(stored) ? stored : null
  } catch {
    return null
  }
}

function languageHeaders() {
  const locale = currentLocale()
  return locale ? { 'Accept-Language': locale } : {}
}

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
      const res = await fetch(`${BASE_URL}/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
        headers: languageHeaders(),
      })
      if (!res.ok) {
        const err = new ApiError('Session refresh failed', res.status, await res.text().then(parseBody))
        err.code = err.code || 'SESSION_REFRESH_FAILED'
        throw err
      }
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
      ...languageHeaders(),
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
    if (res.status === 401) {
      // Final answer is still 401 after the refresh attempt (or there
      // was no refresh attempt because this is a retried request): the
      // session is dead. Tell AuthContext so the shell stops pretending
      // the user is logged in. Auth paths are excluded in
      // notifyUnauthorized; the retried request dispatches at most once
      // because the outer call returns the inner call's result/throw.
      notifyUnauthorized(path)
    }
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
    const doFetch = () =>
      fetch(`${BASE_URL}${path}`, {
        method: 'POST',
        credentials: 'include',
        headers: { ...(wsId ? { 'x-workspace-id': wsId } : {}), ...languageHeaders() },
        body: formData,
        signal,
      })
    let res = await doFetch()
    if (res.status === 401 && !path.startsWith('/auth/')) {
      // Same refresh-once-then-report rule as request(): uploads
      // (CSV import) must not silently fail on an expired access token.
      try {
        await doRefresh()
        res = await doFetch()
      } catch {
        // Refresh failed — fall through and report the original 401.
      }
    }
    const data = parseBody(await res.text())
    if (!res.ok) {
      if (res.status === 401) notifyUnauthorized(path)
      throw new ApiError(envelopeMessage(data, res.status), res.status, data)
    }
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
    const doFetch = () =>
      fetch(`${BASE_URL}${path}`, {
        method: 'GET',
        credentials: 'include',
        headers: { ...(wsId ? { 'x-workspace-id': wsId } : {}), ...languageHeaders() },
        signal,
      })
    let res = await doFetch()
    if (res.status === 401 && !path.startsWith('/auth/')) {
      // Same refresh-once-then-report rule as request(): exports must
      // not silently fail on an expired access token.
      try {
        await doRefresh()
        res = await doFetch()
      } catch {
        // Refresh failed — fall through and report the original 401.
      }
    }
    if (!res.ok) {
      if (res.status === 401) notifyUnauthorized(path)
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
      const err = new ApiError(envelope.error?.message || 'Request failed', 400, envelope)
      err.code = err.code || 'REQUEST_FAILED'
      throw err
    }
    return envelope.data ?? null
  }
  return envelope
}

export default api
