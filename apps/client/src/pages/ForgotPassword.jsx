import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { CheckCircle2 } from 'lucide-react'
import { useLanguage } from '../i18n/LanguageContext'
import { authService } from '../services/auth'
import { AuthLayout } from '../components/layout/AuthLayout'
import { Button, FormField, Input, Spinner } from '../components/ui'
import { apiErrorMessage } from '../lib/utils'

export function ForgotPassword() {
  const { t } = useLanguage()
  const [serverError, setServerError] = useState('')
  const [sent, setSent] = useState(false)

  const schema = z.object({
    email: z.string().min(1, t('validation.required')).email(t('validation.emailInvalid')),
  })

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm({ resolver: zodResolver(schema), defaultValues: { email: '' } })

  const onSubmit = async ({ email }) => {
    setServerError('')
    try {
      await authService.forgotPassword(email)
      // The API always returns the same message (never reveals whether the
      // email exists) — we show it either way.
      setSent(true)
    } catch (err) {
      setServerError(apiErrorMessage(err, t('errors.serverError')))
    }
  }

  return (
    <AuthLayout title={t('auth.forgotTitle')} subtitle={t('auth.forgotSubtitle')}>
      {sent ? (
        <div className="space-y-4 text-center">
          <CheckCircle2 className="mx-auto h-10 w-10 text-brand-600" aria-hidden="true" />
          <p className="text-sm text-slate-600 dark:text-slate-300">{t('auth.resetLinkSent')}</p>
          <Link to="/login" className="inline-block text-sm font-medium text-brand-700 hover:text-brand-800">
            {t('auth.backToLogin')}
          </Link>
        </div>
      ) : (
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
          {serverError ? (
            <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">
              {serverError}
            </p>
          ) : null}
          <FormField label={t('auth.email')} htmlFor="email" error={errors.email?.message} required>
            <Input id="email" type="email" autoComplete="email" placeholder={t('auth.emailPlaceholder')} {...register('email')} aria-invalid={Boolean(errors.email)} />
          </FormField>
          <Button type="submit" className="w-full" size="lg" disabled={isSubmitting}>
            {isSubmitting ? <Spinner label={t('common.loading')} /> : t('auth.sendResetLink')}
          </Button>
          <p className="text-center text-sm text-slate-500 dark:text-slate-400">
            <Link to="/login" className="font-medium text-brand-700 hover:text-brand-800">
              {t('auth.backToLogin')}
            </Link>
          </p>
        </form>
      )}
    </AuthLayout>
  )
}

export default ForgotPassword
