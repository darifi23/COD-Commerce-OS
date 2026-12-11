import { useQuery } from '@tanstack/react-query'
import { AlertTriangle } from 'lucide-react'
import { useWorkspace } from '../../contexts/WorkspaceContext'
import { useLanguage } from '../../i18n/LanguageContext'
import { aiService } from '../../services/ai'
import { canViewAiUsage } from '../../lib/permissions'
import { Card, CardContent, CardDescription, CardHeader, CardTitle, Spinner } from '../ui'
import { apiErrorMessage, formatMoney } from '../../lib/utils'

// AI usage display (Phase 5, task 5.5) — reused by the Analytics panel
// and the Dashboard panel. Implemented backend contract:
// - GET /ai/usage -> { usage: [{ id, provider, model, feature,
//   tokensIn, tokensOut, costMinor, status, createdAt }],
//   month: { month, calls, costMinor } }
// - GET /ai/settings -> { provider, enabled, monthlyLimitMinor,
//   monthlyCallLimit }
// Money on the wire is integer centimes (app-wide convention), so
// cost figures are shown with formatMoney (which divides by 100) —
// verified against the backend: AIUsage.costMinor and
// settings.monthlyLimitMinor are both centimes, so the display reads
// correctly (not 100x off).
//
// When the limit is reached the gateway answers 429 AI_LIMIT_EXCEEDED
// on feature calls (and records a `limited` usage row). This panel
// shows the capped state clearly instead of an error box: a 429 on the
// usage read itself is treated as capped. Usage is Owner/Admin only —
// other roles see a short note, not a 403 error box.
export function AiUsage({ range } = {}) {
  const { currentWorkspaceId, role } = useWorkspace()
  const { t, locale } = useLanguage()
  const canView = canViewAiUsage(role)

  const usageQuery = useQuery({
    queryKey: ['ai-usage', currentWorkspaceId],
    queryFn: () => aiService.getUsage({ limit: 20 }),
    enabled: Boolean(currentWorkspaceId) && canView,
    retry: false,
    staleTime: 60 * 1000,
  })

  const settingsQuery = useQuery({
    queryKey: ['ai-settings', currentWorkspaceId],
    queryFn: () => aiService.getSettings(),
    enabled: Boolean(currentWorkspaceId) && canView,
    retry: false,
    staleTime: 60 * 1000,
  })

  if (!canView) return null

  const usage = usageQuery.data ?? null
  const settings = settingsQuery.data ?? null
  const rows = usage?.usage ?? []
  // Month totals from the backend (not summed from the page of rows).
  const monthCalls = usage?.month?.calls ?? rows.length
  const totalCost = usage?.month?.costMinor ?? null
  const limit = settings?.monthlyLimitMinor ?? null
  const remaining = limit != null && totalCost != null ? limit - totalCost : null
  const capped =
    remaining != null && Number(remaining) <= 0
    ? true
    : usageQuery.error?.status === 429 || usageQuery.error?.code === 'AI_LIMIT_EXCEEDED'
  const loading = usageQuery.isPending || settingsQuery.isPending

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm">{t('ai.usageTitle')}</CardTitle>
        <CardDescription>{t('ai.usageHint')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {loading ? (
          <Spinner label={t('common.loading')} />
        ) : usageQuery.isError && !capped ? (
          <p role="alert" className="text-sm text-red-700 dark:text-red-300">
            {apiErrorMessage(usageQuery.error, t('errors.serverError'))}
          </p>
        ) : !usage && !capped ? (
          <p className="text-sm text-slate-500 dark:text-slate-400">{t('ai.usageEmpty')}</p>
        ) : (
          <>
            <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
              <div>
                <dt className="text-slate-500 dark:text-slate-400">{t('ai.usageCalls')}</dt>
                <dd className="text-lg font-semibold text-slate-900 dark:text-white">{monthCalls}</dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">{t('ai.usageCost')}</dt>
                <dd className="text-lg font-semibold text-slate-900 dark:text-white">
                  {totalCost != null ? formatMoney(totalCost, 'MAD', locale) : '—'}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">{t('ai.usageLimit')}</dt>
                <dd className="text-lg font-semibold text-slate-900 dark:text-white">
                  {limit != null ? formatMoney(limit, 'MAD', locale) : '—'}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">{t('ai.usageRemaining')}</dt>
                <dd className="text-lg font-semibold text-slate-900 dark:text-white">
                  {remaining != null ? formatMoney(remaining, 'MAD', locale) : '—'}
                </dd>
              </div>
            </dl>
            {settings && settings.enabled === false ? (
              <p role="alert" className="flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-700 dark:bg-amber-500/10 dark:text-amber-300">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                {t('ai.usageDisabled')}
              </p>
            ) : null}
            {capped ? (
              <p role="alert" className="flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-700 dark:bg-amber-500/10 dark:text-amber-300">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                {t('ai.usageCapped')}
              </p>
            ) : null}
            {rows.length > 0 ? (
              <ul className="divide-y divide-slate-100 text-sm dark:divide-ink-800">
                {rows.slice(0, 5).map((row, i) => (
                  <li key={row.id || `${row.feature}-${i}`} className="flex items-center justify-between gap-2 py-1.5">
                    <span className="text-slate-700 dark:text-slate-200">
                      {row.feature || '—'}
                      {row.model ? <span className="ms-2 text-xs text-slate-500">· {row.model}</span> : null}
                      {row.status && row.status !== 'completed' ? (
                        <span className="ms-2 text-xs text-amber-600">· {t(`enumLabels.aiUsageStatuses.${row.status}`)}</span>
                      ) : null}
                    </span>
                    <span className="whitespace-nowrap text-slate-500 dark:text-slate-400" dir="ltr">
                      {row.costMinor != null ? formatMoney(row.costMinor, 'MAD', locale) : '—'}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
          </>
        )}
      </CardContent>
    </Card>
  )
}

export default AiUsage
