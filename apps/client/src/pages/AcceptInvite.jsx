import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import { useLanguage } from '../i18n/LanguageContext'
import { workspaceService } from '../services/workspaces'
import { AuthLayout } from '../components/layout/AuthLayout'
import { Button, Spinner } from '../components/ui'
import { apiErrorMessage } from '../lib/utils'

// Accept an emailed invite link: POST /api/v1/invites/:token/accept
// (docs/API_DOCUMENTATION.md §4). The invitee must be signed in — the
// route is protected but deliberately outside RequireWorkspace, because a
// new invitee may not belong to any workspace yet. Expired invites return
// 410, unknown tokens 404, an invite for another email 403, and an already
// used invite 409; each maps to its own message below.
export function AcceptInvite() {
  const { token } = useParams()
  const navigate = useNavigate()
  const { refreshMe } = useAuth()
  const { t } = useLanguage()
  const [status, setStatus] = useState('pending')
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    async function accept() {
      try {
        await workspaceService.acceptInviteByToken(token)
        await refreshMe()
        if (!cancelled) setStatus('accepted')
      } catch (err) {
        if (cancelled) return
        setStatus('error')
        if (err?.status === 410) setError(t('invite.expired'))
        else if (err?.status === 404) setError(t('invite.invalid'))
        else if (err?.status === 403) setError(t('invite.wrongEmail'))
        else if (err?.status === 409) setError(t('invite.unavailable'))
        else setError(apiErrorMessage(err, t('errors.serverError')))
      }
    }
    accept()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token])

  return (
    <AuthLayout title={t('invite.title')} subtitle="">
      {status === 'pending' ? (
        <p className="flex items-center gap-2 text-sm text-slate-600 dark:text-slate-300">
          <Spinner label={t('common.loading')} /> {t('invite.accepting')}
        </p>
      ) : null}
      {status === 'accepted' ? (
        <div className="space-y-4">
          <p role="status" className="rounded-lg bg-brand-50 px-3 py-2 text-sm text-brand-700 dark:bg-brand-500/10 dark:text-brand-300">
            {t('invite.accepted')}
          </p>
          <Button className="w-full" size="lg" onClick={() => navigate('/dashboard', { replace: true })}>
            {t('invite.goToDashboard')}
          </Button>
        </div>
      ) : null}
      {status === 'error' ? (
        <div className="space-y-4">
          <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">
            {error}
          </p>
          <Link to="/login" className="block text-center text-sm font-medium text-brand-700 hover:underline dark:text-brand-400">
            {t('invite.backToLogin')}
          </Link>
        </div>
      ) : null}
    </AuthLayout>
  )
}

export default AcceptInvite
