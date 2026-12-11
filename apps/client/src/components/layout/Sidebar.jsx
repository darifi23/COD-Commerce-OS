import { NavLink } from 'react-router-dom'
import { BarChart3, ChevronsLeft, LayoutDashboard, Package, PlugZap, Scale, Settings, ShoppingCart, Truck, Undo2, User, Users, Wallet, Workflow, X } from 'lucide-react'
import { useLanguage } from '../../i18n/LanguageContext'
import { useWorkspace } from '../../contexts/WorkspaceContext'
import { useFocusTrap } from '../../hooks/useFocusTrap'
import { isAtLeast } from '../../lib/permissions'
import { cn } from '../../lib/utils'

// Phase 2 navigation: Dashboard, Orders, Products, Customers, Team, Settings.
// Phase 3 adds Finance, Reconciliation, Analytics — Manager+ only
// (minRole 'manager'); the backend re-checks every finance call.
const NAV_ITEMS = [
  { to: '/dashboard', key: 'nav.dashboard', icon: LayoutDashboard },
  { to: '/orders', key: 'nav.orders', icon: ShoppingCart },
  { to: '/products', key: 'nav.products', icon: Package },
  { to: '/customers', key: 'nav.customers', icon: User },
  { to: '/finance', key: 'nav.finance', icon: Wallet, minRole: 'manager' },
  { to: '/reconciliation', key: 'nav.reconciliation', icon: Scale, minRole: 'manager' },
  { to: '/analytics', key: 'nav.analytics', icon: BarChart3, minRole: 'manager' },
  { to: '/integrations', key: 'nav.integrations', icon: PlugZap, minRole: 'manager' },
  { to: '/shipping', key: 'nav.shipping', icon: Truck },
  { to: '/automation', key: 'nav.automation', icon: Workflow, minRole: 'manager' },
  { to: '/returns', key: 'nav.returns', icon: Undo2, minRole: 'manager' },
  { to: '/team', key: 'nav.team', icon: Users },
  { to: '/billing', key: 'nav.billing', icon: Wallet, minRole: 'admin' },
  { to: '/settings', key: 'nav.settings', icon: Settings },
]

function NavContent({ collapsed, onNavigate }) {
  const { t } = useLanguage()
  const { role } = useWorkspace()
  const visibleItems = NAV_ITEMS.filter((item) => !item.minRole || isAtLeast(role, item.minRole))
  return (
    <nav className="mt-4 space-y-1 px-2" aria-label={t('a11y.mainNavigation')}>
      {visibleItems.map(({ to, key, icon: Icon }) => (
        <NavLink
          key={to}
          to={to}
          onClick={onNavigate}
          title={collapsed ? t(key) : undefined}
          className={({ isActive }) =>
            cn(
              'focus-ring flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors',
              isActive
                ? 'bg-brand-50 text-brand-700 dark:bg-brand-500/10 dark:text-brand-300'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-ink-800 dark:hover:text-slate-100',
              collapsed && 'justify-center px-0',
            )
          }
        >
          <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
          {!collapsed && <span>{t(key)}</span>}
        </NavLink>
      ))}
    </nav>
  )
}

export function Sidebar({ collapsed, onToggle, mobileOpen, onCloseMobile }) {
  const { t } = useLanguage()
  // UX-08: the mobile drawer shares the Modal focus trap — Escape closes,
  // Tab stays inside, focus returns to the hamburger on close.
  const drawerRef = useFocusTrap(mobileOpen, onCloseMobile)

  return (
    <>
      {/* Mobile drawer */}
      {mobileOpen ? (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label={t('nav.menu')}>
          <div className="animate-fade absolute inset-0 bg-slate-950/30 backdrop-blur-[2px]" onClick={onCloseMobile} aria-hidden="true" />
          <aside ref={drawerRef} tabIndex={-1} className="absolute inset-y-0 start-0 w-64 overflow-y-auto bg-white shadow-xl dark:bg-ink-900">
            <div className="flex h-14 items-center justify-between border-b border-slate-200 px-4 dark:border-ink-700">
              <span className="text-base font-bold text-slate-900 dark:text-white">{t('app.name')}</span>
              <button
                type="button"
                onClick={onCloseMobile}
                className="focus-ring min-h-11 min-w-11 rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-ink-800"
                aria-label={t('nav.closeMenu')}
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
            <NavContent collapsed={false} onNavigate={onCloseMobile} />
          </aside>
        </div>
      ) : null}

      {/* Desktop sidebar */}
      <aside
        className={cn(
          'fixed inset-y-0 start-0 z-30 hidden flex-col border-e border-slate-200 bg-white transition-all duration-200 lg:flex',
          'dark:border-ink-700 dark:bg-ink-900',
          collapsed ? 'w-16' : 'w-64',
        )}
      >
        <div className={cn('flex h-14 items-center border-b border-slate-200 px-4 dark:border-ink-700', collapsed && 'justify-center px-0')}>
          {!collapsed && <span className="truncate text-base font-bold text-slate-900 dark:text-white">{t('app.name')}</span>}
          {collapsed && (
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-700 text-sm font-bold text-white" aria-hidden="true">
              C
            </span>
          )}
        </div>
        <div className="flex-1 overflow-y-auto">
          <NavContent collapsed={collapsed} />
        </div>
        <div className="border-t border-slate-200 p-2 dark:border-ink-700">
          <button
            type="button"
            onClick={onToggle}
            className="flex w-full items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-ink-800"
            aria-label={collapsed ? t('a11y.expandNavigation') : t('a11y.collapseNavigation')}
          >
            <ChevronsLeft className={cn('h-4 w-4 transition-transform', collapsed && 'rotate-180 rtl:-rotate-180')} aria-hidden="true" />
            {!collapsed && <span>{t('nav.menu')}</span>}
          </button>
        </div>
      </aside>
    </>
  )
}

export default Sidebar
