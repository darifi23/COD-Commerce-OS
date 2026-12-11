import { clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { formatMinor } from '@cod-commerce-os/shared/money';

export function cn(...inputs) {
  return twMerge(clsx(inputs));
}

/** UI locale → Intl locale used for money display (MAD). */
export function moneyLocale(locale) {
  if (locale === 'ar') return 'ar-MA';
  if (locale === 'fr') return 'fr-MA';
  return 'en-MA';
}

/**
 * Format an integer-minor-units money value via the shared `formatMinor`
 * (packages/shared/src/money.js). Non-integer / missing values render as '—'
 * instead of throwing — list pages must never crash on a bad value.
 *
 * DIAG-29: negatives render with the minus sign AFTER the currency code
 * ("MAD -210.00", not "-MAD 210.00") in currency-first locales, and a
 * negative zero (-0 minor units) is normalised to plain zero ("MAD 0.00",
 * never "-MAD 0.00"). Currency-last locales (fr-MA, ar-MA) already put the
 * sign before the number ("-210,00 MAD"), which is locale-correct and is
 * kept as-is. The sign is placed with Intl formatToParts so the rest of
 * the formatting stays locale-driven.
 */
export function formatMoney(minor, currency = 'MAD', locale = 'en') {
  const n = Number(minor);
  if (!Number.isInteger(n)) return '—';
  // Normalise -0 to 0: a zero discount must never render as negative zero.
  const value = n === 0 ? 0 : n;
  try {
    return formatMinorSigned(value, currency, moneyLocale(locale));
  } catch {
    return `${(value / 100).toFixed(2)} ${currency}`;
  }
}

// Format `minor` with the minus sign placed after the currency code when
// the currency comes first (en-MA: "MAD -210.00"), or at the front when
// the currency comes last (fr-MA: "-210,00 MAD").
function formatMinorSigned(minor, currency, intlLocale) {
  if (minor >= 0) return formatMinor(minor, currency, intlLocale);
  const absParts = new Intl.NumberFormat(intlLocale, { style: 'currency', currency }).formatToParts(
    Math.abs(minor) / 100,
  );
  const currencyIndex = absParts.findIndex((p) => p.type === 'currency');
  const currencyFirst =
    currencyIndex === 0 ||
    absParts.slice(0, currencyIndex).every((p) => p.type === 'literal' && p.value.trim() === '');
  if (currencyFirst) {
    // Insert '-' right after the currency symbol and its following space.
    let insertAt = currencyIndex + 1;
    if (absParts[insertAt]?.type === 'literal') insertAt += 1;
    return [...absParts.slice(0, insertAt), { type: 'minusSign', value: '-' }, ...absParts.slice(insertAt)]
      .map((p) => p.value)
      .join('');
  }
  return `-${absParts.map((p) => p.value).join('')}`;
}

/**
 * Convert a MAD amount typed by a user (e.g. 249, 249.5, "249,50") to
 * integer centimes for the API. Returns `null` when the value is not a
 * finite, non-negative number. Rounding is half-up at the centime
 * (Math.round on the scaled value), matching the server's integer-centime
 * money model — money is never sent to the API as a float.
 */
export function madToMinor(value) {
  if (value === '' || value === null || value === undefined) return null;
  const normalised = String(value).trim().replace(',', '.');
  const n = Number(normalised);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 100);
}

/** Integer centimes → a "249.50" string for pre-filling a MAD amount input. */
export function minorToMad(minor) {
  const n = Number(minor);
  if (!Number.isInteger(n)) return '';
  return (n / 100).toFixed(2);
}

/** Format an integer-minor-units money value (e.g. 24900 → "249,00 MAD"). */
export function formatMoneyMinor(minor, currency = 'MAD', locale = 'fr-MA') {
  const n = Number(minor);
  if (!Number.isFinite(n)) return '—';
  // DIAG-29: normalise -0 to 0, and place the minus sign locale-correctly
  // (same rule as formatMoney — see formatMinorSigned above).
  const value = n === 0 ? 0 : n;
  try {
    if (value < 0) return formatMinorSigned(value, currency, locale);
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(value / 100);
  } catch {
    return `${(value / 100).toFixed(2)} ${currency}`;
  }
}

/**
 * DIAG-18: one date-locale helper for the whole client. The UI locale maps
 * to the Intl date locale once, here — the copy-pasted
 * `locale === 'ar' ? 'ar-MA' : locale === 'fr' ? 'fr-FR' : 'en-GB'`
 * ternary lived in 10 places across 7 files. Decision: fr-MA (not fr-FR),
 * matching `moneyLocale` — one Moroccan locale for money and dates alike.
 */
export function dateLocale(locale) {
  if (locale === 'ar') return 'ar-MA';
  if (locale === 'fr') return 'fr-MA';
  return 'en-GB';
}

/**
 * DIAG-19: one percent formatter. `value` is a ratio (0.125 → "12.5%");
 * non-finite values render as '—' instead of "NaN%". Replaces the
 * inlined `(x * 100).toFixed(1) + '%'` that lived in 13 places.
 */
export function formatPercent(value, digits = 1) {
  if (value === null || value === undefined || value === '') return '—';
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return `${(n * 100).toFixed(digits)}%`;
}

/** Format a date in the workspace timezone (default Africa/Casablanca). */
export function formatDate(value, { locale = 'en-GB', timeZone = 'Africa/Casablanca', ...options } = {}) {
  if (!value) return '—';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat(locale, {
    timeZone,
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    ...options,
  }).format(d);
}

export function formatDateTime(value, opts) {
  return formatDate(value, { hour: '2-digit', minute: '2-digit', ...opts });
}

/** Read a cookie value by name (used for the legacy X-CSRF-Token header; the server checks Origin/Referer instead — see services/api.js). */
export function getCookie(name) {
  if (typeof document === 'undefined') return null;
  const match = document.cookie.match(
    new RegExp(`(?:^|; )${name.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')}=([^;]*)`),
  );
  return match ? decodeURIComponent(match[1]) : null;
}

/** Display name for a customer or customerSnapshot (serializer shape:
 *  `fullName`, else `name`, else `firstName` + `lastName`). */
export function customerDisplayName(customer) {
  if (!customer) return '—';
  if (customer.fullName) return customer.fullName;
  if (customer.name) return customer.name;
  return [customer.firstName, customer.lastName].filter(Boolean).join(' ') || '—';
}

/** Display label for an order line: snapshotted attributes (colour/size),
 *  else the snapshot name. */
export function orderItemLabel(item) {
  if (!item) return '—';
  const attrs = item.attributesSnapshot || item.attributes || {};
  const label = [attrs.colour, attrs.size].filter(Boolean).join(' / ');
  return label || item.name || item.sku || '—';
}
export function apiErrorMessage(error, fallback = 'Something went wrong') {
  if (!error) return fallback;
  const data = error.data;
  if (data && typeof data === 'object' && data.error?.message) return data.error.message;
  if (typeof error.message === 'string' && error.message) return error.message;
  return fallback;
}
