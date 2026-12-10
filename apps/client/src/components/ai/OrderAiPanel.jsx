import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Sparkles } from 'lucide-react'
import { useWorkspace } from '../../contexts/WorkspaceContext'
import { useLanguage } from '../../i18n/LanguageContext'
import { aiService, AI_MESSAGE_INTENTS } from '../../services/ai'
import { useAiAvailability } from '../../hooks/useAiAvailability'
import { canSuggestAiMessages, canUseAiInsights } from '../../lib/permissions'
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  FormField,
  Select,
  Spinner,
} from '../ui'
import { apiErrorMessage } from '../../lib/utils'
import { AiModeBadge } from './AiBadge'

// AI panel on the order detail page (Phase 5, task 5.5).
// Two labelled, read-only-until-applied features:
// 1. Order risk — POST /ai/order-risk returns { riskScore, level,
//    reasons } for this order, computed from real customer/order
//    history (deterministic) or a canned [MOCK] estimate (mock_llm).
// 2. Message suggestion — POST /ai/suggest-message returns a DRAFT.
//    "Apply" only copies the draft into the note/message composer via
//    `onApplySuggestion(text)` — it never sends anything itself and
//    never executes a financial or operational action.
//
// Nothing here is shown as fact: every AI block carries its
// Deterministic / Mock LLM badge with the provider.
export function OrderAiPanel({ order, customerId, onApplySuggestion }) {
  const { currentWorkspaceId, role } = useWorkspace()
  const { t } = useLanguage()
  const [intent, setIntent] = useState('confirm_order')
  const [suggestion, setSuggestion] = useState(null)
  const [suggestionMeta, setSuggestionMeta] = useState(null)
  const [suggestionError, setSuggestionError] = useState('')
  const [applied, setApplied] = useState(false)

  const canInsights = canUseAiInsights(role)
  const canSuggest = canSuggestAiMessages(role)
  const orderId = order?.id
  // Q3: do not fire AI calls when the plan limit is 0 / AI is disabled.
  const { available: aiAvailable, loading: aiLoading } = useAiAvailability()

  const riskQuery = useQuery({
    queryKey: ['ai-order-risk', currentWorkspaceId, orderId],
    queryFn: () => aiService.orderRisk({ orderId }),
    enabled: Boolean(currentWorkspaceId && orderId) && canInsights && aiAvailable && !aiLoading,
    retry: false,
    staleTime: 60 * 1000,
  })

  const suggestMutation = useMutation({
    mutationFn: ({ orderId: oid, intent: intentValue }) =>
      aiService.suggestMessage({ orderId: oid, intent: intentValue }),
    onSuccess: (data) => {
      setSuggestion(data?.message || '')
      setSuggestionMeta({ mode: data?.mode, provider: data?.provider })
      setSuggestionError('')
      setApplied(false)
    },
    onError: (err) => {
      setSuggestionError(apiErrorMessage(err, t('errors.serverError')))
      setSuggestion(null)
      setSuggestionMeta(null)
    },
  })

  if (!canInsights && !canSuggest) return null

  // Q3: neutral unavailable state (no request fired, no error shown) when
  // the workspace plan has no AI calls.
  if (!aiAvailable && !aiLoading) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-sm">
            <Sparkles className="h-4 w-4 text-brand-600" aria-hidden="true" />
            {t('ai.orderPanelTitle')}
          </CardTitle>
          <CardDescription>{t('ai.orderPanelHint')}</CardDescription>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-slate-500 dark:text-slate-400">{t('ai.unavailable')}</p>
        </CardContent>
      </Card>
    )
  }

  const risk = riskQuery.data
  const riskScore = risk?.riskScore
  const riskLevel = risk?.level
  const riskReasons = risk?.reasons ?? []
  const riskMode = risk?.mode
  const riskProvider = risk?.provider

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-sm">
          <Sparkles className="h-4 w-4 text-brand-600" aria-hidden="true" />
          {t('ai.orderPanelTitle')}
        </CardTitle>
        <CardDescription>{t('ai.orderPanelHint')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {canInsights ? (
          <section aria-label={t('ai.riskTitle')}>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{t('ai.riskTitle')}</h3>
            {riskQuery.isPending ? (
              <div className="mt-2"><Spinner label={t('common.loading')} /></div>
            ) : riskQuery.isError ? (
              <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-300">
                {apiErrorMessage(riskQuery.error, t('errors.serverError'))}
              </p>
            ) : riskScore == null && riskReasons.length === 0 ? (
              <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">{t('ai.noRiskSignals')}</p>
            ) : (
              <div className="mt-2 rounded-lg border border-slate-200 px-3 py-2 dark:border-ink-700">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-medium text-slate-900 dark:text-slate-100">
                    {t('ai.riskScore')}: {riskScore != null ? `${riskScore}/100` : '—'}
                  </span>
                  {riskLevel ? <Badge variant={riskLevel === 'high' ? 'danger' : riskLevel === 'medium' ? 'warning' : 'default'}>{t(`ai.severities.${riskLevel}`) || riskLevel}</Badge> : null}
                  <AiModeBadge mode={riskMode} provider={riskProvider} t={t} />
                </div>
                {riskReasons.length > 0 ? (
                  <ul className="mt-1 list-disc space-y-0.5 ps-5 text-sm text-slate-600 dark:text-slate-300">
                    {riskReasons.map((reason, i) => (
                      <li key={i}>{reason}</li>
                    ))}
                  </ul>
                ) : null}
              </div>
            )}
          </section>
        ) : null}

        {canSuggest ? (
          <section aria-label={t('ai.suggestTitle')} className="border-t border-slate-100 pt-4 dark:border-ink-800">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{t('ai.suggestTitle')}</h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{t('ai.suggestHint')}</p>
            {!customerId ? (
              <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">{t('ai.noCustomerForSuggestion')}</p>
            ) : (
              <div className="mt-3 space-y-3">
                <div className="flex flex-wrap items-end gap-2">
                  <FormField label={t('ai.intent')} htmlFor="ai-intent" className="min-w-48 flex-1">
                    <Select id="ai-intent" value={intent} onChange={(e) => setIntent(e.target.value)}>
                      {AI_MESSAGE_INTENTS.map((value) => (
                        <option key={value} value={value}>{t(`ai.intents.${value}`)}</option>
                      ))}
                    </Select>
                  </FormField>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={suggestMutation.isPending}
                    onClick={() => suggestMutation.mutate({ orderId, intent })}
                  >
                    {suggestMutation.isPending ? <Spinner label={t('common.loading')} /> : t('ai.generateSuggestion')}
                  </Button>
                </div>
                {suggestionError ? (
                  <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">
                    {suggestionError}
                  </p>
                ) : null}
                {suggestion ? (
                  <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 dark:border-ink-700 dark:bg-ink-800/50">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-medium text-slate-500 dark:text-slate-400">{t('ai.draftLabel')}</span>
                      <AiModeBadge mode={suggestionMeta?.mode} provider={suggestionMeta?.provider} t={t} />
                    </div>
                    <p className="whitespace-pre-wrap text-sm text-slate-800 dark:text-slate-100">{suggestion}</p>
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => {
                          onApplySuggestion?.(suggestion)
                          setApplied(true)
                        }}
                      >
                        {t('ai.applySuggestion')}
                      </Button>
                      {applied ? (
                        <span role="status" className="text-xs text-brand-700 dark:text-brand-300">{t('ai.appliedToComposer')}</span>
                      ) : null}
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">{t('ai.applyHint')}</p>
                  </div>
                ) : null}
              </div>
            )}
          </section>
        ) : null}
      </CardContent>
    </Card>
  )
}

export default OrderAiPanel
