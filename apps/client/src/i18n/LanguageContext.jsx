import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import en from './en.js'
import fr from './fr.js'
import ar from './ar.js'

const dictionaries = { en, fr, ar }
export const SUPPORTED_LOCALES = [
  { code: 'en', label: 'English', shortLabel: 'EN', dir: 'ltr' },
  { code: 'fr', label: 'Français', shortLabel: 'FR', dir: 'ltr' },
  { code: 'ar', label: 'العربية', shortLabel: 'عربي', dir: 'rtl' },
]
export const LOCALE_STORAGE_KEY = 'cco.locale'
// Set (sessionStorage) only when the user explicitly picks a language on a
// logged-out/auth page. It is the one thing that beats the account locale
// on login — see the conflict rule on LanguageProvider below.
const AUTH_CHOICE_KEY = 'cco.localeAuthChoice'

function lookup(dict, key) {
  return key.split('.').reduce((obj, part) => (obj && typeof obj === 'object' ? obj[part] : undefined), dict)
}

/** Interpolates `{name}` placeholders in a translated string. */
export function interpolate(template, vars) {
  if (!vars || typeof template !== 'string') return template
  return template.replace(/\{(\w+)\}/g, (_, name) => (vars[name] !== undefined ? String(vars[name]) : `{${name}}`))
}

const LanguageContext = createContext({
  locale: 'fr',
  dir: 'ltr',
  setLocale: () => {},
  applyAccountLocale: () => false,
  authLocaleChoice: null,
  clearAuthLocaleChoice: () => {},
  t: (key) => key,
  tEnum: () => '',
  tn: (key) => key,
})

function storedLocale() {
  try {
    const stored = localStorage.getItem(LOCALE_STORAGE_KEY)
    if (stored && dictionaries[stored]) return stored
  } catch {
    // Storage unavailable (private mode) — fall through.
  }
  return null
}

function initialLocale() {
  const stored = storedLocale()
  if (stored) return stored
  // First visit on this device: honour the browser language when it is one
  // we support, else default to French — the same default the server uses
  // for new users/workspaces (User/Workspace locale default 'fr'), so a
  // fresh device and a fresh account agree instead of client-en/server-fr.
  try {
    for (const candidate of navigator.languages || [navigator.language]) {
      const code = String(candidate || '').slice(0, 2).toLowerCase()
      if (dictionaries[code]) return code
    }
  } catch {
    // No navigator (SSR/tests) — fall through to the server-aligned default.
  }
  return 'fr'
}

function readAuthChoice() {
  try {
    const value = sessionStorage.getItem(AUTH_CHOICE_KEY)
    return value && dictionaries[value] ? value : null
  } catch {
    return null
  }
}

function persistLocale(next) {
  try {
    localStorage.setItem(LOCALE_STORAGE_KEY, next)
  } catch {
    // Non-fatal: locale still applies for this session.
  }
}

/**
 * Locale source of truth / conflict rule:
 * - The ACCOUNT locale (workspace locale, the only locale the API lets us
 *   PATCH — PATCH /workspaces/:id) wins whenever auth state loads: login,
 *   /auth/me bootstrap, register, and workspace switch apply it via
 *   applyAccountLocale(), so a fresh browser/device/APK gets the language
 *   chosen on another device. A stale localStorage value never beats it.
 * - The single exception: a language the user explicitly picked on a
 *   logged-out/auth page during THIS browser session (setLocale with
 *   { authChoice: true }) wins over the account on the login that follows,
 *   and is then pushed back to the account (best-effort workspace PATCH in
 *   WorkspaceContext) so the account catches up. Logout clears the flag,
 *   so the next account's locale wins again.
 * - Explicit switches inside the app (globe, Settings) apply instantly,
 *   write localStorage, and are persisted to the workspace by the caller
 *   (best-effort; a failed PATCH never blocks the UI switch).
 * - localStorage 'cco.locale' is only the pre-login / pre-paint cache
 *   (index.html reads it before first paint for lang/dir).
 */
