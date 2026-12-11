import { useEffect } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useWorkspace } from '../contexts/WorkspaceContext'
import { useTheme } from '../contexts/ThemeContext'
import { Monitor, Moon, Sun } from 'lucide-react'
import { useLanguage } from '../i18n/LanguageContext'
import { workspaceService } from '../services/workspaces'
import { billingService } from '../services/billing'
import { Button, Card, CardContent, CardHeader, CardTitle, CardDescription, FormField, Input, Select, Spinner } from '../components/ui'
import { apiErrorMessage } from '../lib/utils'
import { persistLocaleToWorkspace } from '../services/locale'

const CURRENCIES = ['MAD', 'EUR', 'USD']
const TIMEZONES = ['Africa/Casablanca', 'Europe/Paris', 'UTC']

// Settings (Phase 1): read-only display of the real workspace record, with
// edit enabled only for the Owner — PATCH /workspaces/:id requires
// `workspace:manage`, which SYSTEM_ARCHITECTURE.md §6.3 grants to Owner
// only (an Admin gets 403). The API has no workspace-currency update in
// Phase 1, so currency is shown read-only; the form sends only the fields
// the backend accepts (name, timezone, locale). Deletion is not offered:
// it starts a data-deletion workflow that is out of this phase.
export function Settings() {
  const { currentWorkspace, currentWorkspaceId, workspaceDetail, workspaceLoading, role, canManageSettings } = useWorkspace()
  const { t, locale, setLocale } = useLanguage()
  const { theme, setTheme } = useTheme()
  const queryClient = useQueryClient()

  const ws = workspaceDetail || currentWorkspace || {}

  // DIAG-43: the workspace record carries no `plan` field, so the Plan
  // row always showed "—". Read the plan from the billing subscription
  // (as Billing does) and resolve its display name from the plan list.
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
  const planId = subscriptionQuery.data?.subscription?.plan
  const planName = plansQuery.data?.plans?.find((plan) => plan.id === planId)?.name || planId || '—'

  const schema = z.object({
    name: z.string().min(2, t('validation.workspaceNameMin')),
    currency: z.string().min(1),
    timezone: z.string().min(1),
    language: z.string().min(1),
  })

  const {
    register,
    handleSubmit,
    reset,
    setValue,
    formState: { errors, isSubmitting, isDirty },
  } = useForm({
    resolver: zodResolver(schema),
    defaultValues: {
      name: ws.name || '',
      // The workspace record carries `defaultCurrency` / `locale`
      // (GET /workspaces/:id); `currency` / `language` only exist on the
      // slim auth-list shape and are always undefined here.
      currency: ws.defaultCurrency || ws.currency || 'MAD',
      timezone: ws.timezone || 'Africa/Casablanca',
      // The language select reflects the CURRENT UI language (the single
      // source of truth), not the possibly-stale workspace record.
      language: locale,
    },
  })

  // Fill the form once the real workspace record arrives.
  useEffect(() => {
    if (ws.id || ws.name) {
      reset({
        name: ws.name || '',
        currency: ws.defaultCurrency || ws.currency || 'MAD',
        timezone: ws.timezone || 'Africa/Casablanca',
        language: locale,
      })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ws.id, ws.name, ws.defaultCurrency, ws.currency, ws.timezone, ws.locale, ws.language])

  // Keep the select in sync when the language is changed elsewhere
  // (header globe) while Settings is open.
  useEffect(() => {
    setValue('language', locale)
  }, [locale, setValue])

  const updateMutation = useMutation({
    // PATCH /workspaces/:id accepts name/timezone/locale only (the backend
    // Zod schema strips the rest): currency is not updatable in Phase 1
    // and `language` must be sent as `locale`, or the change is silently
    // dropped.
    mutationFn: (values) =>
      workspaceService.update(currentWorkspaceId, {
        name: values.name,
        timezone: values.timezone,
        locale: values.language,
      }),
    onSuccess: (_data, values) => {
      // Saving also applies the language to the whole UI immediately.
      if (values?.language) setLocale(values.language)
      queryClient.invalidateQueries({ queryKey: ['workspace', currentWorkspaceId] })
      reset(undefined, { keepValues: true })
    },
  })

  // UX-18: warn before leaving the page with unsaved Settings changes
  // (browser beforeunload; the browser shows its own standard prompt).
  useEffect(() => {
    if (!isDirty) return undefined
    const onBeforeUnload = (e) => {
      e.preventDefault()
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [isDirty])

  const onSubmit = (values) => updateMutation.mutate(values)

  // Changing the language applies to the whole platform immediately and
  // persists to the account (best-effort workspace PATCH; non-Owners get
  // the instant UI switch even though the PATCH is Owner-only). Saving
  // the form sends the same locale again with the other settings.
  const languageField = register('language')
  const handleLanguageChange = (event) => {
    languageField.onChange(event)
    const next = event.target.value
    setLocale(next)
    if (currentWorkspaceId) persistLocaleToWorkspace(currentWorkspaceId, next)
  }
  const errorMessage = updateMutation.isError ? apiErrorMessage(updateMutation.error, t('errors.serverError')) : ''

  return (
    <div className="space-y-6">
      <div>
        <h1 className="page-title">{t('settings.title')}</h1>
        <p className="page-subtitle">{t('settings.subtitle')}</p>
      </div>

      {workspaceLoading ? (
        <div className="flex justify-center py-12"><Spinner label={t('common.loading')} /></div>
      ) : (
        <Card className="max-w-2xl">
          <CardHeader>
            <CardTitle>{t('settings.workspaceSettings')}</CardTitle>
            <CardDescription>{canManageSettings ? t('settings.editHint') : t('settings.readOnlyHint')}</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
              {errorMessage ? (
                <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{errorMessage}</p>
              ) : null}
              {updateMutation.isSuccess ? (
                <p role="status" className="rounded-lg bg-brand-50 px-3 py-2 text-sm text-brand-700 dark:bg-brand-500/10 dark:text-brand-300">{t('settings.saved')}</p>
              ) : null}
              <FormField label={t('settings.name')} htmlFor="settings-name" error={errors.name?.message} required>
                <Input id="settings-name" disabled={!canManageSettings} {...register('name')} />
              </FormField>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <FormField label={t('settings.currency')} htmlFor="settings-currency" hint={t('settings.currencyLocked')}>
                  <Select id="settings-currency" disabled {...register('currency')}>
                    {CURRENCIES.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </Select>
                </FormField>
                <FormField label={t('settings.timezone')} htmlFor="settings-timezone">
                  <Select id="settings-timezone" disabled={!canManageSettings} {...register('timezone')}>
                    {TIMEZONES.map((tz) => (
                      <option key={tz} value={tz}>{tz}</option>
                    ))}
                  </Select>
                </FormField>
                <FormField label={t('settings.language')} htmlFor="settings-language">
                  <Select id="settings-language" {...languageField} onChange={handleLanguageChange}>
                    <option value="en">English</option>
                    <option value="fr">Français</option>
                    <option value="ar">العربية</option>
                  </Select>
                </FormField>
              </div>
              <dl className="space-y-1 border-t border-slate-100 pt-4 text-sm dark:border-ink-800">
                <div className="flex justify-between gap-2"><dt className="text-slate-500">{t('settings.plan')}</dt><dd className="font-medium">{planName}</dd></div>
                <div className="flex justify-between gap-2"><dt className="text-slate-500">{t('settings.yourRole')}</dt><dd className="font-medium capitalize">{role ? t(`roles.${role}`) : '—'}</dd></div>
              </dl>
              {canManageSettings ? (
                <div className="flex justify-end">
                  <Button type="submit" disabled={isSubmitting || !isDirty}>
                    {isSubmitting ? <Spinner label={t('common.loading')} /> : t('settings.saveChanges')}
                  </Button>
                </div>
              ) : null}
            </form>
          </CardContent>
        </Card>
      )}

      {/* UX-01: theme control — Light / Dark / System (persisted in
          localStorage `cco.theme`, applied to <html> before first paint). */}
      <Card className="max-w-2xl">
        <CardHeader>
          <CardTitle>{t('theme.label')}</CardTitle>
          <CardDescription>{t('theme.hint')}</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t('theme.label')}>
            {[
              { value: 'light', icon: Sun, label: t('theme.light') },
              { value: 'dark', icon: Moon, label: t('theme.dark') },
              { value: 'system', icon: Monitor, label: t('theme.system') },
            ].map(({ value, icon: Icon, label }) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={theme === value}
                onClick={() => setTheme(value)}
                className={
                  theme === value
                    ? 'focus-ring flex min-h-11 items-center gap-2 rounded-lg bg-brand-700 px-4 py-2 text-sm font-medium text-white'
                    : 'focus-ring flex min-h-11 items-center gap-2 rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 dark:border-ink-600 dark:text-slate-200 dark:hover:bg-ink-800'
                }
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
                {label}
              </button>
            ))}
          </div>
        </CardContent>
      </Card>

      <Card className="max-w-2xl">
        <CardHeader>
          <CardTitle>{t('settings.dangerZone')}</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-slate-500 dark:text-slate-400">{t('settings.dangerHint')}</p>
        </CardContent>
      </Card>
    </div>
  )
}

export default Settings
