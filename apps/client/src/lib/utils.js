import { clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { formatMinor } from '@cod-commerce-os/shared/money';
import enDict from '../i18n/en.js';
import frDict from '../i18n/fr.js';
import arDict from '../i18n/ar.js';

const DICTIONARIES = { en: enDict, fr: frDict, ar: arDict };

/** Current UI locale from the LanguageContext localStorage cache. */
export function currentUiLocale() {
  try {
    const stored = localStorage.getItem('cco.locale');
    if (DICTIONARIES[stored]) return stored;
  } catch {
    // Storage unavailable — fall through to the default.
  }
  return 'fr';
}

function dictLookup(dict, key) {
  return key.split('.').reduce((obj, part) => (obj && typeof obj === 'object' ? obj[part] : undefined), dict);
}

/** Translated string for `key` in the current UI locale (non-React code). */
export function translate(key, vars) {
  const locale = currentUiLocale();
  const value = dictLookup(DICTIONARIES[locale], key) ?? dictLookup(enDict, key);
  if (typeof value !== 'string') return dictLookup(DICTIONARIES[locale], 'common.notAvailable') ?? 'Not available';
  if (!vars) return value;
  return value.replace(/\{(\w+)\}/g, (_, name) => (vars[name] !== undefined ? String(vars[name]) : `{${name}}`));
}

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
export function formatPercent(value, digits = 1, locale = currentUiLocale()) {
  if (value === null || value === undefined || value === '') return '—';
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  try {
    // Locale-aware: fr-MA "12,5 %", ar-MA "٪12.5"-style via Intl, en "12.5%".
    const formatted = new Intl.NumberFormat(dateLocale(locale), {
      style: 'percent',
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(n);
    // ar-MA keeps Western digits (Moroccan convention) but the percent
    // sign should be the Arabic ٪, which some ICU builds render as %.
    return locale === 'ar' ? formatted.replace('%', '٪') : formatted;
  } catch {
    return `${(n * 100).toFixed(digits)}%`;
  }
}

/** Grouped count/number for the UI locale (fr-MA "10 000", ar-MA, en-GB). */
export function formatNumber(value, locale = currentUiLocale(), options = {}) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  try {
    return new Intl.NumberFormat(dateLocale(locale), options).format(n);
  } catch {
    return String(n);
  }
}

/** Format a date in the workspace timezone (default Africa/Casablanca). */
export function formatDate(value, { locale = 'en-GB', timeZone = 'Africa/Casablanca', ...options } = {}) {
  if (!value) return '—';
  // Bare UI locales ('ar'/'fr'/'en') map to the Moroccan Intl locales, so
  // Arabic months are ar-MA (دجنبر, not ديسمبر) at every call site.
  const intlLocale = ['en', 'fr', 'ar'].includes(locale) ? dateLocale(locale) : locale;
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat(intlLocale, {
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
// Detail fields worth naming in a validation message, mapped to their
// translated form labels. Unknown fields are named as-is (they are field
// identifiers, not prose) so the detail stays usable in every language.
const DETAIL_FIELD_LABEL_KEYS = {
  email: 'auth.email',
  name: 'auth.name',
  password: 'auth.password',
  currentPassword: 'auth.password',
  newPassword: 'auth.newPassword',
  workspaceName: 'auth.workspaceName',
  currency: 'auth.currency',
  timezone: 'auth.timezone',
  locale: 'auth.language',
  language: 'auth.language',
  phone: 'customers.phone',
  sku: 'products.sku',
};

function validationDetailSuffix(error, locale) {
  const details = error?.details || error?.data?.error?.details || [];
  if (!Array.isArray(details) || details.length === 0) return '';
  if (locale === 'en') {
    // English UI may keep the server's own detail messages.
    const messages = details.map((d) => d?.message).filter(Boolean);
    return messages.length ? ` ${messages.join(' ')}` : '';
  }
  const fields = [...new Set(details.map((d) => d?.field).filter(Boolean))].map((field) => {
    const key = DETAIL_FIELD_LABEL_KEYS[field];
    return key ? translate(key) : field;
  });
  return fields.length ? ` (${fields.join(', ')})` : '';
}

/**
 * Render an API/client error in the UI language.
 *
 * The server's error.message is English prose and is NEVER shown in a
 * French/Arabic UI: the stable error.code is mapped through the
 * errorCodes.* dictionary instead (every code the server emits is
 * covered), falling back to the caller's translated `fallback`, then to
 * the translated generic server error. English UI keeps the server
 * message when there is one (it carries the most detail), except for
 * coded client errors, which use the dictionary in every language.
 * Validation details stay usable: field names are appended (translated
 * where a label exists); raw English detail prose is English-only.
 */
/** Diagnostic prose stored by the server (lastError, log message, row
 *  reason…) is English-only; never surface it raw in a FR/AR UI. */
export function localizedServerText(text) {
  if (!text) return '';
  return currentUiLocale() === 'en' ? String(text) : translate('errors.serverError');
}

export function apiErrorMessage(error, fallback) {
  const locale = currentUiLocale();
  const generic = fallback || translate('errors.serverError');
  if (!error) return generic;
  const code = error.code || error.data?.error?.code || null;
  if (code) {
    const mapped = dictLookup(DICTIONARIES[locale], `errorCodes.${code}`) ?? dictLookup(enDict, `errorCodes.${code}`);
    if (typeof mapped === 'string') {
      // English + a specific server message beats the generic mapping,
      // unless the caller supplied a more specific translated fallback
      // for a known code (e.g. login/register failure copy).
      if (locale === 'en' && error.data?.error?.message && !fallback) return error.data.error.message;
      return mapped + validationDetailSuffix(error, locale);
    }
    return generic + validationDetailSuffix(error, locale);
  }
  // Network failure (fetch TypeError) — no code, no envelope.
  const message = typeof error.message === 'string' ? error.message : '';
  if (/failed to fetch|network|load failed/i.test(message)) return translate('common.networkError');
  if (locale === 'en' && message) return message;
  return generic;
}
