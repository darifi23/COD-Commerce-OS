import { clsx } from 'clsx'
import { twMerge } from 'tailwind-merge'
import { formatMinor } from '@cod-commerce-os/shared/money'

export function cn(...inputs) {
  return twMerge(clsx(inputs))
}

/** UI locale → Intl locale used for money display (MAD). */
export function moneyLocale(locale) {
  if (locale === 'ar') return 'ar-MA'
  if (locale === 'fr') return 'fr-MA'
  return 'en-MA'
}

/**
 * Format an integer-minor-units money value via the shared `formatMinor`
 * (packages/shared/src/money.js). Non-integer / missing values render as '—'
 * instead of throwing — list pages must never crash on a bad value.
 */
export function formatMoney(minor, currency = 'MAD', locale = 'en') {
  const n = Number(minor)
  if (!Number.isInteger(n)) return '—'
  try {
    return formatMinor(n, currency, moneyLocale(locale))
  } catch {
    return `${(n / 100).toFixed(2)} ${currency}`
  }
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

/** Display name for a customer or customerSnapshot (serializer shape:
 *  `fullName`, else `name`, else `firstName` + `lastName`). */
export function customerDisplayName(customer) {
  if (!customer) return '—'
  if (customer.fullName) return customer.fullName
  if (customer.name) return customer.name
  return [customer.firstName, customer.lastName].filter(Boolean).join(' ') || '—'
}

/** Display label for an order line: snapshotted attributes (colour/size),
 *  else the snapshot name. */
export function orderItemLabel(item) {
  if (!item) return '—'
  const attrs = item.attributesSnapshot || item.attributes || {}
  const label = [attrs.colour, attrs.size].filter(Boolean).join(' / ')
  return label || item.name || item.sku || '—'
}
export function apiErrorMessage(error, fallback = 'Something went wrong') {
  if (!error) return fallback
  const data = error.data
  if (data && typeof data === 'object' && data.error?.message) return data.error.message
  if (typeof error.message === 'string' && error.message) return error.message
  return fallback
}
