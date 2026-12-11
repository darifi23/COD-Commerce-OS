import { useState } from 'react'
import { Building2, Check, ChevronDown } from 'lucide-react'
import { useWorkspace } from '../../contexts/WorkspaceContext'
import { useLanguage } from '../../i18n/LanguageContext'
import { useClickOutside } from '../../hooks/useClickOutside'
import { useMenuKeyboard } from '../../hooks/useMenuKeyboard'
import { cn } from '../../lib/utils'

export function WorkspaceSwitcher({ className }) {
  const { workspaces, currentWorkspace, currentWorkspaceId, setWorkspace } = useWorkspace()
  const { t } = useLanguage()
  const [open, setOpen] = useState(false)
  const ref = useClickOutside(() => setOpen(false))
  const { menuRef, triggerRef } = useMenuKeyboard(open, () => setOpen(false))

  if (!currentWorkspace) return null

  return (
    <div ref={ref} className={cn('relative', className)}>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="focus-ring inline-flex h-11 max-w-24 items-center gap-2 rounded-lg border border-slate-200 px-3 text-sm font-medium text-slate-700 hover:bg-slate-100 min-[400px]:max-w-36 sm:h-9 sm:max-w-56 dark:border-ink-600 dark:text-slate-200 dark:hover:bg-ink-800"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={t('nav.switchWorkspace')}
      >
        <Building2 className="h-4 w-4 shrink-0 text-brand-600" aria-hidden="true" />
        <span className="truncate">{currentWorkspace.name}</span>
        <ChevronDown className={cn('h-3.5 w-3.5 shrink-0 transition-transform', open && 'rotate-180')} aria-hidden="true" />
      </button>
      {open ? (
        <div
          ref={menuRef}
          role="listbox"
          className="animate-pop absolute start-0 z-50 mt-2 w-64 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 shadow-xl dark:border-ink-700 dark:bg-ink-850"
        >
          {workspaces.length === 0 ? (
            <p className="px-3 py-2 text-sm text-slate-500">{t('nav.noWorkspaces')}</p>
          ) : (
            workspaces.map((w) => (
              <button
                key={w.id}
                type="button"
                role="option"
                aria-selected={w.id === currentWorkspaceId}
                onClick={() => {
                  setWorkspace(w.id)
                  setOpen(false)
                }}
                className="flex w-full items-center justify-between gap-2 px-3 py-2 text-start text-sm text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-ink-800"
              >
                <span className="min-w-0">
                  <span className="block truncate font-medium">{w.name}</span>
                  {w.role ? <span className="block text-xs capitalize text-slate-500">{t(`roles.${w.role}`)}</span> : null}
                </span>
                {w.id === currentWorkspaceId ? (
                  <Check className="h-4 w-4 shrink-0 text-brand-600" aria-hidden="true" />
                ) : null}
              </button>
            ))
          )}
        </div>
      ) : null}
    </div>
  )
}

export default WorkspaceSwitcher
