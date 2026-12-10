import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ChevronDown, LogOut, User as UserIcon } from 'lucide-react'
import { useAuth } from '../../contexts/AuthContext'
import { useWorkspace } from '../../contexts/WorkspaceContext'
import { useLanguage } from '../../i18n/LanguageContext'
import { useClickOutside } from '../../hooks/useClickOutside'
import { cn } from '../../lib/utils'

export function UserMenu({ className }) {
  const { user, logout } = useAuth()
  const { role } = useWorkspace()
  const { t } = useLanguage()
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const ref = useClickOutside(() => setOpen(false))

  if (!user) return null
  const initial = (user.name || user.email || '?').charAt(0).toUpperCase()

  const handleLogout = async () => {
    setOpen(false)
    await logout()
    navigate('/login', { replace: true })
  }

  return (
    <div ref={ref} className={cn('relative', className)}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex h-11 items-center gap-2 rounded-lg px-2 text-sm font-medium text-slate-700 hover:bg-slate-100 sm:h-9 dark:text-slate-200 dark:hover:bg-ink-800"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t('nav.account')}
      >
        <span className="flex h-7 w-7 items-center justify-center rounded-full bg-brand-600 text-xs font-bold text-white" aria-hidden="true">
          {initial}
        </span>
        <span className="hidden max-w-32 truncate md:inline">{user.name || user.email}</span>
        <ChevronDown className={cn('hidden h-3.5 w-3.5 transition-transform md:inline', open && 'rotate-180')} aria-hidden="true" />
      </button>
      {open ? (
        <div
          role="menu"
          className="animate-pop absolute end-0 z-50 mt-2 w-64 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 shadow-xl dark:border-ink-700 dark:bg-ink-850"
        >
          <div className="border-b border-slate-100 px-3 py-2 dark:border-ink-800">
            <p className="flex items-center gap-2 truncate text-sm font-medium text-slate-900 dark:text-slate-100">
              <UserIcon className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
              {user.name || user.email}
            </p>
            <p className="mt-0.5 truncate ps-6 text-xs text-slate-500 dark:text-slate-400" dir="ltr">
              {user.email}
            </p>
            {role ? (
              <p className="mt-0.5 ps-6 text-xs capitalize text-slate-500 dark:text-slate-400">{t(`roles.${role}`)}</p>
            ) : null}
          </div>
          <button
            type="button"
            role="menuitem"
            onClick={handleLogout}
            className="flex w-full items-center gap-2 px-3 py-2 text-start text-sm text-red-600 hover:bg-red-50 dark:hover:bg-red-500/10"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
            {t('common.logout')}
          </button>
        </div>
      ) : null}
    </div>
  )
}

export default UserMenu