export function LanguageProvider({ children }) {
  const [locale, setLocaleState] = useState(initialLocale)
  const [authLocaleChoice, setAuthLocaleChoice] = useState(readAuthChoice)
  const authChoiceRef = useRef(authLocaleChoice)
  authChoiceRef.current = authLocaleChoice

  const setLocale = useCallback((next, { authChoice = false } = {}) => {
    if (!dictionaries[next]) return
    setLocaleState(next)
    persistLocale(next)
    if (authChoice) {
      setAuthLocaleChoice(next)
      try {
        sessionStorage.setItem(AUTH_CHOICE_KEY, next)
      } catch {
        // Non-fatal: the in-memory flag still covers this session.
      }
    }
  }, [])

  /** Apply the account/workspace locale. Returns false when an explicit
   *  auth-page choice this session outranks it (see conflict rule). */
  const applyAccountLocale = useCallback((next) => {
    if (!dictionaries[next]) return false
    if (authChoiceRef.current) return false
    setLocaleState(next)
    persistLocale(next)
    return true
  }, [])

  const clearAuthLocaleChoice = useCallback(() => {
    setAuthLocaleChoice(null)
    try {
      sessionStorage.removeItem(AUTH_CHOICE_KEY)
    } catch {
      // Non-fatal.
    }
  }, [])

  const dir = locale === 'ar' ? 'rtl' : 'ltr'

  useEffect(() => {
    document.documentElement.lang = locale
    document.documentElement.dir = dir
  }, [locale, dir])

  const t = useCallback(
    (key, vars) => {
      const value = lookup(dictionaries[locale], key) ?? lookup(en, key)
      if (value === undefined || typeof value !== 'string') {
        if (import.meta.env.DEV) console.warn(`[i18n] Missing key: ${key}`)
        // Never surface a raw key (or, via dynamic enum lookups, a raw
        // server enum) to the user — show the translated generic label.
        return lookup(dictionaries[locale], 'common.notAvailable') ?? 'Not available'
      }
      return interpolate(value, vars)
    },
    [locale],
  )

  /** Translate a server enum value: tEnum('shipping.statuses', status).
   *  Unknown/null values render the translated generic label, never the
   *  raw enum or key. */
  const tEnum = useCallback(
    (prefix, value) => {
      if (value === null || value === undefined || value === '') return t('common.notAvailable')
      return t(`${prefix}.${value}`)
    },
    [t],
  )

  /**
   * Plural-aware count string. Dictionary shape:
   *   key: { one: '{count} order', other: '{count} orders' }
   * Arabic uses zero/one/two/few/many/other; missing categories fall back
   * to `other`, then to the English entry. `count` is grouped with
   * Intl.NumberFormat for the UI locale before interpolation.
   */
  const tn = useCallback(
    (key, count, vars = {}) => {
      const n = Number(count)
      const safeCount = Number.isFinite(n) ? n : 0
      const intlLocale = locale === 'ar' ? 'ar-MA' : locale === 'fr' ? 'fr-MA' : 'en-GB'
      let category = 'other'
      try {
        category = new Intl.PluralRules(intlLocale).select(safeCount)
      } catch {
        category = safeCount === 1 ? 'one' : 'other'
      }
      const entry = lookup(dictionaries[locale], key)
      const fallbackEntry = lookup(en, key)
      const template =
        (entry && typeof entry === 'object' ? entry[category] ?? entry.other : entry) ??
        (fallbackEntry && typeof fallbackEntry === 'object'
          ? fallbackEntry[category] ?? fallbackEntry.other
          : fallbackEntry)
      if (typeof template !== 'string') {
        if (import.meta.env.DEV) console.warn(`[i18n] Missing plural key: ${key}`)
        return t('common.notAvailable')
      }
      let formattedCount = String(safeCount)
      try {
        formattedCount = new Intl.NumberFormat(intlLocale).format(safeCount)
      } catch {
        // Keep the raw number.
      }
      return interpolate(template, { ...vars, count: formattedCount })
    },
    [locale, t],
  )

  const value = useMemo(
    () => ({
      locale,
      dir,
      setLocale,
      applyAccountLocale,
      authLocaleChoice,
      clearAuthLocaleChoice,
      t,
      tEnum,
      tn,
    }),
    [locale, dir, setLocale, applyAccountLocale, authLocaleChoice, clearAuthLocaleChoice, t, tEnum, tn],
  )
  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>
}

export function useLanguage() {
  return useContext(LanguageContext)
}
