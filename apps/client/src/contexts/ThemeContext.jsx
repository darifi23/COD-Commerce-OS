import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { applyThemeClass, readStoredTheme, resolveTheme, THEME_STORAGE_KEY } from '../lib/theme'

const ThemeContext = createContext({
  theme: 'system',
  resolvedTheme: 'light',
  setTheme: () => {},
})

// ThemeProvider — UX-01. Owns the persisted theme choice, applies the
// `dark` class on <html> (see also the pre-paint script in index.html)
// and keeps the theme-color meta in sync. Non-sensitive preference only.
export function ThemeProvider({ children }) {
  const [theme, setThemeState] = useState(readStoredTheme)
  const resolvedTheme = resolveTheme(theme)

  const setTheme = useCallback((next) => {
    if (!['light', 'dark', 'system'].includes(next)) return
    setThemeState(next)
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next)
    } catch {
      // Non-fatal: theme still applies for this session.
    }
  }, [])

  useEffect(() => {
    applyThemeClass(resolvedTheme)
  }, [resolvedTheme])

  // Track OS preference live while the user is on 'system'.
  useEffect(() => {
    if (theme !== 'system') return undefined
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = () => applyThemeClass(resolveTheme('system'))
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [theme])

  const value = useMemo(() => ({ theme, resolvedTheme, setTheme }), [theme, resolvedTheme, setTheme])
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}

export function useTheme() {
  return useContext(ThemeContext)
}
