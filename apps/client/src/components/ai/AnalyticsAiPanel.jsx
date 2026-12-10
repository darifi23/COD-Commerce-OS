import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Sparkles } from 'lucide-react'
import { useWorkspace } from '../../contexts/WorkspaceContext'
import { useLanguage } from '../../i18n/LanguageContext'
import { aiService } from '../../services/ai'
import { useAiAvailability } from '../../hooks/useAiAvailability'
import { canUseAiInsights } from '../../lib/permissions'
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  Spinner,
} from '../ui'
import { apiErrorMessage } from '../../lib/utils'
import { AiModeBadge } from './AiBadge'
import { AiUsage } from './AiUsage'

// AI panel for Analytics / Dashboard (Phase 5, task 5.5).
// - Operational summary: POST /ai/summary returns { summary, data }
//   computed from real aggregates for the period, labelled with its
//   mode + provider. Nothing is presented as fact.
// - Performance explanation: POST /ai/explain-performance returns
//   { explanation, data } from real aggregates only.
// - Usage: the shared AiUsage display (calls, cost in centimes shown
//   as MAD, monthly limit, disabled/limit-reached state when capped).
// The panel is read-only: it never applies anything automatically.
export function AnalyticsAiPanel({ range }) {
  const { currentWorkspaceId, role } = useWorkspace()
  const { t } = useLanguage()
  const [explanation, setExplanation] = useState(null)
  const [explainError, setExplainError] = useState('')

  const canView = canUseAiInsights(role)
  // Q3: do not fire AI calls when the plan limit is 0 / AI is disabled.
  const { available: aiAvailable, loading: aiLoading } = useAiAvailability()

  const summaryQuery = useQuery({
    queryKey: ['ai-summary', currentWorkspaceId, range?.startDate, range?.endDate],
    queryFn: () => aiService.operationalSummary(range || {}),
    enabled: Boolean(currentWorkspaceId) && canView && aiAvailable && !aiLoading,
    retry: false,
    staleTime: 60 * 1000,
  })
  const summary = summaryQuery.data ?? null

  const explainMutation = useMutation({
    mutationFn: () => aiService.explainPerformance(range || {}),
    onSuccess: (data) => {
      setExplanation(data)
      setExplainError('')
    },
    onError: (err) => {
      setExplanation(null)
      setExplainError(apiErrorMessage(err, t('errors.serverError')))
    },
  })

  if (!canView) return null

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-brand-600" aria-hidden="true" />
            {t('ai.panelTitle')}
          </CardTitle>
          <CardDescription>{t('ai.panelHint')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <section aria-label={t('ai.summaryTitle')}>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{t('ai.summaryTitle')}</h3>
            {!aiAvailable && !aiLoading ? (
              <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">{t('ai.unavailable')}</p>
            ) : summaryQuery.isPending ? (
              <div className="mt-2"><Spinner label={t('common.loading')} /></div>
            ) : summaryQuery.isError ? (
              <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-300">
                {apiErrorMessage(summaryQuery.error, t('errors.serverError'))}
              </p>
            ) : !summary?.summary ? (
              <EmptyState icon={Sparkles} title={t('ai.noInsights')} description={t('ai.noInsightsHint')} />
            ) : (
              <div className="mt-2 rounded-lg border border-slate-200 px-3 py-2 dark:border-ink-700">
                <div className="flex flex-wrap items-center gap-2">
                  <AiModeBadge mode={summary.mode} provider={summary.provider} t={t} />
                </div>
                <p className="mt-1 whitespace-pre-wrap text-sm text-slate-800 dark:text-slate-100">{summary.summary}</p>
              </div>
            )}
          </section>

          <section aria-label={t('ai.explainTitle')} className="border-t border-slate-100 pt-4 dark:border-ink-800">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{t('ai.explainTitle')}</h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{t('ai.explainHint')}</p>
            <div className="mt-3">
              <Button
                type="button"
                variant="outline"
                disabled={explainMutation.isPending || !aiAvailable}
                onClick={() => explainMutation.mutate()}
              >
                {explainMutation.isPending ? <Spinner label={t('common.loading')} /> : t('ai.explainButton')}
              </Button>
            </div>
            {explainError ? (
              <p role="alert" className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">
                {explainError}
              </p>
            ) : null}
            {explanation ? (
              <div className="mt-3 space-y-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 dark:border-ink-700 dark:bg-ink-800/50">
                <div className="flex flex-wrap items-center gap-2">
                  <AiModeBadge mode={explanation.mode} provider={explanation.provider} t={t} />
                                  </div>
                <p className="whitespace-pre-wrap text-sm text-slate-800 dark:text-slate-100">{explanation.explanation || '—'}</p>
              </div>
            ) : null}
          </section>
        </CardContent>
      </Card>

      <AiUsage range={range} />
    </div>
  )
}

export default AnalyticsAiPanel
