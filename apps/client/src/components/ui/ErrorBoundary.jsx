import { Component } from 'react'
import { useLanguage } from '../../i18n/LanguageContext'
import { Button } from './Button'

// ErrorBoundary — UX-02. A render error or a failed lazy chunk used to
// whitescreen the whole app. The boundary renders a translated card
// with a reload button instead, and resets when the user reloads.
export class ErrorBoundary extends Component {
  constructor(props) {
    super(props)
    this.state = { hasError: false }
  }

  static getDerivedStateFromError() {
    return { hasError: true }
  }

  componentDidCatch(error, info) {
    if (import.meta.env.DEV) {
      // eslint-disable-next-line no-console
      console.error('[ErrorBoundary]', error, info)
    }
  }

  render() {
    if (!this.state.hasError) return this.props.children
    const { fallback } = this.props
    if (fallback) return fallback
    return <DefaultErrorFallback onReload={() => window.location.reload()} />
  }
}

// Default fallback is a separate function component so it can use the
// i18n hook (class components cannot).
function DefaultErrorFallback({ onReload }) {
  const { t } = useLanguage()
  return (
    <div className="flex min-h-dvh items-center justify-center bg-slate-50 px-4 dark:bg-ink-950">
      <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 text-center shadow-card dark:border-ink-700 dark:bg-ink-900">
        <h1 className="text-lg font-semibold text-slate-900 dark:text-white">{t('common.errorTitle')}</h1>
        <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">{t('errors.unexpected')}</p>
        <Button className="mt-4" onClick={onReload}>
          {t('common.reload')}
        </Button>
      </div>
    </div>
  )
}

export default ErrorBoundary
