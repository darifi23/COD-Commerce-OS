import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import en from './en.js'
import fr from './fr.js'
import ar from './ar.js'

const dictionaries = { en, fr, ar }
export const SUPPORTED_LOCALES = [
  { code: 'en', label: 'English', dir: 'ltr' },
  { code: 'fr', label: 'Français', dir: 'ltr' },
  { code: 'ar', label: 'العربية', dir: 'rtl' },
]
const STORAGE_KEY = 'cco.locale'

function lookup(dict, key) {
  return key.split('.').reduce((obj, part) => (obj && typeof obj === 'object' ? obj[part] : undefined), dict)
}

/** Interpolates `{name}` placeholders in a translated string. */
export function interpolate(template, vars) {
  if (!vars || typeof template !== 'string') return template
  return template.replace(/\{(\w+)\}/g, (_, name) => (vars[name] !== undefined ? String(vars[name]) : `{${name}}`))
}

const LanguageContext = createContext({
  locale: 'en',
  dir: 'ltr',
  setLocale: () => {},
  t: (key, vars) => key,
})

function initialLocale() {
  try {
    const stored = localStorage.getItem(STORAGE_KEY)
    if (stored && dictionaries[stored]) return stored
  } catch {
    // Storage unavailable (private mode) — fall through to default.
  }
  return 'en'
}

export function LanguageProvider({ children }) {
  const [locale, setLocaleState] = useState(initialLocale)

  const setLocale = useCallback((next) => {
    if (!dictionaries[next]) return
    setLocaleState(next)
    try {
      localStorage.setItem(STORAGE_KEY, next)
    } catch {
      // Non-fatal: locale still applies for this session.
    }
  }, [])

  const dir = dictionaries[locale] === ar ? 'rtl' : 'ltr'

  useEffect(() => {
    document.documentElement.lang = locale
    document.documentElement.dir = dir
  }, [locale, dir])

  const t = useCallback(
    (key, vars) => {
      const value = lookup(dictionaries[locale], key) ?? lookup(en, key)
      if (value === undefined) {
        if (import.meta.env.DEV) console.warn(`[i18n] Missing key: ${key}`)
        return key
      }
      return interpolate(value, vars)
    },
    [locale],
  )

  const value = useMemo(() => ({ locale, dir, setLocale, t }), [locale, dir, setLocale, t])
  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>
}

export function useLanguage() {
  return useContext(LanguageContext)
}
