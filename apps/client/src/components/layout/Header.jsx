import { Menu } from 'lucide-react'
import { WorkspaceSwitcher } from './WorkspaceSwitcher'
import { LanguageSwitcher } from './LanguageSwitcher'
import { UserMenu } from './UserMenu'
import { useLanguage } from '../../i18n/LanguageContext'

export function Header({ onMenuClick }) {
  const { t } = useLanguage()
  return (
    <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-slate-200 bg-white/95 px-3 backdrop-blur sm:px-4 dark:border-ink-700 dark:bg-ink-900/95">
      <button
        type="button"
        onClick={onMenuClick}
        className="inline-flex h-11 w-11 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 sm:h-9 sm:w-9 lg:hidden dark:text-slate-300 dark:hover:bg-ink-800"
        aria-label={t('nav.menu')}
      >
        <Menu className="h-5 w-5" aria-hidden="true" />
      </button>
      <WorkspaceSwitcher />
      <div className="ms-auto flex items-center gap-1">
        <LanguageSwitcher />
        <UserMenu />
      </div>
    </header>
  )
}

export default Header
