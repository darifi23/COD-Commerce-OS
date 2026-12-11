import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Check, ChevronDown, Globe } from 'lucide-react'
import { SUPPORTED_LOCALES, useLanguage } from '../../i18n/LanguageContext'
import { useWorkspace } from '../../contexts/WorkspaceContext'
import { persistLocaleToWorkspace } from '../../services/locale'
import { useClickOutside } from '../../hooks/useClickOutside'
import { useMenuKeyboard } from '../../hooks/useMenuKeyboard'
import { cn } from '../../lib/utils'

/**
 * Standard language button: globe + current language at every width
 * (EN / FR / عربي on phones, full name from sm up), dropdown with
 * English / Français / العربية and the current one checked. Keyboard:
 * arrows/Home/End move, Escape closes and returns focus (useMenuKeyboard).
 * RTL: the menu is anchored with the logical `end-0`, so it flips with dir.
 *
 * variant="auth" (login/register/…): the choice is recorded as an explicit
 * auth-page choice for this session, which outranks the account locale on
 * the login that follows (see LanguageContext conflict rule). No API call:
 * the user is not authenticated yet.
 * variant="app" (default, header): instant switch + best-effort persist to
 * the workspace locale; a failed PATCH (e.g. non-Owner) never blocks or
 * reverts the UI switch.
 */
export function LanguageSwitcher({ className, variant = 'app' }) {
  const { locale, setLocale, t } = useLanguage()
  const { currentWorkspaceId } = useWorkspace()
  const queryClient = useQueryClient()
  const [open, setOpen] = useState(false)
  const ref = useClickOutside(() => setOpen(false))
  const { menuRef, triggerRef } = useMenuKeyboard(open, () => setOpen(false))
  const current = SUPPORTED_LOCALES.find((l) => l.code === locale) || SUPPORTED_LOCALES[0]

  const choose = (code) => {
    setOpen(false)
    if (code === locale) return
    setLocale(code, { authChoice: variant === 'auth' })
    if (variant !== 'auth' && currentWorkspaceId) {
      // Fire-and-forget: persist to the account, refresh the workspace
      // record so Settings/detail agree with the new UI language.
      persistLocaleToWorkspace(currentWorkspaceId, code).then((ok) => {
        if (ok) queryClient.invalidateQueries({ queryKey: ['workspace', currentWorkspaceId] })
      })
    }
  }

  return (
    <div ref={ref} className={cn('relative', className)}>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="focus-ring inline-flex h-11 min-w-11 items-center gap-1.5 rounded-lg px-2.5 text-sm font-medium text-slate-700 hover:bg-slate-100 sm:gap-2 sm:px-3 dark:text-slate-200 dark:hover:bg-ink-800"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`${t('auth.language')}: ${current.label}`}
      >
        <Globe className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span className="sm:hidden">{current.shortLabel}</span>
        <span className="hidden sm:inline">{current.label}</span>
        <ChevronDown className={cn('h-3.5 w-3.5 shrink-0 transition-transform', open && 'rotate-180')} aria-hidden="true" />
      </button>
      {open ? (
        <div
          ref={menuRef}
          role="listbox"
          aria-label={t('auth.language')}
          className="animate-pop absolute end-0 z-50 mt-2 w-44 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 shadow-xl dark:border-ink-700 dark:bg-ink-850"
        >
          {SUPPORTED_LOCALES.map((l) => (
            <button
              key={l.code}
              type="button"
              role="option"
              aria-selected={l.code === locale}
              lang={l.code}
              dir={l.dir}
              onClick={() => choose(l.code)}
              className={cn(
                'flex min-h-11 w-full items-center justify-between px-3 py-2 text-start text-sm hover:bg-slate-100 dark:hover:bg-ink-800',
                l.code === locale
                  ? 'font-semibold text-brand-700 dark:text-brand-300'
                  : 'text-slate-700 dark:text-slate-200',
              )}
            >
              <span>{l.label}</span>
              {l.code === locale ? <Check className="h-4 w-4 text-brand-600" aria-hidden="true" /> : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}

export default LanguageSwitcher
