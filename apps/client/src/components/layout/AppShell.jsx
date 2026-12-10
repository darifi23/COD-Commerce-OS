import { useEffect, useState } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import { Sidebar } from './Sidebar'
import { Header } from './Header'
import { cn } from '../../lib/utils'
import { useLanguage } from '../../i18n/LanguageContext'

// Route -> nav i18n key, for the per-route document title (UX-19).
const ROUTE_TITLES = {
  '/dashboard': 'nav.dashboard',
  '/orders': 'nav.orders',
  '/products': 'nav.products',
  '/customers': 'nav.customers',
  '/finance': 'nav.finance',
  '/reconciliation': 'nav.reconciliation',
  '/analytics': 'nav.analytics',
  '/integrations': 'nav.integrations',
  '/shipping': 'nav.shipping',
  '/automation': 'nav.automation',
  '/returns': 'nav.returns',
  '/team': 'nav.team',
  '/billing': 'nav.billing',
  '/settings': 'nav.settings',
}

export function AppShell() {
  const [collapsed, setCollapsed] = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)
  const location = useLocation()
  const { t } = useLanguage()

  // UX-09: scroll to top on route change (React Router does not do this
  // by itself). UX-19: per-route document title.
  useEffect(() => {
    window.scrollTo(0, 0)
    const key = ROUTE_TITLES[location.pathname] || (location.pathname.startsWith('/orders/') ? 'nav.orders' : null)
    document.title = key ? `${t(key)} — ${t('app.name')}` : t('app.name')
  }, [location.pathname, t])

  return (
    <div className="min-h-dvh bg-slate-50 text-slate-900 dark:bg-ink-950 dark:text-slate-100">
      {/* Q4: skip link — first Tab stop, visible on focus. */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:start-4 focus:top-4 focus:z-[60] focus:rounded-lg focus:bg-brand-700 focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-white"
      >
        {t('common.skipToContent')}
      </a>
      <Sidebar
        collapsed={collapsed}
        onToggle={() => setCollapsed((v) => !v)}
        mobileOpen={mobileOpen}
        onCloseMobile={() => setMobileOpen(false)}
      />
      <div className={cn('transition-all duration-200', collapsed ? 'lg:ps-16' : 'lg:ps-64')}>
        <Header onMenuClick={() => setMobileOpen(true)} />
        <main id="main-content" className="mx-auto w-full max-w-7xl px-4 pb-16 pt-6 lg:px-8">
          <div key={location.pathname} className="page-enter">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  )
}

export default AppShell
