import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { CheckCircle2 } from 'lucide-react'
import { useLanguage } from '../i18n/LanguageContext'
import { authService } from '../services/auth'
import { AuthLayout } from '../components/layout/AuthLayout'
import { Button, FormField, Input, Spinner } from '../components/ui'
import { apiErrorMessage } from '../lib/utils'

export function ResetPassword() {
  const { t } = useLanguage()
  const [searchParams] = useSearchParams()
  const token = searchParams.get('token') || ''
  const [serverError, setServerError] = useState('')
  const [done, setDone] = useState(false)

  const schema = z
    .object({
      newPassword: z
        .string()
        .min(8, t('validation.passwordMin'))
        .regex(/^(?=.*[A-Za-z])(?=.*\d).+$/, t('validation.passwordStrength')),
      confirmPassword: z.string().min(1, t('validation.required')),
    })
    .refine((v) => v.newPassword === v.confirmPassword, {
      path: ['confirmPassword'],
      message: t('validation.passwordsMismatch'),
    })

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm({ resolver: zodResolver(schema), defaultValues: { newPassword: '', confirmPassword: '' } })

  const onSubmit = async ({ newPassword }) => {
    setServerError('')
    try {
      await authService.resetPassword({ token, newPassword })
      setDone(true)
    } catch (err) {
      setServerError(apiErrorMessage(err, t('errors.serverError')))
    }
  }

  return (
    <AuthLayout title={t('auth.resetTitle')} subtitle={t('auth.resetSubtitle')}>
      {!token ? (
        <div className="space-y-4 text-center">
          <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">
            {t('auth.resetTokenMissing')}
          </p>
          <Link to="/forgot-password" className="inline-block text-sm font-medium text-brand-700 hover:text-brand-800">
            {t('auth.forgotPassword')}
          </Link>
        </div>
      ) : done ? (
        <div className="space-y-4 text-center">
          <CheckCircle2 className="mx-auto h-10 w-10 text-brand-600" aria-hidden="true" />
          <p className="text-sm text-slate-600 dark:text-slate-300">{t('auth.resetSuccess')}</p>
          <Link to="/login" className="inline-block text-sm font-medium text-brand-700 hover:text-brand-800">
            {t('auth.logInHere')}
          </Link>
        </div>
      ) : (
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
          {serverError ? (
            <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">
              {serverError}
            </p>
          ) : null}
          <FormField label={t('auth.newPassword')} htmlFor="newPassword" error={errors.newPassword?.message} required>
            <Input id="newPassword" type="password" autoComplete="new-password" placeholder={t('auth.passwordPlaceholder')} {...register('newPassword')} aria-invalid={Boolean(errors.newPassword)} />
          </FormField>
          <FormField label={t('auth.confirmPassword')} htmlFor="confirmPassword" error={errors.confirmPassword?.message} required>
            <Input id="confirmPassword" type="password" autoComplete="new-password" {...register('confirmPassword')} aria-invalid={Boolean(errors.confirmPassword)} />
          </FormField>
          <Button type="submit" className="w-full" size="lg" disabled={isSubmitting}>
            {isSubmitting ? <Spinner label={t('common.loading')} /> : t('auth.resetPasswordButton')}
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

export default ResetPassword
