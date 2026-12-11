import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useWorkspace } from '../contexts/WorkspaceContext'
import { useLanguage } from '../i18n/LanguageContext'
import { billingService, pilotFeedbackService } from '../services/billing'
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, EmptyState, FormField, Input, Select, Spinner, Textarea } from '../components/ui'
import { apiErrorMessage, dateLocale, formatDate, formatMoney } from '../lib/utils'

// Billing page (Phase 6 §6.6) + pilot feedback form (§6.7).
// Everything shown comes from the real backend: current plan, usage vs
// limits, plan list, invoices. No payment provider is connected, so
// prices are shown as "not set yet" and invoices as an honest empty
// state — never invented. Plan changes are Owner-only and manual
// (no payment is collected); the backend re-checks the role and audits
// the change. Limits are enforced server-side, so this page is display
// only — it cannot be used to bypass a limit.
const USAGE_ROWS = [
  { key: 'orders', limitKey: 'maxOrdersPerMonth', usedKey: 'orders' },
  { key: 'seats', limitKey: 'maxTeamMembers', usedKey: 'seats' },
  { key: 'stores', limitKey: 'maxStores', usedKey: 'stores' },
  { key: 'aiCalls', limitKey: 'maxAiCallsPerMonth', usedKey: 'aiCalls' },
  { key: 'whatsappMessages', limitKey: 'maxWhatsappMessagesPerMonth', usedKey: 'whatsappMessages' },
]

// DIAG-07: a limit of 0 means the feature is not included on this plan,
// not that usage is over the limit. Zero-limit bars render as an empty
// grey track with neutral "Not included" text — never a full red bar.
// Red applies only when used >= limit > 0.
function UsageBar({ label, used, limit, notIncludedLabel }) {
  const notIncluded = limit === 0
  const pct = notIncluded ? 0 : Math.min(100, Math.round((used / limit) * 100))
  const atLimit = !notIncluded && used >= limit
  return (
    <div className="space-y-1">
      <div className="flex items-baseline justify-between text-sm">
        <span className="font-medium text-slate-700 dark:text-slate-200">{label}</span>
        {notIncluded ? (
          <span className="text-slate-500 dark:text-slate-400">{notIncludedLabel}</span>
        ) : (
          <span className={atLimit ? 'font-semibold text-red-600 dark:text-red-400' : 'text-slate-500 dark:text-slate-400'}>
            {used} / {limit}
          </span>
        )}
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-ink-800" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
        <div
          className={notIncluded ? 'h-full rounded-full bg-slate-300 dark:bg-ink-700' : atLimit ? 'h-full rounded-full bg-red-500' : 'h-full rounded-full bg-brand-500'}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  )
}

