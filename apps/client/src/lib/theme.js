// Theme — UX-01. Persisted choice in localStorage (`cco.theme`:
// 'light' | 'dark' | 'system', default 'system'). The `dark` class is
// applied to <html> by ThemeProvider at runtime and by the small inline
// script in index.html before first paint, so there is no light flash.
// 'system' follows prefers-color-scheme and tracks live changes.
export const THEME_STORAGE_KEY = 'cco.theme'
export const THEME_OPTIONS = ['light', 'dark', 'system']

export function readStoredTheme() {
  try {
    const stored = localStorage.getItem(THEME_STORAGE_KEY)
    if (THEME_OPTIONS.includes(stored)) return stored
  } catch {
    // Storage unavailable — fall through to system.
  }
  return 'system'
}

export function resolveTheme(theme) {
  if (theme === 'dark') return 'dark'
  if (theme === 'light') return 'light'
  try {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  } catch {
    return 'light'
  }
}

export function applyThemeClass(resolved) {
  document.documentElement.classList.toggle('dark', resolved === 'dark')
  const meta = document.querySelector('meta[name="theme-color"]')
  if (meta) meta.setAttribute('content', resolved === 'dark' ? '#0a0f1c' : '#ffffff')
}
