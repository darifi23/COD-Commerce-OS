import { useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { useLanguage } from '../i18n/LanguageContext'
import { Button } from '../components/ui'

// NotFound — UX-19. Unknown routes render a real 404 page with a link
// home instead of silently redirecting to the dashboard.
export function NotFound() {
  const { t } = useLanguage()
  const navigate = useNavigate()

  useEffect(() => {
    document.title = `${t('notFound.title')} — ${t('app.name')}`
  }, [t])
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-slate-50 px-4 text-center dark:bg-ink-950">
      <p className="text-6xl font-bold text-brand-700 dark:text-brand-400">404</p>
      <h1 className="mt-4 text-2xl font-bold tracking-tight text-slate-900 dark:text-white">{t('notFound.title')}</h1>
      <p className="mt-2 max-w-md text-sm text-slate-500 dark:text-slate-400">{t('notFound.description')}</p>
      <Button className="mt-6" onClick={() => navigate('/dashboard')}>
        {t('notFound.goHome')}
      </Button>
    </div>
  )
}

export default NotFound
