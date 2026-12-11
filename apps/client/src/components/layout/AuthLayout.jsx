import { useEffect } from 'react'
import { LanguageSwitcher } from './LanguageSwitcher'
import { useLanguage } from '../../i18n/LanguageContext'

// Centred card layout for the public auth pages (login / register /
// forgot / reset). Language can be switched before logging in.
export function AuthLayout({ title, subtitle, children }) {
  const { t } = useLanguage()

  // Document title on auth pages (and after logout, which lands here):
  // translated page title + brand, kept in sync with the UI language.
  useEffect(() => {
    document.title = title ? `${title} — ${t('app.name')}` : t('app.name')
  }, [title, t])
  return (
    <div className="flex min-h-dvh flex-col bg-slate-50 dark:bg-ink-950">
      <header className="flex items-center justify-between px-4 py-4 sm:px-6">
        <span className="text-lg font-bold text-slate-900 dark:text-white">{t('app.name')}</span>
        <LanguageSwitcher variant="auth" />
      </header>
      <main className="flex flex-1 items-center justify-center px-4 pb-12">
        <div className="w-full max-w-md animate-rise">
          <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-card sm:p-8 dark:border-ink-700 dark:bg-ink-900">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">{title}</h1>
            {subtitle ? <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{subtitle}</p> : null}
            <div className="mt-6">{children}</div>
          </div>
          <p className="mt-4 text-center text-xs text-slate-500 dark:text-slate-400">{t('app.tagline')}</p>
        </div>
      </main>
    </div>
  )
}

export default AuthLayout