export function Billing() {
  const { t, locale } = useLanguage()
  const { currentWorkspaceId, role } = useWorkspace()
  const queryClient = useQueryClient()
  const isOwner = role === 'owner'
  const isOwnerOrAdmin = role === 'owner' || role === 'admin'

  const subscriptionQuery = useQuery({
    queryKey: ['billing-subscription', currentWorkspaceId],
    queryFn: billingService.getSubscription,
    enabled: !!currentWorkspaceId,
  })
  const plansQuery = useQuery({
    queryKey: ['billing-plans', currentWorkspaceId],
    queryFn: billingService.getPlans,
    enabled: !!currentWorkspaceId,
  })
  const feedbackQuery = useQuery({
    queryKey: ['pilot-feedback', currentWorkspaceId],
    queryFn: () => pilotFeedbackService.list(),
    enabled: !!currentWorkspaceId && isOwnerOrAdmin,
  })

  const [feedback, setFeedback] = useState({ category: 'other', rating: '', message: '', page: '' })
  const [feedbackDone, setFeedbackDone] = useState(false)

  const changePlanMutation = useMutation({
    mutationFn: (planId) => billingService.changePlan(planId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['billing-subscription', currentWorkspaceId] })
    },
  })
  const feedbackMutation = useMutation({
    mutationFn: (body) => pilotFeedbackService.submit(body),
    onSuccess: () => {
      setFeedback({ category: 'other', rating: '', message: '', page: '' })
      setFeedbackDone(true)
      queryClient.invalidateQueries({ queryKey: ['pilot-feedback', currentWorkspaceId] })
    },
  })

  if (subscriptionQuery.isPending || plansQuery.isPending) {
    return (
      <div className="flex items-center justify-center p-12" aria-label={t('common.loading')}>
        <Spinner />
      </div>
    )
  }
  if (subscriptionQuery.isError) {
    return (
      <div className="p-6">
        <EmptyState title={t('common.errorTitle')} description={apiErrorMessage(subscriptionQuery.error)} />
      </div>
    )
  }

  const sub = subscriptionQuery.data?.subscription || {}
  const usage = sub.usage || {}
  const plans = plansQuery.data?.plans || []
  const currentPlanId = sub.plan
  const planError = changePlanMutation.isError ? apiErrorMessage(changePlanMutation.error) : null

  const submitFeedback = (e) => {
    e.preventDefault()
    if (!feedback.message.trim()) return
    feedbackMutation.mutate({
      category: feedback.category,
      rating: feedback.rating === '' ? null : Number(feedback.rating),
      message: feedback.message.trim(),
      page: feedback.page.trim() || null,
    })
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="page-title">{t('billing.title')}</h1>
        <p className="page-subtitle">{t('billing.subtitle')}</p>
      </div>

      {/* Current plan */}
      <Card>
        <CardHeader>
          <CardTitle>{t('billing.currentPlan')}</CardTitle>
          <CardDescription>{t('billing.manualProviderNote')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-xl font-bold text-slate-900 dark:text-slate-100">
              {plans.find((p) => p.id === currentPlanId)?.name || currentPlanId}
            </span>
            <Badge>{t(`enumLabels.subscriptionStatuses.${sub.status}`)}</Badge>
            <Badge variant="outline">{t('billing.providerManual')}</Badge>
          </div>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {t('billing.period')}:{' '}
            {sub.currentPeriodStart ? formatDate(sub.currentPeriodStart, { locale: dateLocale(locale) }) : '—'}
            {' → '}
            {sub.currentPeriodEnd ? formatDate(sub.currentPeriodEnd, { locale: dateLocale(locale) }) : '—'}
          </p>
          <p className="text-sm font-medium text-amber-700 dark:text-amber-400">{t('billing.noPaymentNote')}</p>

          <div className="space-y-3 pt-2">
            {USAGE_ROWS.map(({ key, limitKey, usedKey }) => (
              <UsageBar
                key={key}
                label={t(`billing.usage.${key}`)}
                used={usage[usedKey] ?? 0}
                limit={sub.limits?.[limitKey] ?? 0}
                notIncludedLabel={t('billing.usage.notIncluded')}
              />
            ))}
          </div>
          {planError ? (
            <p role="alert" className="text-sm text-red-600 dark:text-red-400">{planError}</p>
          ) : null}
        </CardContent>
      </Card>

      {/* Plans */}
      <Card>
        <CardHeader>
          <CardTitle>{t('billing.plansTitle')}</CardTitle>
          <CardDescription>{t('billing.plansHint')}</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
            {plans.map((plan) => {
              const isCurrent = plan.id === currentPlanId
              return (
                <Card
                  key={plan.id}
                  className={isCurrent ? 'border-brand-500 bg-brand-50 dark:bg-brand-500/10' : undefined}
                >
                  <CardContent className="flex h-full flex-col p-4">
                  <div className="flex items-center justify-between">
                    <h3 className="font-semibold text-slate-900 dark:text-slate-100">{plan.name}</h3>
                    {isCurrent ? <Badge>{t('billing.current')}</Badge> : null}
                  </div>
                  <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                    {plan.priceMinor == null ? t('billing.priceNotSet') : formatMoney(plan.priceMinor, 'MAD', locale)}
                  </p>
                  <ul className="mt-3 space-y-1 text-sm text-slate-600 dark:text-slate-300">
                    <li>{plan.limits.maxOrdersPerMonth} {t('billing.usage.orders')} / {t('billing.perMonth')}</li>
                    <li>{plan.limits.maxTeamMembers} {t('billing.usage.seats')}</li>
                    <li>{plan.limits.maxStores} {t('billing.usage.stores')}</li>
                    <li>{plan.limits.maxAiCallsPerMonth} {t('billing.usage.aiCalls')} / {t('billing.perMonth')}</li>
                    <li>{plan.limits.maxWhatsappMessagesPerMonth} {t('billing.usage.whatsappMessages')} / {t('billing.perMonth')}</li>
                  </ul>
                  {!isCurrent ? (
                    <Button
                      className="mt-4 w-full"
                      variant={isOwner ? 'default' : 'outline'}
                      disabled={!isOwner || changePlanMutation.isPending}
                      onClick={() => changePlanMutation.mutate(plan.id)}
                    >
                      {changePlanMutation.isPending ? t('common.updating') : t('billing.switchTo', { plan: plan.name })}
                    </Button>
                  ) : null}
                  </CardContent>
                </Card>
              )
            })}
          </div>
          {!isOwner ? <p className="mt-3 text-sm text-slate-500 dark:text-slate-400">{t('billing.ownerOnlyHint')}</p> : null}
        </CardContent>
      </Card>

      {/* Invoices — honest empty state */}
      <Card>
        <CardHeader>
          <CardTitle>{t('billing.invoicesTitle')}</CardTitle>
          <CardDescription>{t('billing.invoicesHint')}</CardDescription>
        </CardHeader>
        <CardContent>
          <EmptyState title={t('billing.noInvoices')} description={t('billing.noInvoicesHint')} />
        </CardContent>
      </Card>

      {/* Pilot feedback */}
      <Card>
        <CardHeader>
          <CardTitle>{t('billing.feedbackTitle')}</CardTitle>
          <CardDescription>{t('billing.feedbackHint')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {feedbackDone ? (
            <p role="status" className="text-sm font-medium text-brand-700 dark:text-brand-300">{t('billing.feedbackSent')}</p>
          ) : null}
          {feedbackMutation.isError ? (
            <p role="alert" className="text-sm text-red-600 dark:text-red-400">{apiErrorMessage(feedbackMutation.error)}</p>
          ) : null}
          <form onSubmit={submitFeedback} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField label={t('billing.feedbackCategory')} htmlFor="fb-category">
                <Select
                  id="fb-category"
                  value={feedback.category}
                  onChange={(e) => setFeedback({ ...feedback, category: e.target.value })}
                >
                  <option value="bug">{t('billing.feedbackCategories.bug')}</option>
                  <option value="feature">{t('billing.feedbackCategories.feature')}</option>
                  <option value="usability">{t('billing.feedbackCategories.usability')}</option>
                  <option value="pricing">{t('billing.feedbackCategories.pricing')}</option>
                  <option value="other">{t('billing.feedbackCategories.other')}</option>
                </Select>
              </FormField>
              <FormField label={t('billing.feedbackRating')} htmlFor="fb-rating">
                <Select
                  id="fb-rating"
                  value={feedback.rating}
                  onChange={(e) => setFeedback({ ...feedback, rating: e.target.value })}
                >
                  <option value="">{t('billing.feedbackNoRating')}</option>
                  {[1, 2, 3, 4, 5].map((n) => (
                    <option key={n} value={n}>{n} / 5</option>
                  ))}
                </Select>
              </FormField>
            </div>
            <FormField label={t('billing.feedbackMessage')} htmlFor="fb-message" required>
              <Textarea
                id="fb-message"
                rows={4}
                value={feedback.message}
                onChange={(e) => setFeedback({ ...feedback, message: e.target.value })}
                placeholder={t('billing.feedbackPlaceholder')}
              />
            </FormField>
            <FormField label={t('billing.feedbackPage')} htmlFor="fb-page">
              <Input
                id="fb-page"
                value={feedback.page}
                onChange={(e) => setFeedback({ ...feedback, page: e.target.value })}
                placeholder="/finance"
              />
            </FormField>
            <Button type="submit" disabled={feedbackMutation.isPending || !feedback.message.trim()}>
              {feedbackMutation.isPending ? t('common.saving') : t('billing.feedbackSubmit')}
            </Button>
          </form>

          {isOwnerOrAdmin && feedbackQuery.data?.data?.feedback?.length ? (
            <div className="space-y-2 border-t border-slate-200 pt-4 dark:border-ink-700">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{t('billing.feedbackRecent')}</h3>
              {feedbackQuery.data.data.feedback.slice(0, 5).map((item) => (
                <div key={item.id} className="rounded-lg bg-slate-50 p-3 text-sm dark:bg-ink-800">
                  <div className="flex items-center gap-2">
                    <Badge>{t(`billing.feedbackCategories.${item.category}`)}</Badge>
                    <Badge variant="outline">{t(`enumLabels.feedbackStatuses.${item.status}`)}</Badge>
                    {item.rating ? <span className="text-slate-500">{item.rating} / 5</span> : null}
                  </div>
                  <p className="mt-1 text-slate-700 dark:text-slate-200">{item.message}</p>
                </div>
              ))}
            </div>
          ) : null}
        </CardContent>
      </Card>
    </div>
  )
}

export default Billing
