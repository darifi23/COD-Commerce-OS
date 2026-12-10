import { useState } from 'react'
import { Check, ChevronDown, Globe } from 'lucide-react'
import { SUPPORTED_LOCALES, useLanguage } from '../../i18n/LanguageContext'
import { useClickOutside } from '../../hooks/useClickOutside'
import { useMenuKeyboard } from '../../hooks/useMenuKeyboard'
import { cn } from '../../lib/utils'

export function LanguageSwitcher({ className }) {
  const { locale, setLocale, t } = useLanguage()
  const [open, setOpen] = useState(false)
  const ref = useClickOutside(() => setOpen(false))
  const { menuRef, triggerRef } = useMenuKeyboard(open, () => setOpen(false))
  const current = SUPPORTED_LOCALES.find((l) => l.code === locale) || SUPPORTED_LOCALES[0]

  return (
    <div ref={ref} className={cn('relative', className)}>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="focus-ring inline-flex h-11 items-center gap-2 rounded-lg px-3 text-sm font-medium text-slate-700 hover:bg-slate-100 sm:h-9 dark:text-slate-200 dark:hover:bg-ink-800"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={t('auth.language')}
      >
        <Globe className="h-4 w-4" aria-hidden="true" />
        <span className="hidden sm:inline">{current.label}</span>
        <ChevronDown className={cn('h-3.5 w-3.5 transition-transform', open && 'rotate-180')} aria-hidden="true" />
      </button>
      {open ? (
        <div
          ref={menuRef}
          role="listbox"
          className="animate-pop absolute end-0 z-50 mt-2 w-44 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 shadow-xl dark:border-ink-700 dark:bg-ink-850"
        >
          {SUPPORTED_LOCALES.map((l) => (
            <button
              key={l.code}
              type="button"
              role="option"
              aria-selected={l.code === locale}
              onClick={() => {
                setLocale(l.code)
                setOpen(false)
              }}
              className="flex w-full items-center justify-between px-3 py-2 text-start text-sm text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-ink-800"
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
