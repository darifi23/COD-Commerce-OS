import { clsx } from 'clsx'
import { twMerge } from 'tailwind-merge'

export function cn(...inputs) {
  return twMerge(clsx(inputs))
}

/** Format an integer-minor-units money value (e.g. 24900 → "249,00 MAD"). */
export function formatMoneyMinor(minor, currency = 'MAD', locale = 'fr-MA') {
  const n = Number(minor)
  if (!Number.isFinite(n)) return '—'
  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(n / 100)
  } catch {
    return `${(n / 100).toFixed(2)} ${currency}`
  }
}

/** Format a date in the workspace timezone (default Africa/Casablanca). */
export function formatDate(value, { locale = 'en-GB', timeZone = 'Africa/Casablanca', ...options } = {}) {
  if (!value) return '—'
  const d = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(d.getTime())) return '—'
  return new Intl.DateTimeFormat(locale, {
    timeZone,
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    ...options,
  }).format(d)
}

export function formatDateTime(value, opts) {
  return formatDate(value, { hour: '2-digit', minute: '2-digit', ...opts })
}

/** Read a cookie value by name (used for the legacy X-CSRF-Token header; the server checks Origin/Referer instead — see services/api.js). */
export function getCookie(name) {
  if (typeof document === 'undefined') return null
  const match = document.cookie.match(new RegExp(`(?:^|; )${name.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')}=([^;]*)`))
  return match ? decodeURIComponent(match[1]) : null
}

/** Extract a human-readable message from an ApiError / envelope error. */
export function apiErrorMessage(error, fallback = 'Something went wrong') {
  if (!error) return fallback
  const data = error.data
  if (data && typeof data === 'object' && data.error?.message) return data.error.message
  if (typeof error.message === 'string' && error.message) return error.message
  return fallback
}
