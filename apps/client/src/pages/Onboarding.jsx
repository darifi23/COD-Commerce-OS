import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { useAuth } from '../contexts/AuthContext'
import { useWorkspace } from '../contexts/WorkspaceContext'
import { useLanguage } from '../i18n/LanguageContext'
import { workspaceService } from '../services/workspaces'
import { storeService, toStoreType } from '../services/stores'
import { AuthLayout } from '../components/layout/AuthLayout'
import { Button, FormField, Input, Select, Spinner } from '../components/ui'
import { apiErrorMessage } from '../lib/utils'

const CURRENCIES = ['MAD', 'EUR', 'USD']
const TIMEZONES = ['Africa/Casablanca', 'Europe/Paris', 'UTC']
const SOURCES = ['web', 'youcan', 'shopify', 'whatsapp', 'phone', 'instagram', 'manual']

// Onboarding: create the first workspace (POST /workspaces), then
// optionally a first store (POST /stores). Resumable: a user who already
// has a workspace never lands here (App routes them to the dashboard),
// and skipping the store step never blocks the dashboard.
export function Onboarding() {
  const { refreshMe } = useAuth()
  const { hasWorkspace, setWorkspace } = useWorkspace()
  const { t, locale, setLocale } = useLanguage()
  const navigate = useNavigate()
  const [step, setStep] = useState(1)
  const [serverError, setServerError] = useState('')
  const [createdName, setCreatedName] = useState('')
  const hadWorkspaceOnEntry = useRef(hasWorkspace)

  useEffect(() => {
    if (hadWorkspaceOnEntry.current) navigate('/dashboard', { replace: true })
  }, [navigate])

  const workspaceSchema = z.object({
    name: z.string().min(2, t('validation.workspaceNameMin')),
    currency: z.string().min(1),
    timezone: z.string().min(1),
    language: z.string().min(1),
  })

  const workspaceForm = useForm({
    resolver: zodResolver(workspaceSchema),
    defaultValues: { name: '', currency: 'MAD', timezone: 'Africa/Casablanca', language: locale },
  })

  const storeSchema = z.object({
    name: z.string().min(2, t('validation.workspaceNameMin')),
    source: z.string().min(1),
  })

  const storeForm = useForm({
    resolver: zodResolver(storeSchema),
    defaultValues: { name: '', source: 'web' },
  })

  // Picking a language switches the whole UI immediately; it is sent as
  // the new workspace's locale on submit.
  const languageField = workspaceForm.register('language')
  const handleLanguageChange = (event) => {
    languageField.onChange(event)
    setLocale(event.target.value)
  }

  const createWorkspace = async (values) => {
    setServerError('')
    try {
      // The API field is `locale`, not `language` (docs/API_DOCUMENTATION.md
      // §4): the backend Zod schema strips unknown keys.
      const { language, ...rest } = values
      const data = await workspaceService.create({ ...rest, locale: language })
      const workspace = data?.workspace || data
      if (workspace?.id) {
        await refreshMe()
        setWorkspace(workspace.id)
        setCreatedName(workspace.name || values.name)
      }
      setStep(2)
    } catch (err) {
      setServerError(apiErrorMessage(err, t('errors.serverError')))
    }
  }

  const createStore = async (values) => {
    setServerError('')
    try {
      // The API field is `type`, not `source` (see services/stores.js).
      await storeService.create({ name: values.name, type: toStoreType(values.source) })
      navigate('/dashboard', { replace: true })
    } catch (err) {
      setServerError(apiErrorMessage(err, t('errors.serverError')))
    }
  }

  return (
    <AuthLayout title={t('onboarding.title')} subtitle={t('onboarding.subtitle')}>
      <div className="mb-6 flex items-center gap-2 text-xs font-medium">
        <span className={`rounded-full px-2.5 py-1 ${step === 1 ? 'bg-brand-700 text-white' : 'bg-brand-100 text-brand-700'}`}>
          1 · {t('onboarding.stepWorkspace')}
        </span>
        <span className="text-slate-300" aria-hidden="true">→</span>
        <span className={`rounded-full px-2.5 py-1 ${step === 2 ? 'bg-brand-700 text-white' : 'bg-slate-100 text-slate-500'}`}>
          2 · {t('onboarding.stepStore')}
        </span>
      </div>

      {serverError ? (
        <p role="alert" className="mb-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">
          {serverError}
        </p>
      ) : null}

      {step === 1 ? (
        <form onSubmit={workspaceForm.handleSubmit(createWorkspace)} className="space-y-4" noValidate>
          <FormField label={t('onboarding.workspaceName')} htmlFor="ws-name" error={workspaceForm.formState.errors.name?.message} required>
            <Input id="ws-name" autoComplete="organization" placeholder={t('auth.workspaceNamePlaceholder')} {...workspaceForm.register('name')} />
          </FormField>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <FormField label={t('onboarding.currency')} htmlFor="ws-currency">
              <Select id="ws-currency" {...workspaceForm.register('currency')}>
                {CURRENCIES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </Select>
            </FormField>
            <FormField label={t('onboarding.timezone')} htmlFor="ws-timezone">
              <Select id="ws-timezone" {...workspaceForm.register('timezone')}>
                {TIMEZONES.map((tz) => (
                  <option key={tz} value={tz}>{tz}</option>
                ))}
              </Select>
            </FormField>
            <FormField label={t('onboarding.language')} htmlFor="ws-language">
              <Select id="ws-language" {...languageField} onChange={handleLanguageChange}>
                <option value="en">English</option>
                <option value="fr">Français</option>
                <option value="ar">العربية</option>
              </Select>
            </FormField>
          </div>
          <Button type="submit" className="w-full" size="lg" disabled={workspaceForm.formState.isSubmitting}>
            {workspaceForm.formState.isSubmitting ? <Spinner label={t('common.loading')} /> : t('onboarding.createWorkspace')}
          </Button>
        </form>
      ) : (
        <form onSubmit={storeForm.handleSubmit(createStore)} className="space-y-4" noValidate>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">{t('onboarding.storeTitle')}</h2>
          {createdName ? <p className="text-sm text-brand-700 dark:text-brand-300">{t('onboarding.workspaceCreated')}</p> : null}
          <p className="text-sm text-slate-500 dark:text-slate-400">{t('onboarding.storeSubtitle')}</p>
          <FormField label={t('onboarding.storeName')} htmlFor="store-name" error={storeForm.formState.errors.name?.message} required>
            <Input id="store-name" placeholder={t('onboarding.storeNamePlaceholder')} {...storeForm.register('name')} />
          </FormField>
          <FormField label={t('onboarding.source')} htmlFor="store-source">
            <Select id="store-source" {...storeForm.register('source')}>
              {SOURCES.map((s) => (
                <option key={s} value={s}>{t(`sources.${s}`)}</option>
              ))}
            </Select>
          </FormField>
          <div className="flex gap-3">
            <Button type="button" variant="secondary" className="flex-1" onClick={() => navigate('/dashboard', { replace: true })}>
              {t('onboarding.skipStore')}
            </Button>
            <Button type="submit" className="flex-1" disabled={storeForm.formState.isSubmitting}>
              {storeForm.formState.isSubmitting ? <Spinner label={t('common.loading')} /> : t('onboarding.createStore')}
            </Button>
          </div>
        </form>
      )}
    </AuthLayout>
  )
}

export default Onboarding
